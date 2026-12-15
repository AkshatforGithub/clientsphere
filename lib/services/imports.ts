import { createHash } from "node:crypto";
import { z } from "zod";
import { audit } from "../audit";
import { pool, tx } from "../db";
import { AppError, badRequest, notFound } from "../errors";
import { parseCsv } from "../csv";
import { cleanText, companyKey, emailKey, phoneKey, titleCase } from "../normalize";
import { scoreLead, type Weights } from "../scoring";
import { requireRole, type User } from "../user";
import { parse } from "../validate";
import { runDue } from "./automation";
import { getWeights, insertLead, SOURCES, type LeadInput } from "./leads";

export const MAX_ROWS = 2000;
const IMPORT_ROLES = ["marketing", "manager", "admin"] as const;

/** Header names people actually use, mapped to our fields. */
const HEADER_ALIASES: Record<string, keyof RawLead> = {
  first_name: "first_name", firstname: "first_name", first: "first_name", given_name: "first_name",
  last_name: "last_name", lastname: "last_name", last: "last_name", surname: "last_name", family_name: "last_name",
  email: "email", e_mail: "email", email_address: "email",
  phone: "phone", mobile: "phone", phone_number: "phone", telephone: "phone",
  company: "company_name", company_name: "company_name", organization: "company_name", organisation: "company_name", account: "company_name",
  title: "title", job_title: "title", role: "title", position: "title",
  source: "source", lead_source: "source",
  consent: "consent", email_consent: "consent", opt_in: "consent", marketing_consent: "consent",
};

type RawLead = { first_name: string; last_name: string; email: string; phone: string; company_name: string; title: string; source: string; consent: string };

export type Normalized = LeadInput & { email_key: string | null; phone_key: string | null };
export type Duplicate =
  | { type: "in_file"; row: number; match: "email" | "phone" }
  | { type: "lead" | "contact"; id: number; name: string; match: "email" | "phone" }
  | { type: "possible"; of: "lead" | "contact"; id: number; name: string; match: "name+company" };

export type AnalyzedRow = {
  row_num: number;
  raw: Record<string, string>;
  normalized: Normalized | null;
  errors: string[];
  duplicate: Duplicate | null;
  score: number | null;
  action: "create" | "skip";
};

export type Existing = {
  type: "lead" | "contact";
  id: number;
  name: string;
  email_key: string | null;
  phone_key: string | null;
  name_key: string;
  company_key: string | null;
};

