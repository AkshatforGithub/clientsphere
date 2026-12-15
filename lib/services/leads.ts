import { z } from "zod";
import { assertCanEdit, Params, redact, visibleSql } from "../access";
import { audit, type Db } from "../audit";
import { pool, tx } from "../db";
import { badRequest, conflict, forbidden } from "../errors";
import { cleanText, companyKey, domainKey, emailDomain, emailKey, FREE_EMAIL_DOMAINS, phoneKey, titleCase } from "../normalize";
import { DEFAULT_WEIGHTS, scoreLead, validateWeights, type Weights } from "../scoring";
import { LEAD_ROLES, requireRole, type User } from "../user";
import { customFields, pageParams, paged, parse } from "../validate";
import { emit, leadSnapshot, opportunitySnapshot, runDue } from "./automation";
import { getVisible } from "./records";

export const SOURCES = ["manual", "web", "import", "referral", "event"] as const;
export const STATUSES = ["new", "working", "qualified", "converted", "disqualified"] as const;

export const leadSchema = z.object({
  first_name: z.string().trim().min(1).max(100),
  last_name: z.string().trim().max(100).default(""),
  email: z.string().trim().max(200).nullish(),
  phone: z.string().trim().max(40).nullish(),
  company_name: z.string().trim().max(200).nullish(),
  title: z.string().trim().max(150).nullish(),
  source: z.enum(SOURCES).default("manual"),
  consent_email: z.boolean().default(false),
  custom_fields: customFields.default({}),
});
export type LeadInput = z.infer<typeof leadSchema>;

const patchSchema = z.object({
  status: z.enum(["new", "working", "qualified", "disqualified"]).optional(),
  owner_id: z.string().min(1).nullable().optional(),
  title: z.string().trim().max(150).nullish(),
  phone: z.string().trim().max(40).nullish(),
  company_name: z.string().trim().max(200).nullish(),
  consent_email: z.boolean().optional(),
  custom_fields: customFields.optional(),
});

const convertSchema = z.object({
  opportunity: z
    .object({
      name: z.string().trim().min(1).max(200),
      amount: z.number().min(0).max(100_000_000).default(0),
      close_date: z.iso.date().nullish(),
    })
    .optional(),
});

export async function getWeights(db: Db = pool): Promise<Weights> {
  const { rows } = await db.query("SELECT value FROM settings WHERE key = 'lead_scoring'");
  return validateWeights(rows[0]?.value) ?? DEFAULT_WEIGHTS;
}

export async function updateWeights(user: User, input: unknown) {
  requireRole(user, "admin", "marketing", "manager");
  const w = validateWeights(input);
  if (!w) throw badRequest("Weights must be whole numbers from 0 to 100, with a source map");
  const updated = await tx(async (db) => {
    await db.query("UPDATE settings SET value = $1, updated_by = $2, updated_at = now() WHERE key = 'lead_scoring'", [JSON.stringify(w), user.id]);
    const { rows } = await db.query("SELECT id, title, email, phone, company_name, consent_email, source FROM leads WHERE status <> 'converted'");
    for (const l of rows) {
      const s = scoreLead(l, w);
      await db.query("UPDATE leads SET score = $2, score_factors = $3 WHERE id = $1", [l.id, s.score, JSON.stringify(s.factors)]);
    }
    await audit(user.id, "scoring.update", "settings", "lead_scoring", { rescored: rows.length }, db);
    return rows.length;
  });
  return { weights: w, rescored: updated };
}

