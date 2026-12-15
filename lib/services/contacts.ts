import { z } from "zod";
import { assertCanEdit, Params, redact, visibleSql } from "../access";
import { audit, type Db } from "../audit";
import { pool, tx } from "../db";
import { badRequest, conflict, forbidden } from "../errors";
import { cleanText, emailKey, phoneKey, titleCase } from "../normalize";
import { requireRole, SALES, type User } from "../user";
import { customFields, pageParams, paged, parse } from "../validate";
import { getVisible } from "./records";

const contactSchema = z.object({
  first_name: z.string().trim().min(1).max(100),
  last_name: z.string().trim().max(100).default(""),
  email: z.string().trim().max(200).nullish(),
  phone: z.string().trim().max(40).nullish(),
  title: z.string().trim().max(150).nullish(),
  visibility: z.enum(["private", "team", "org"]).default("team"),
  consent_email: z.boolean().default(false),
  consent_source: z.string().trim().max(100).nullish(),
  custom_fields: customFields.default({}),
  company_id: z.number().int().positive().optional(),
  company_role: z.string().trim().max(100).default(""),
});

const linkSchema = z.object({
  company_id: z.number().int().positive(),
  role: z.string().trim().max(100).default(""),
  is_primary: z.boolean().default(false),
});

function keysFor(email: string | null | undefined, phone: string | null | undefined) {
  const ek = email ? emailKey(email) : null;
  if (email && !ek) throw badRequest("email: not a valid email address");
  const pk = phone ? phoneKey(phone) : null;
  if (phone && !pk) throw badRequest("phone: not a valid phone number");
  return { ek, pk };
}

export async function listContacts(user: User, url: URL) {
  const p = pageParams(url);
  const params = new Params();
  const where = [visibleSql(user, "contact", "ct", params)];
  const q = cleanText(url.searchParams.get("q"));
  if (q) {
    const like = params.add(`%${q}%`);
    where.push(`(ct.first_name || ' ' || ct.last_name ILIKE ${like} OR ct.email ILIKE ${like} OR ct.phone_key LIKE ${params.add(`%${q.replace(/\D/g, "") || "x"}%`)})`);
  }
  const companyId = Number(url.searchParams.get("company_id"));
  if (companyId) where.push(`EXISTS (SELECT 1 FROM contact_companies x WHERE x.contact_id = ct.id AND x.company_id = ${params.add(companyId)})`);
  const { rows } = await pool.query(
    `SELECT ct.id, ct.first_name, ct.last_name, ct.email, ct.phone, ct.title, ct.owner_id, u.name AS owner_name, ct.visibility,
            ct.consent_email, ct.updated_at,
            coalesce((SELECT json_agg(json_build_object('id', c.id, 'name', c.name, 'role', cc.role, 'is_primary', cc.is_primary)
                                      ORDER BY cc.is_primary DESC, c.name)
                        FROM contact_companies cc JOIN companies c ON c.id = cc.company_id
                       WHERE cc.contact_id = ct.id AND c.deleted_at IS NULL), '[]') AS companies,
            count(*) OVER()::int AS total
       FROM contacts ct JOIN users u ON u.id = ct.owner_id
      WHERE ${where.join(" AND ")} ORDER BY ct.last_name, ct.first_name LIMIT ${p.limit} OFFSET ${p.offset}`,
    params.values,
  );
  return paged(rows.map(({ total: _t, ...r }) => redact(user, "contact", r)), rows[0]?.total ?? 0, p);
}