export function mapHeaders(header: string[]): (keyof RawLead | null)[] {
  return header.map((h) => HEADER_ALIASES[h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")] ?? null);
}

const TRUE_WORDS = new Set(["yes", "y", "true", "1", "opted in", "opt-in", "x"]);

export function normalizeRow(raw: Partial<RawLead>): { lead: Normalized; errors: string[] } {
  const errors: string[] = [];
  const first = titleCase(raw.first_name);
  if (!first) errors.push("First name is missing");
  const emailRaw = cleanText(raw.email);
  const email_key = emailRaw ? emailKey(emailRaw) : null;
  if (emailRaw && !email_key) errors.push(`"${emailRaw}" is not a valid email`);
  const phoneRaw = cleanText(raw.phone);
  const phone_key = phoneRaw ? phoneKey(phoneRaw) : null;
  if (phoneRaw && !phone_key) errors.push(`"${phoneRaw}" is not a valid phone number`);
  if (!emailRaw && !phoneRaw) errors.push("Needs an email or a phone number");
  const src = cleanText(raw.source).toLowerCase();
  const source = (SOURCES as readonly string[]).includes(src) ? (src as LeadInput["source"]) : "import";
  const lead: Normalized = {
    first_name: first,
    last_name: titleCase(raw.last_name),
    email: email_key,
    phone: phone_key,
    company_name: cleanText(raw.company_name) || null,
    title: cleanText(raw.title) || null,
    source,
    consent_email: TRUE_WORDS.has(cleanText(raw.consent).toLowerCase()),
    custom_fields: {},
    email_key,
    phone_key,
  };
  return { lead, errors };
}

/**
 * Pure analysis of a parsed file against existing records: normalize, validate, find
 * duplicates (exact email/phone; possible = same name at the same company) and score.
 */
export function analyze(records: string[][], existing: Existing[], weights: Weights): AnalyzedRow[] {
  if (!records.length) throw badRequest("The file is empty");
  const fields = mapHeaders(records[0]);
  if (!fields.includes("first_name") || !(fields.includes("email") || fields.includes("phone")))
    throw badRequest("The header row needs a first name column and an email or phone column");
  const body = records.slice(1);
  if (!body.length) throw badRequest("The file has a header but no rows");
  if (body.length > MAX_ROWS) throw badRequest(`Up to ${MAX_ROWS} rows per file`);

  const byEmail = new Map<string, Existing>();
  const byPhone = new Map<string, Existing>();
  const byNameCompany = new Map<string, Existing>();
  for (const e of existing) {
    if (e.email_key && !byEmail.has(e.email_key)) byEmail.set(e.email_key, e);
    if (e.phone_key && !byPhone.has(e.phone_key)) byPhone.set(e.phone_key, e);
    if (e.company_key) byNameCompany.set(`${e.name_key}|${e.company_key}`, e);
  }
  const seenEmail = new Map<string, number>();
  const seenPhone = new Map<string, number>();

  return body.map((cells, i) => {
    const row_num = i + 2; // 1-based, counting the header like a spreadsheet does
    const raw: Record<string, string> = {};
    records[0].forEach((h, j) => (raw[h.trim() || `column_${j + 1}`] = cells[j] ?? ""));
    const mapped: Partial<RawLead> = {};
    fields.forEach((f, j) => f && (mapped[f] = cells[j] ?? ""));
    const { lead, errors } = normalizeRow(mapped);

    let duplicate: Duplicate | null = null;
    const { email_key: ek, phone_key: pk } = lead;
    if (ek && seenEmail.has(ek)) duplicate = { type: "in_file", row: seenEmail.get(ek)!, match: "email" };
    else if (pk && seenPhone.has(pk)) duplicate = { type: "in_file", row: seenPhone.get(pk)!, match: "phone" };
    else if (ek && byEmail.has(ek)) {
      const e = byEmail.get(ek)!;
      duplicate = { type: e.type, id: e.id, name: e.name, match: "email" };
    } else if (pk && byPhone.has(pk)) {
      const e = byPhone.get(pk)!;
      duplicate = { type: e.type, id: e.id, name: e.name, match: "phone" };
    } else {
      const ck = companyKey(lead.company_name);
      const e = ck ? byNameCompany.get(`${`${lead.first_name} ${lead.last_name}`.toLowerCase()}|${ck}`) : undefined;
      if (e) duplicate = { type: "possible", of: e.type, id: e.id, name: e.name, match: "name+company" };
    }
    if (!errors.length) {
      if (ek && !seenEmail.has(ek)) seenEmail.set(ek, row_num);
      if (pk && !seenPhone.has(pk)) seenPhone.set(pk, row_num);
    }
    const exact = duplicate && duplicate.type !== "possible";
    return {
      row_num,
      raw,
      normalized: errors.length ? null : lead,
      errors,
      duplicate,
      score: errors.length ? null : scoreLead(lead, weights).score,
      action: errors.length || exact ? "skip" : "create",
    };
  });
}

async function loadExisting(): Promise<Existing[]> {
  const { rows } = await pool.query<Existing>(
    `SELECT 'lead' AS type, id, first_name || ' ' || last_name AS name, email_key, phone_key,
            lower(trim(first_name || ' ' || last_name)) AS name_key, company_name AS company_key FROM leads
     UNION ALL
     SELECT 'contact', ct.id, ct.first_name || ' ' || ct.last_name, ct.email_key, ct.phone_key, lower(trim(ct.first_name || ' ' || ct.last_name)),
            (SELECT c.name FROM contact_companies cc JOIN companies c ON c.id = cc.company_id WHERE cc.contact_id = ct.id AND cc.is_primary)
       FROM contacts ct WHERE ct.deleted_at IS NULL`,
  );
  return rows.map((r) => ({ ...r, company_key: companyKey(r.company_key) }));
}

const previewSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  csv: z.string().min(1).max(1_000_000, "Files up to 1 MB"),
});

export function fileHash(csv: string) {
  return createHash("sha256").update(csv.replace(/\r\n/g, "\n").trim()).digest("hex");
}

