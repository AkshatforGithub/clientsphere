import { z } from "zod";
import { assertCanEdit, Params, redact, visibleSql } from "../access";
import { audit } from "../audit";
import { pool, tx } from "../db";
import { conflict } from "../errors";
import { cleanText, domainKey } from "../normalize";
import { requireRole, SALES, type User } from "../user";
import { customFields, pageParams, paged, parse } from "../validate";
import { getVisible } from "./records";

const companySchema = z.object({
  name: z.string().trim().min(1).max(200),
  domain: z.string().trim().max(200).nullish(),
  industry: z.string().trim().max(100).nullish(),
  employees: z.number().int().min(0).max(10_000_000).nullish(),
  visibility: z.enum(["private", "team", "org"]).default("team"),
  custom_fields: customFields.default({}),
});

export async function listCompanies(user: User, url: URL) {
  const p = pageParams(url);
  const params = new Params();
  const where = [visibleSql(user, "company", "c", params)];
  const q = cleanText(url.searchParams.get("q"));
  if (q) where.push(`(c.name ILIKE ${params.add(`%${q}%`)} OR c.domain ILIKE ${params.add(`%${q}%`)})`);
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.domain, c.industry, c.employees, c.owner_id, u.name AS owner_name, c.team_id, c.visibility, c.updated_at,
            (SELECT count(*) FROM contact_companies cc JOIN contacts ct ON ct.id = cc.contact_id
              WHERE cc.company_id = c.id AND ct.deleted_at IS NULL)::int AS contact_count,
            (SELECT count(*) FROM opportunities o JOIN stages s ON s.id = o.stage_id WHERE o.company_id = c.id AND s.kind = 'open')::int AS open_deals,
            count(*) OVER()::int AS total
       FROM companies c JOIN users u ON u.id = c.owner_id
      WHERE ${where.join(" AND ")} ORDER BY c.name LIMIT ${p.limit} OFFSET ${p.offset}`,
    params.values,
  );
  return paged(rows.map(({ total: _t, ...r }) => redact(user, "company", r)), rows[0]?.total ?? 0, p);
}

export async function getCompany(user: User, id: number) {
  const company = await getVisible(user, "company", id);
  const cp = new Params([id]);
  const contacts = await pool.query(
    `SELECT ct.id, ct.first_name, ct.last_name, ct.email, ct.phone, ct.title, cc.role, cc.is_primary
       FROM contact_companies cc JOIN contacts ct ON ct.id = cc.contact_id
      WHERE cc.company_id = $1 AND ${visibleSql(user, "contact", "ct", cp)} ORDER BY cc.is_primary DESC, ct.last_name`,
    cp.values,
  );
  const op = new Params([id]);
  const deals = await pool.query(
    `SELECT o.id, o.name, o.amount::float AS amount, o.close_date, s.name AS stage_name, s.kind AS stage_kind, o.owner_id
       FROM opportunities o JOIN stages s ON s.id = o.stage_id
      WHERE o.company_id = $1 AND ${visibleSql(user, "opportunity", "o", op)} ORDER BY s.position, o.close_date`,
    op.values,
  );
  const activities = await pool.query(
    `SELECT a.id, a.kind, a.subject, a.body, a.due_at, a.done_at, a.source, a.created_at, u.name AS owner_name
       FROM activities a LEFT JOIN users u ON u.id = a.owner_id WHERE a.company_id = $1 ORDER BY a.created_at DESC LIMIT 30`,
    [id],
  );
  return {
    ...redact(user, "company", company),
    contacts: contacts.rows.map((r) => redact(user, "contact", r)),
    opportunities: deals.rows.map((r) => redact(user, "opportunity", r)),
    activities: user.role === "marketing" ? [] : activities.rows,
  };
}

export async function createCompany(user: User, input: unknown) {
  requireRole(user, ...SALES);
  const c = parse(companySchema, input);
  const key = domainKey(c.domain);
  if (key) {
    const { rows } = await pool.query("SELECT id FROM companies WHERE domain_key = $1 AND deleted_at IS NULL", [key]);
    if (rows[0]) throw conflict("DUPLICATE_COMPANY", `A company with domain ${key} already exists`, { existing_id: rows[0].id });
  }
  return tx(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO companies (name, domain, domain_key, industry, employees, owner_id, team_id, visibility, custom_fields)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [c.name, c.domain || null, key, c.industry ?? null, c.employees ?? null, user.id, user.team_id ?? "enterprise", c.visibility,
        JSON.stringify(c.custom_fields)],
    );
    await audit(user.id, "company.create", "company", rows[0].id, { name: c.name }, db);
    return redact(user, "company", rows[0]);
  });
}

export async function updateCompany(user: User, id: number, input: unknown) {
  const patch = parse(companySchema.partial(), input);
  return tx(async (db) => {
    const row = await getVisible<{ owner_id: string; team_id: string; visibility: string; domain: string | null }>(user, "company", id, db, true);
    assertCanEdit(user, "company", row);
    const domain = patch.domain !== undefined ? patch.domain : row.domain;
    const key = domainKey(domain);
    if (key) {
      const { rows } = await db.query("SELECT id FROM companies WHERE domain_key = $1 AND deleted_at IS NULL AND id <> $2", [key, id]);
      if (rows[0]) throw conflict("DUPLICATE_COMPANY", `A company with domain ${key} already exists`, { existing_id: rows[0].id });
    }
    const { rows } = await db.query(
      `UPDATE companies SET name = coalesce($2, name), domain = $3, domain_key = $4, industry = coalesce($5, industry),
              employees = coalesce($6, employees), visibility = coalesce($7, visibility),
              custom_fields = coalesce($8, custom_fields), updated_at = now()
        WHERE id = $1 RETURNING *`,
      [id, patch.name ?? null, domain || null, key, patch.industry ?? null, patch.employees ?? null, patch.visibility ?? null,
        patch.custom_fields ? JSON.stringify(patch.custom_fields) : null],
    );
    await audit(user.id, "company.update", "company", id, { fields: Object.keys(patch) }, db);
    return redact(user, "company", rows[0]);
  });
}

/** Soft delete. Blocked while the company still has open deals, so no deal points at a removed company. */
export async function deleteCompany(user: User, id: number) {
  return tx(async (db) => {
    const row = await getVisible<{ owner_id: string; team_id: string; visibility: string }>(user, "company", id, db, true);
    assertCanEdit(user, "company", row);
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM opportunities o JOIN stages s ON s.id = o.stage_id WHERE o.company_id = $1 AND s.kind = 'open'`,
      [id],
    );
    if (rows[0].n > 0) throw conflict("HAS_OPEN_DEALS", `This company has ${rows[0].n} open deal(s). Close or move them first.`);
    await db.query("UPDATE companies SET deleted_at = now() WHERE id = $1", [id]);
    await audit(user.id, "company.delete", "company", id, {}, db);
    return { ok: true };
  });
}