export async function listLeads(user: User, url: URL) {
  requireRole(user, ...LEAD_ROLES);
  const p = pageParams(url);
  const params = new Params();
  const where = [visibleSql(user, "lead", "l", params)];
  const status = url.searchParams.get("status");
  if (status) where.push(`l.status = ${params.add(status)}`);
  else where.push("l.status <> 'converted'");
  const source = url.searchParams.get("source");
  if (source) where.push(`l.source = ${params.add(source)}`);
  if (url.searchParams.get("mine") === "1") where.push(`l.owner_id = ${params.add(user.id)}`);
  if (url.searchParams.get("unassigned") === "1") where.push("l.owner_id IS NULL");
  const q = cleanText(url.searchParams.get("q"));
  if (q) {
    const like = params.add(`%${q}%`);
    where.push(`(l.first_name || ' ' || l.last_name ILIKE ${like} OR l.email ILIKE ${like} OR l.company_name ILIKE ${like})`);
  }
  const order = url.searchParams.get("sort") === "recent" ? "l.created_at DESC" : "l.score DESC, l.created_at DESC";
  const { rows } = await pool.query(
    `SELECT l.id, l.first_name, l.last_name, l.email, l.phone, l.company_name, l.title, l.source, l.status, l.score, l.score_factors,
            l.owner_id, u.name AS owner_name, l.consent_email, l.created_at, count(*) OVER()::int AS total
       FROM leads l LEFT JOIN users u ON u.id = l.owner_id
      WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ${p.limit} OFFSET ${p.offset}`,
    params.values,
  );
  return paged(rows.map(({ total: _t, ...r }) => redact(user, "lead", r)), rows[0]?.total ?? 0, p);
}

export async function getLead(user: User, id: number) {
  requireRole(user, ...LEAD_ROLES);
  const lead = await getVisible(user, "lead", id);
  const activities = await pool.query(
    `SELECT a.id, a.kind, a.subject, a.body, a.due_at, a.done_at, a.source, a.created_at, u.name AS owner_name
       FROM activities a LEFT JOIN users u ON u.id = a.owner_id WHERE a.lead_id = $1 ORDER BY a.created_at DESC`,
    [id],
  );
  return { ...redact(user, "lead", lead), activities: activities.rows };
}

/**
 * Insert one lead. Duplicates (same email as another lead or an existing contact) are refused
 * with 409. Used by the API, the import commit and the public capture endpoint.
 */
export async function insertLead(
  db: Db,
  l: LeadInput,
  opts: { actorId: string | null; ownerId?: string | null; teamId?: string | null; importJobId?: number },
) {
  const ek = l.email ? emailKey(l.email) : null;
  if (l.email && !ek) throw badRequest("email: not a valid email address");
  const pk = l.phone ? phoneKey(l.phone) : null;
  if (l.phone && !pk) throw badRequest("phone: not a valid phone number");
  if (!ek && !pk) throw badRequest("A lead needs an email or a phone number");
  if (ek) {
    const { rows: c } = await db.query("SELECT id FROM contacts WHERE email_key = $1 AND deleted_at IS NULL", [ek]);
    if (c[0]) throw conflict("EXISTING_CONTACT", `${ek} is already a contact`, { contact_id: c[0].id });
  }
  const weights = await getWeights(db);
  const s = scoreLead({ ...l, email: ek }, weights);
  const { rows } = await db.query(
    `INSERT INTO leads (first_name, last_name, email, email_key, phone, phone_key, company_name, title, source, score, score_factors,
                        owner_id, team_id, consent_email, custom_fields, import_job_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     ON CONFLICT (email_key) WHERE email_key IS NOT NULL DO NOTHING RETURNING *`,
    [titleCase(l.first_name), titleCase(l.last_name), ek ?? null, ek, l.phone || null, pk, l.company_name || null, l.title || null, l.source,
      s.score, JSON.stringify(s.factors), opts.ownerId ?? null, opts.teamId ?? null, l.consent_email, JSON.stringify(l.custom_fields),
      opts.importJobId ?? null],
  );
  if (!rows[0]) {
    const { rows: ex } = await db.query("SELECT id FROM leads WHERE email_key = $1", [ek]);
    throw conflict("DUPLICATE_LEAD", `A lead with ${ek} already exists`, { lead_id: ex[0]?.id });
  }
  const lead = rows[0];
  await audit(opts.actorId, "lead.create", "lead", lead.id, { source: l.source, score: s.score }, db);
  await emit(db, "lead.created", "lead", lead.id, (await leadSnapshot(db, lead.id))!, { key: "created" });
  return lead;
}