export async function getContact(user: User, id: number) {
  const contact = await getVisible(user, "contact", id);
  const companies = await pool.query(
    `SELECT c.id, c.name, c.domain, cc.role, cc.is_primary FROM contact_companies cc JOIN companies c ON c.id = cc.company_id
      WHERE cc.contact_id = $1 AND c.deleted_at IS NULL ORDER BY cc.is_primary DESC, c.name`,
    [id],
  );
  const op = new Params([id]);
  const deals = await pool.query(
    `SELECT o.id, o.name, o.amount::float AS amount, s.name AS stage_name, s.kind AS stage_kind, c.name AS company_name
       FROM opportunities o JOIN stages s ON s.id = o.stage_id JOIN companies c ON c.id = o.company_id
      WHERE o.primary_contact_id = $1 AND ${visibleSql(user, "opportunity", "o", op)} ORDER BY s.position`,
    op.values,
  );
  const activities = await pool.query(
    `SELECT a.id, a.kind, a.subject, a.body, a.due_at, a.done_at, a.source, a.created_at, u.name AS owner_name, a.opportunity_id
       FROM activities a LEFT JOIN users u ON u.id = a.owner_id WHERE a.contact_id = $1 ORDER BY a.created_at DESC LIMIT 30`,
    [id],
  );
  // contact details are personal data: record who looked
  await audit(user.id, "contact.view", "contact", id);
  return {
    ...redact(user, "contact", contact),
    companies: companies.rows,
    opportunities: deals.rows.map((r) => redact(user, "opportunity", r)),
    activities: user.role === "marketing" ? [] : activities.rows,
  };
}

async function assertCompanyVisible(user: User, companyId: number, db: Db) {
  await getVisible(user, "company", companyId, db);
}