/** Analyze and store a preview. Uploading the same file again returns the same job. */
export async function previewImport(user: User, input: unknown) {
  requireRole(user, ...IMPORT_ROLES);
  const { filename, csv } = parse(previewSchema, input);
  const hash = fileHash(csv);
  const { rows: existingJob } = await pool.query("SELECT id FROM import_jobs WHERE file_hash = $1", [hash]);
  if (existingJob[0]) return { ...(await getImport(user, existingJob[0].id)), reused: true };

  let records: string[][];
  try {
    records = parseCsv(csv);
  } catch (e) {
    throw badRequest((e as Error).message);
  }
  const analyzed = analyze(records, await loadExisting(), await getWeights());
  const jobId = await tx(async (db) => {
    const stats = {
      total: analyzed.length,
      valid: analyzed.filter((r) => !r.errors.length).length,
      invalid: analyzed.filter((r) => r.errors.length).length,
      duplicates: analyzed.filter((r) => r.duplicate && r.duplicate.type !== "possible").length,
    };
    const { rows } = await db.query(
      `INSERT INTO import_jobs (file_hash, filename, created_by, total, valid, invalid, duplicates)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (file_hash) DO NOTHING RETURNING id`,
      [hash, filename, user.id, stats.total, stats.valid, stats.invalid, stats.duplicates],
    );
    if (!rows[0]) return null; // the same file was uploaded at the same moment
    await db.query(
      `INSERT INTO import_rows (job_id, row_num, raw, normalized, errors, duplicate, action)
       SELECT $1, r.row_num, r.raw, r.normalized, r.errors, r.duplicate, r.action
         FROM jsonb_to_recordset($2) AS r(row_num int, raw jsonb, normalized jsonb, errors jsonb, duplicate jsonb, action text)`,
      [rows[0].id, JSON.stringify(analyzed.map((r) => ({ ...r, normalized: r.normalized ? { ...r.normalized, score: r.score } : null })))],
    );
    await audit(user.id, "import.preview", "import_job", rows[0].id, { filename, ...stats }, db);
    return rows[0].id as number;
  });
  if (jobId === null) {
    const { rows } = await pool.query("SELECT id FROM import_jobs WHERE file_hash = $1", [hash]);
    return { ...(await getImport(user, rows[0].id)), reused: true };
  }
  return { ...(await getImport(user, jobId)), reused: false };
}

export async function listImports(user: User) {
  requireRole(user, ...IMPORT_ROLES);
  const { rows } = await pool.query(
    `SELECT j.id, j.filename, j.status, j.total, j.valid, j.invalid, j.duplicates, j.created_count, j.created_at, j.committed_at,
            u.name AS created_by_name
       FROM import_jobs j JOIN users u ON u.id = j.created_by ORDER BY j.id DESC LIMIT 50`,
  );
  return { items: rows };
}

export async function getImport(user: User, id: number) {
  requireRole(user, ...IMPORT_ROLES);
  const { rows } = await pool.query("SELECT * FROM import_jobs WHERE id = $1", [id]);
  if (!rows[0]) throw notFound("Import not found");
  const { file_hash: _h, ...job } = rows[0];
  const items = await pool.query(
    "SELECT row_num, raw, normalized, errors, duplicate, action, lead_id FROM import_rows WHERE job_id = $1 ORDER BY row_num",
    [id],
  );
  return { ...job, rows: items.rows };
}

/**
 * Create leads for the rows marked "create". Safe to call twice: a committed job is returned
 * as is, and the job row lock means two clicks can't both commit.
 */
export async function commitImport(user: User, id: number) {
  requireRole(user, ...IMPORT_ROLES);
  const result = await tx(async (db) => {
    const { rows } = await db.query("SELECT * FROM import_jobs WHERE id = $1 FOR UPDATE", [id]);
    const job = rows[0];
    if (!job) throw notFound("Import not found");
    if (job.status === "committed") return { already_committed: true, created: job.created_count };
    const { rows: toCreate } = await db.query(
      "SELECT id, row_num, normalized FROM import_rows WHERE job_id = $1 AND action = 'create' ORDER BY row_num",
      [id],
    );
    let created = 0;
    for (const r of toCreate) {
      const n = r.normalized as Normalized;
      await db.query("SAVEPOINT row_insert");
      try {
        const lead = await insertLead(
          db,
          { ...n, email: n.email_key, phone: n.phone_key },
          { actorId: user.id, importJobId: id },
        );
        await db.query("RELEASE SAVEPOINT row_insert");
        await db.query("UPDATE import_rows SET lead_id = $2 WHERE id = $1", [r.id, lead.id]);
        created++;
      } catch (e) {
        // a record created after the preview: keep going, mark the row skipped
        await db.query("ROLLBACK TO SAVEPOINT row_insert");
        if (!(e instanceof AppError)) throw e;
        await db.query("UPDATE import_rows SET action = 'skip', errors = errors || $2 WHERE id = $1", [
          r.id,
          JSON.stringify([`Skipped at commit: ${e.message}`]),
        ]);
      }
    }
    await db.query("UPDATE import_jobs SET status = 'committed', created_count = $2, committed_at = now() WHERE id = $1", [id, created]);
    await audit(user.id, "import.commit", "import_job", id, { created }, db);
    return { already_committed: false, created };
  });
  await runDue(100);
  return { ...result, job: await getImport(user, id) };
}