export async function createLead(user: User, input: unknown) {
  requireRole(user, ...LEAD_ROLES);
  const l = parse(leadSchema, input);
  const own = user.role === "rep" || user.role === "manager";
  const lead = await tx((db) => insertLead(db, l, { actorId: user.id, ownerId: own ? user.id : null, teamId: own ? user.team_id : null }));
  await runDue();
  return redact(user, "lead", lead);
}

export async function updateLead(user: User, id: number, input: unknown) {
  const patch = parse(patchSchema, input);
  const result = await tx(async (db) => {
    const row = await getVisible<Record<string, unknown> & { owner_id: string | null; team_id: string | null; status: string }>(
      user, "lead", id, db, true,
    );
    assertCanEdit(user, "lead", row);
    if (row.status === "converted") throw conflict("ALREADY_CONVERTED", "Converted leads can't be changed");
    let teamId = row.team_id;
    if (patch.owner_id !== undefined && patch.owner_id !== row.owner_id) {
      if (user.role === "rep" && patch.owner_id !== user.id) throw forbidden("Reps can only take leads for themselves");
      if (patch.owner_id) {
        const { rows: u } = await db.query("SELECT team_id, role FROM users WHERE id = $1", [patch.owner_id]);
        if (!u[0] || !["rep", "manager"].includes(u[0].role)) throw badRequest("owner_id must be a sales rep or manager");
        teamId = u[0].team_id;
      } else teamId = null;
    }
    const phone = patch.phone !== undefined ? patch.phone : (row.phone as string | null);
    const pk = phone ? phoneKey(phone) : null;
    if (phone && !pk) throw badRequest("phone: not a valid phone number");
    const merged = { ...row, ...patch, phone };
    const s = scoreLead(merged as never, await getWeights(db));
    const { rows } = await db.query(
      `UPDATE leads SET status = $2, owner_id = $3, team_id = $4, title = $5, phone = $6, phone_key = $7, company_name = $8,
              consent_email = $9, custom_fields = $10, score = $11, score_factors = $12, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [id, merged.status, merged.owner_id ?? null, teamId, merged.title ?? null, phone || null, pk, merged.company_name ?? null,
        merged.consent_email, JSON.stringify(merged.custom_fields ?? {}), s.score, JSON.stringify(s.factors)],
    );
    await audit(user.id, "lead.update", "lead", id, { fields: Object.keys(patch), status: patch.status }, db);
    if (patch.status && patch.status !== row.status) {
      await emit(db, "lead.status_changed", "lead", id, (await leadSnapshot(db, id))!, { key: `${patch.status}:${Date.now()}` });
    }
    return rows[0];
  });
  await runDue();
  return redact(user, "lead", result);
}

/**
 * Lead → contact + company (+ optional deal), all in one transaction. Reuses an existing
 * company (same email domain or same name) and refuses if the email is already a contact.
 */
export async function convertLead(user: User, id: number, input: unknown) {
  requireRole(user, "rep", "manager", "admin");
  const c = parse(convertSchema, input ?? {});
  const result = await tx(async (db) => {
    const lead = await getVisible<Record<string, string | null> & { owner_id: string | null; team_id: string | null; consent_email: boolean }>(
      user, "lead", id, db, true,
    );
    assertCanEdit(user, "lead", lead);
    if (lead.status === "converted") throw conflict("ALREADY_CONVERTED", "This lead was already converted");
    if (lead.status === "disqualified") throw conflict("DISQUALIFIED", "Disqualified leads can't be converted");
    const owner = lead.owner_id ?? user.id;
    const { rows: ou } = await db.query("SELECT team_id FROM users WHERE id = $1", [owner]);
    const team = ou[0]?.team_id ?? user.team_id ?? "enterprise";

    if (lead.email_key) {
      const { rows } = await db.query("SELECT id FROM contacts WHERE email_key = $1 AND deleted_at IS NULL", [lead.email_key]);
      if (rows[0]) throw conflict("EXISTING_CONTACT", "A contact with this email already exists", { contact_id: rows[0].id });
    }

    // find or create the company
    let companyId: number | null = null;
    const domain = emailDomain(lead.email_key);
    const dk = domain && !FREE_EMAIL_DOMAINS.has(domain) ? domainKey(domain) : null;
    if (dk) {
      const { rows } = await db.query("SELECT id FROM companies WHERE domain_key = $1 AND deleted_at IS NULL", [dk]);
      companyId = rows[0]?.id ?? null;
    }
    if (!companyId && lead.company_name) {
      const { rows } = await db.query("SELECT id, name FROM companies WHERE deleted_at IS NULL");
      companyId = rows.find((r) => companyKey(r.name) === companyKey(lead.company_name))?.id ?? null;
    }
    if (!companyId && (lead.company_name || dk)) {
      const { rows } = await db.query(
        `INSERT INTO companies (name, domain, domain_key, owner_id, team_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [lead.company_name || dk, dk, dk, owner, team],
      );
      companyId = rows[0].id;
    }

    const { rows: ct } = await db.query(
      `INSERT INTO contacts (first_name, last_name, email, email_key, phone, phone_key, title, owner_id, team_id, consent_email, consent_source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [lead.first_name, lead.last_name, lead.email, lead.email_key, lead.phone, lead.phone_key, lead.title, owner, team, lead.consent_email,
        lead.consent_email ? `lead #${id}` : null],
    );
    const contactId = ct[0].id;
    if (companyId) {
      await db.query("INSERT INTO contact_companies (contact_id, company_id, role, is_primary) VALUES ($1, $2, $3, true)", [
        contactId, companyId, lead.title ?? "",
      ]);
    }

    let opportunityId: number | null = null;
    if (c.opportunity) {
      if (!companyId) throw badRequest("A deal needs a company: add a company name to the lead first");
      const { rows: st } = await db.query("SELECT id FROM stages WHERE pipeline_id = 1 AND kind = 'open' ORDER BY position LIMIT 1");
      const { rows: op } = await db.query(
        `INSERT INTO opportunities (name, company_id, primary_contact_id, pipeline_id, stage_id, amount, close_date, owner_id, team_id)
         VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8) RETURNING id`,
        [c.opportunity.name, companyId, contactId, st[0].id, c.opportunity.amount, c.opportunity.close_date ?? null, owner, team],
      );
      opportunityId = op[0].id;
      await db.query("INSERT INTO opportunity_members (opportunity_id, user_id, role) VALUES ($1, $2, 'owner')", [opportunityId, owner]);
      await db.query("INSERT INTO stage_history (opportunity_id, to_stage_id, changed_by) VALUES ($1, $2, $3)", [opportunityId, st[0].id, user.id]);
    }

    await db.query(
      `UPDATE leads SET status = 'converted', converted_contact_id = $2, converted_opportunity_id = $3, owner_id = $4, team_id = $5, updated_at = now()
        WHERE id = $1`,
      [id, contactId, opportunityId, owner, team],
    );
    await db.query("UPDATE activities SET contact_id = $2, company_id = coalesce(company_id, $3) WHERE lead_id = $1", [id, contactId, companyId]);
    await audit(user.id, "lead.convert", "lead", id, { contact_id: contactId, company_id: companyId, opportunity_id: opportunityId }, db);
    if (opportunityId) {
      await emit(db, "opportunity.stage_changed", "opportunity", opportunityId, (await opportunitySnapshot(db, opportunityId))!, { key: "v1" });
    }
    return { lead_id: id, contact_id: contactId, company_id: companyId, opportunity_id: opportunityId };
  });
  await runDue();
  return result;
}