export async function createContact(user: User, input: unknown) {
  requireRole(user, ...SALES);
  const c = parse(contactSchema, input);
  const { ek, pk } = keysFor(c.email, c.phone);
  return tx(async (db) => {
    if (ek) {
      const { rows } = await db.query("SELECT id FROM contacts WHERE email_key = $1 AND deleted_at IS NULL", [ek]);
      if (rows[0]) throw conflict("DUPLICATE_CONTACT", `A contact with ${ek} already exists`, { existing_id: rows[0].id });
    }
    if (c.company_id) await assertCompanyVisible(user, c.company_id, db);
    const { rows } = await db.query(
      `INSERT INTO contacts (first_name, last_name, email, email_key, phone, phone_key, title, owner_id, team_id, visibility,
                             consent_email, consent_source, custom_fields)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [titleCase(c.first_name), titleCase(c.last_name), c.email || null, ek, c.phone || null, pk, c.title ?? null, user.id,
        user.team_id ?? "enterprise", c.visibility, c.consent_email, c.consent_email ? (c.consent_source ?? "manual entry") : null,
        JSON.stringify(c.custom_fields)],
    );
    if (c.company_id) {
      await db.query("INSERT INTO contact_companies (contact_id, company_id, role, is_primary) VALUES ($1, $2, $3, true)", [
        rows[0].id,
        c.company_id,
        c.company_role,
      ]);
    }
    await audit(user.id, "contact.create", "contact", rows[0].id, {}, db);
    return redact(user, "contact", rows[0]);
  });
}

export async function updateContact(user: User, id: number, input: unknown) {
  const patch = parse(contactSchema.omit({ company_id: true, company_role: true }).partial(), input);
  return tx(async (db) => {
    const row = await getVisible<{ owner_id: string; team_id: string; visibility: string; email: string | null; phone: string | null }>(
      user, "contact", id, db, true,
    );
    assertCanEdit(user, "contact", row);
    const email = patch.email !== undefined ? patch.email : row.email;
    const phone = patch.phone !== undefined ? patch.phone : row.phone;
    const { ek, pk } = keysFor(email, phone);
    if (ek) {
      const { rows } = await db.query("SELECT id FROM contacts WHERE email_key = $1 AND deleted_at IS NULL AND id <> $2", [ek, id]);
      if (rows[0]) throw conflict("DUPLICATE_CONTACT", `Another contact already uses ${ek}`, { existing_id: rows[0].id });
    }
    const { rows } = await db.query(
      `UPDATE contacts SET first_name = coalesce($2, first_name), last_name = coalesce($3, last_name), email = $4, email_key = $5,
              phone = $6, phone_key = $7, title = coalesce($8, title), visibility = coalesce($9, visibility),
              consent_email = coalesce($10, consent_email),
              consent_source = CASE WHEN $10::boolean IS NULL THEN consent_source WHEN $10 THEN coalesce($11, 'manual entry') ELSE NULL END,
              custom_fields = coalesce($12, custom_fields), updated_at = now()
        WHERE id = $1 RETURNING *`,
      [id, patch.first_name ? titleCase(patch.first_name) : null, patch.last_name != null ? titleCase(patch.last_name) : null, email || null, ek,
        phone || null, pk, patch.title ?? null, patch.visibility ?? null, patch.consent_email ?? null, patch.consent_source ?? null,
        patch.custom_fields ? JSON.stringify(patch.custom_fields) : null],
    );
    await audit(user.id, "contact.update", "contact", id, { fields: Object.keys(patch) }, db);
    return redact(user, "contact", rows[0]);
  });
}

/** Blocked while the contact is the main contact on an open deal. */
export async function deleteContact(user: User, id: number) {
  return tx(async (db) => {
    const row = await getVisible<{ owner_id: string; team_id: string; visibility: string }>(user, "contact", id, db, true);
    assertCanEdit(user, "contact", row);
    const { rows } = await db.query(
      `SELECT o.name FROM opportunities o JOIN stages s ON s.id = o.stage_id WHERE o.primary_contact_id = $1 AND s.kind = 'open'`,
      [id],
    );
    if (rows.length) throw conflict("PRIMARY_ON_OPEN_DEAL", `This contact is the main contact on: ${rows.map((r) => r.name).join(", ")}`);
    await db.query("UPDATE contacts SET deleted_at = now() WHERE id = $1", [id]);
    await audit(user.id, "contact.delete", "contact", id, {}, db);
    return { ok: true };
  });
}

/** Add or update a contact-company link. Making it primary demotes the contact's other primary link. */
export async function linkCompany(user: User, contactId: number, input: unknown) {
  const l = parse(linkSchema, input);
  return tx(async (db) => {
    const contact = await getVisible<{ owner_id: string; team_id: string; visibility: string }>(user, "contact", contactId, db, true);
    assertCanEdit(user, "contact", contact);
    await assertCompanyVisible(user, l.company_id, db);
    if (l.is_primary) await db.query("UPDATE contact_companies SET is_primary = false WHERE contact_id = $1", [contactId]);
    await db.query(
      `INSERT INTO contact_companies (contact_id, company_id, role, is_primary) VALUES ($1, $2, $3, $4)
       ON CONFLICT (contact_id, company_id) DO UPDATE SET role = EXCLUDED.role, is_primary = EXCLUDED.is_primary`,
      [contactId, l.company_id, l.role, l.is_primary],
    );
    await audit(user.id, "contact.link_company", "contact", contactId, { company_id: l.company_id, is_primary: l.is_primary }, db);
    return { ok: true };
  });
}

/** Unlinking is blocked while the contact is the main contact on an open deal with that company. */
export async function unlinkCompany(user: User, contactId: number, companyId: number) {
  if (!companyId) throw badRequest("company_id is required");
  return tx(async (db) => {
    const contact = await getVisible<{ owner_id: string; team_id: string; visibility: string }>(user, "contact", contactId, db, true);
    assertCanEdit(user, "contact", contact);
    const { rows: open } = await db.query(
      `SELECT o.name FROM opportunities o JOIN stages s ON s.id = o.stage_id
        WHERE o.primary_contact_id = $1 AND o.company_id = $2 AND s.kind = 'open'`,
      [contactId, companyId],
    );
    if (open.length) throw conflict("PRIMARY_ON_OPEN_DEAL", `Still the main contact on open deal: ${open.map((r) => r.name).join(", ")}`);
    const res = await db.query("DELETE FROM contact_companies WHERE contact_id = $1 AND company_id = $2", [contactId, companyId]);
    if (!res.rowCount) throw badRequest("This contact is not linked to that company");
    await audit(user.id, "contact.unlink_company", "contact", contactId, { company_id: companyId }, db);
    return { ok: true };
  });
}

export function assertNotSupportWrite(user: User) {
  if (user.role === "support") throw forbidden("Support has read-only access");
}
