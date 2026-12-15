import { z } from "zod";
import { canEdit } from "../access";
import { audit } from "../audit";
import { pool, tx } from "../db";
import { badRequest, forbidden, notFound } from "../errors";
import type { User } from "../user";
import { parse } from "../validate";
import { getVisible, membersOf } from "./records";

const activitySchema = z
  .object({
    kind: z.enum(["call", "email", "meeting", "note", "task"]),
    subject: z.string().trim().min(1).max(300),
    body: z.string().trim().max(5000).default(""),
    due_at: z.iso.datetime({ offset: true }).nullish(),
    done: z.boolean().default(false),
    contact_id: z.number().int().positive().nullish(),
    company_id: z.number().int().positive().nullish(),
    opportunity_id: z.number().int().positive().nullish(),
    lead_id: z.number().int().positive().nullish(),
  })
  .refine((a) => a.contact_id || a.company_id || a.opportunity_id || a.lead_id, "Link the activity to a contact, company, deal or lead");

/** Anyone who can see the linked records can log against them; support only logs calls and notes. */
export async function createActivity(user: User, input: unknown) {
  const a = parse(activitySchema, input);
  if (user.role === "support" && !["call", "note"].includes(a.kind)) throw forbidden("Support can log calls and notes");
  if (user.role === "marketing" && !a.lead_id) throw forbidden("Marketing logs activity on leads");
  if (a.kind === "task" && !a.due_at) throw badRequest("Tasks need a due date");
  return tx(async (db) => {
    let companyId = a.company_id ?? null;
    let contactId = a.contact_id ?? null;
    if (a.opportunity_id) {
      const opp = await getVisible<{ company_id: number; primary_contact_id: number | null }>(user, "opportunity", a.opportunity_id, db);
      if (user.role === "support") throw forbidden("Support can't log on deals");
      companyId ??= opp.company_id;
      contactId ??= opp.primary_contact_id;
    }
    if (a.contact_id) await getVisible(user, "contact", a.contact_id, db);
    if (a.company_id) await getVisible(user, "company", a.company_id, db);
    if (a.lead_id) await getVisible(user, "lead", a.lead_id, db);
    const { rows } = await db.query(
      `INSERT INTO activities (kind, subject, body, due_at, done_at, owner_id, contact_id, company_id, opportunity_id, lead_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $6) RETURNING *`,
      [a.kind, a.subject, a.body, a.due_at ?? null, a.kind === "task" && !a.done ? null : new Date(), user.id, contactId, companyId,
        a.opportunity_id ?? null, a.lead_id ?? null],
    );
    await audit(user.id, "activity.create", "activity", rows[0].id, { kind: a.kind }, db);
    return rows[0];
  });
}

/** Tick a task done (or reopen it). The task owner or anyone who can edit the linked deal may do this. */
export async function setTaskDone(user: User, id: number, input: unknown) {
  const { done } = parse(z.object({ done: z.boolean() }), input);
  return tx(async (db) => {
    const { rows } = await db.query("SELECT * FROM activities WHERE id = $1 FOR UPDATE", [id]);
    const task = rows[0];
    if (!task || task.kind !== "task") throw notFound("Task not found");
    let allowed = task.owner_id === user.id || user.role === "admin";
    if (!allowed && task.opportunity_id) {
      const opp = await getVisible<{ owner_id: string; team_id: string }>(user, "opportunity", task.opportunity_id, db).catch(() => null);
      allowed = !!opp && canEdit(user, "opportunity", opp, await membersOf(task.opportunity_id, db));
    }
    if (!allowed) throw forbidden("Only the task owner can change it");
    const { rows: out } = await db.query("UPDATE activities SET done_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id = $1 RETURNING *", [id, done]);
    await audit(user.id, done ? "task.done" : "task.reopen", "activity", id, {}, db);
    return out[0];
  });
}

/** Open tasks assigned to me (and, for managers, my team), soonest first. */
export async function myTasks(user: User, url: URL) {
  const team = url.searchParams.get("team") === "1" && user.role === "manager";
  const { rows } = await pool.query(
    `SELECT a.id, a.subject, a.body, a.due_at, a.source, a.owner_id, u.name AS owner_name, a.opportunity_id, o.name AS opportunity_name,
            a.contact_id, ct.first_name || ' ' || ct.last_name AS contact_name, a.lead_id, a.company_id, c.name AS company_name
       FROM activities a JOIN users u ON u.id = a.owner_id
       LEFT JOIN opportunities o ON o.id = a.opportunity_id LEFT JOIN contacts ct ON ct.id = a.contact_id
       LEFT JOIN companies c ON c.id = a.company_id
      WHERE a.kind = 'task' AND a.done_at IS NULL AND ${team ? "u.team_id = $1" : "a.owner_id = $1"}
      ORDER BY a.due_at NULLS LAST LIMIT 50`,
    [team ? user.team_id : user.id],
  );
  return { items: rows };
}

export async function listUsers() {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.email, u.role, u.team_id, t.name AS team_name FROM users u LEFT JOIN teams t ON t.id = u.team_id
      ORDER BY array_position(ARRAY['rep', 'manager', 'marketing', 'support', 'admin'], u.role), u.name`,
  );
  return { items: rows };
}
