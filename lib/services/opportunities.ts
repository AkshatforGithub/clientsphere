import { z } from "zod";
import { assertCanEdit, Params, redact, visibleSql } from "../access";
import { audit, type Db } from "../audit";
import { pool, tx } from "../db";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { cleanText } from "../normalize";
import { requireRole, SALES, type User } from "../user";
import { customFields, pageParams, paged, parse } from "../validate";
import { emit, opportunitySnapshot, runDue } from "./automation";
import { getVisible, membersOf } from "./records";

const createSchema = z.object({
  name: z.string().trim().min(1).max(200),
  company_id: z.number().int().positive(),
  primary_contact_id: z.number().int().positive().nullish(),
  stage_id: z.number().int().positive().optional(),
  amount: z.number().min(0).max(100_000_000).default(0),
  close_date: z.iso.date().nullish(),
  visibility: z.enum(["private", "team", "org"]).default("team"),
  members: z.array(z.string().min(1)).max(10).default([]),
  custom_fields: customFields.default({}),
});

const updateSchema = z.object({
  version: z.number().int().positive(),
  name: z.string().trim().min(1).max(200).optional(),
  amount: z.number().min(0).max(100_000_000).optional(),
  close_date: z.iso.date().nullable().optional(),
  primary_contact_id: z.number().int().positive().nullable().optional(),
  visibility: z.enum(["private", "team", "org"]).optional(),
  owner_id: z.string().min(1).optional(),
  custom_fields: customFields.optional(),
});

const moveSchema = z.object({
  stage_id: z.number().int().positive(),
  version: z.number().int().positive(),
  lost_reason: z.string().trim().max(300).optional(),
});

type Stage = { id: number; name: string; position: number; probability: number; kind: "open" | "won" | "lost" };

export async function listStages(db: Db = pool, pipelineId = 1): Promise<Stage[]> {
  const { rows } = await db.query<Stage>("SELECT id, name, position, probability, kind FROM stages WHERE pipeline_id = $1 ORDER BY position", [pipelineId]);
  return rows;
}

export async function getPipelines() {
  const { rows } = await pool.query("SELECT id, name FROM pipelines ORDER BY id");
  return { items: await Promise.all(rows.map(async (p) => ({ ...p, stages: await listStages(pool, p.id) }))) };
}

/**
 * Which stage moves are allowed:
 * - open deals can move forward to any stage, back one stage, or close as won/lost
 * - won needs an amount above zero; lost needs a reason
 * - closed deals are locked; only a manager or admin can reopen them
 */
export function checkTransition(user: { role: string }, from: Stage, to: Stage, amount: number, lostReason?: string): string | null {
  if (from.id === to.id) return "The deal is already in that stage";
  if (from.kind !== "open") {
    if (to.kind !== "open") return "Closed deals can only be reopened to an open stage";
    if (!["manager", "admin"].includes(user.role)) return "Only a manager can reopen a closed deal";
    return null;
  }
  if (to.kind === "won" && amount <= 0) return "Set an amount before marking the deal won";
  if (to.kind === "lost" && !lostReason) return "Give a reason when marking a deal lost";
  if (to.kind === "open" && to.position < from.position - 1) return "Deals can only move back one stage at a time";
  return null;
}

const OPP_COLUMNS = `o.id, o.name, o.company_id, c.name AS company_name, o.primary_contact_id,
  ct.first_name || ' ' || ct.last_name AS primary_contact_name, o.stage_id, s.name AS stage_name, s.kind AS stage_kind,
  s.probability, s.position AS stage_position, o.amount::float AS amount, o.close_date, o.owner_id, u.name AS owner_name, o.team_id,
  o.visibility, o.version, o.stage_changed_at, o.closed_at, o.lost_reason, o.updated_at, o.created_at,
  coalesce((SELECT json_agg(json_build_object('id', mu.id, 'name', mu.name, 'role', m.role) ORDER BY m.role DESC, mu.name)
     FROM opportunity_members m JOIN users mu ON mu.id = m.user_id WHERE m.opportunity_id = o.id), '[]') AS members,
  (SELECT count(*) FROM activities t WHERE t.opportunity_id = o.id AND t.kind = 'task' AND t.done_at IS NULL AND t.due_at < now())::int AS overdue_tasks`;

const OPP_FROM = `FROM opportunities o JOIN stages s ON s.id = o.stage_id JOIN companies c ON c.id = o.company_id
  JOIN users u ON u.id = o.owner_id LEFT JOIN contacts ct ON ct.id = o.primary_contact_id`;

export async function listOpportunities(user: User, url: URL) {
  if (user.role === "marketing") throw forbidden("Marketing works with leads, not deals");
  const p = pageParams(url, 50);
  const params = new Params();
  const where = [visibleSql(user, "opportunity", "o", params)];
  const status = url.searchParams.get("status");
  if (status === "open" || status === "won" || status === "lost") where.push(`s.kind = ${params.add(status)}`);
  const stage = Number(url.searchParams.get("stage_id"));
  if (stage) where.push(`o.stage_id = ${params.add(stage)}`);
  const scope = url.searchParams.get("scope");
  if (scope === "mine")
    where.push(`EXISTS (SELECT 1 FROM opportunity_members mm WHERE mm.opportunity_id = o.id AND mm.user_id = ${params.add(user.id)})`);
  if (scope === "closing") where.push("o.close_date < date_trunc('month', current_date) + interval '1 month' AND s.kind = 'open'");
  const q = cleanText(url.searchParams.get("q"));
  if (q) where.push(`(o.name ILIKE ${params.add(`%${q}%`)} OR c.name ILIKE ${params.add(`%${q}%`)})`);
  const { rows } = await pool.query(
    `SELECT ${OPP_COLUMNS}, count(*) OVER()::int AS total ${OPP_FROM}
      WHERE ${where.join(" AND ")} ORDER BY s.position, o.close_date NULLS LAST, o.id LIMIT ${p.limit} OFFSET ${p.offset}`,
    params.values,
  );
  return paged(rows.map(({ total: _t, ...r }) => redact(user, "opportunity", r)), rows[0]?.total ?? 0, p);
}

export async function getOpportunity(user: User, id: number) {
  if (user.role === "marketing") throw forbidden("Marketing works with leads, not deals");
  await getVisible(user, "opportunity", id);
  const { rows } = await pool.query(`SELECT ${OPP_COLUMNS}, o.custom_fields ${OPP_FROM} WHERE o.id = $1`, [id]);
  const opp = rows[0];
  const history = await pool.query(
    `SELECT h.id, fs.name AS from_stage, ts.name AS to_stage, h.changed_at, u.name AS changed_by
       FROM stage_history h LEFT JOIN stages fs ON fs.id = h.from_stage_id JOIN stages ts ON ts.id = h.to_stage_id
       LEFT JOIN users u ON u.id = h.changed_by WHERE h.opportunity_id = $1 ORDER BY h.changed_at`,
    [id],
  );
  const activities = await pool.query(
    `SELECT a.id, a.kind, a.subject, a.body, a.due_at, a.done_at, a.source, a.created_at, u.name AS owner_name, a.owner_id
       FROM activities a LEFT JOIN users u ON u.id = a.owner_id
      WHERE a.opportunity_id = $1 OR (a.opportunity_id IS NULL AND a.contact_id = $2 AND $2 IS NOT NULL)
      ORDER BY coalesce(a.done_at, a.due_at, a.created_at) DESC LIMIT 50`,
    [id, opp.primary_contact_id],
  );
  const contacts = await pool.query(
    `SELECT ct.id, ct.first_name, ct.last_name, ct.title, cc.role FROM contact_companies cc JOIN contacts ct ON ct.id = cc.contact_id
      WHERE cc.company_id = $1 AND ct.deleted_at IS NULL ORDER BY ct.last_name`,
    [opp.company_id],
  );
  const proposals = await pool.query(
    `SELECT id, kind, payload, reason, status, decided_by, decided_at, activity_id FROM ai_proposals
      WHERE opportunity_id = $1 AND status = 'proposed' ORDER BY id`,
    [id],
  );
  const members = (opp.members as { id: string }[]).map((m) => m.id);
  return {
    ...redact(user, "opportunity", opp),
    can_edit: user.role === "admin" || (user.role !== "support" && canEditOpp(user, opp, members)),
    stages: await listStages(),
    history: history.rows,
    activities: activities.rows,
    company_contacts: contacts.rows,
    proposals: proposals.rows,
  };
}

function canEditOpp(user: User, opp: { owner_id: string; team_id: string }, members: string[]) {
  try {
    assertCanEdit(user, "opportunity", opp, members);
    return true;
  } catch {
    return false;
  }
}

/** The primary contact must actually work at the deal's company. */
async function assertContactAtCompany(db: Db, contactId: number, companyId: number) {
  const { rows } = await db.query("SELECT 1 FROM contact_companies WHERE contact_id = $1 AND company_id = $2", [contactId, companyId]);
  if (!rows[0]) throw badRequest("The main contact must be linked to the deal's company");
}

async function assertSalesUsers(db: Db, ids: string[]) {
  if (!ids.length) return;
  const { rows } = await db.query("SELECT id FROM users WHERE id = ANY($1) AND role IN ('rep', 'manager')", [ids]);
  if (rows.length !== new Set(ids).size) throw badRequest("Deal members must be sales reps or managers");
}

export async function createOpportunity(user: User, input: unknown) {
  requireRole(user, ...SALES);
  const o = parse(createSchema, input);
  const id = await tx(async (db) => {
    await getVisible(user, "company", o.company_id, db);
    if (o.primary_contact_id) await assertContactAtCompany(db, o.primary_contact_id, o.company_id);
    const stages = await listStages(db);
    const stage = o.stage_id ? stages.find((s) => s.id === o.stage_id) : stages[0];
    if (!stage || stage.kind !== "open") throw badRequest("New deals start in an open stage");
    const members = [...new Set(o.members.filter((m) => m !== user.id))];
    await assertSalesUsers(db, members);
    const { rows } = await db.query(
      `INSERT INTO opportunities (name, company_id, primary_contact_id, pipeline_id, stage_id, amount, close_date, owner_id, team_id, visibility, custom_fields)
       VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [o.name, o.company_id, o.primary_contact_id ?? null, stage.id, o.amount, o.close_date ?? null, user.id, user.team_id ?? "enterprise",
        o.visibility, JSON.stringify(o.custom_fields)],
    );
    const id = rows[0].id as number;
    await db.query("INSERT INTO opportunity_members (opportunity_id, user_id, role) VALUES ($1, $2, 'owner')", [id, user.id]);
    for (const m of members) await db.query("INSERT INTO opportunity_members (opportunity_id, user_id) VALUES ($1, $2)", [id, m]);
    await db.query("INSERT INTO stage_history (opportunity_id, to_stage_id, changed_by) VALUES ($1, $2, $3)", [id, stage.id, user.id]);
    await audit(user.id, "opportunity.create", "opportunity", id, { amount: o.amount }, db);
    await emit(db, "opportunity.stage_changed", "opportunity", id, (await opportunitySnapshot(db, id))!, { key: "v1" });
    return id;
  });
  await runDue();
  return getOpportunity(user, id);
}

/** Optimistic locking: the client sends the version it saw; a stale version gets 409. */
export async function updateOpportunity(user: User, id: number, input: unknown) {
  const u = parse(updateSchema, input);
  await tx(async (db) => {
    const row = await getVisible<{ owner_id: string; team_id: string; company_id: number; version: number }>(user, "opportunity", id, db, true);
    assertCanEdit(user, "opportunity", row, await membersOf(id, db));
    if (row.version !== u.version) throw conflict("STALE_VERSION", "Someone else changed this deal. Reload and try again.", { current_version: row.version });
    if (u.primary_contact_id) await assertContactAtCompany(db, u.primary_contact_id, row.company_id);
    let teamId: string | null = null;
    if (u.owner_id && u.owner_id !== row.owner_id) {
      if (!["manager", "admin"].includes(user.role)) throw forbidden("Only a manager can reassign a deal");
      await assertSalesUsers(db, [u.owner_id]);
      const { rows } = await db.query("SELECT team_id FROM users WHERE id = $1", [u.owner_id]);
      teamId = rows[0].team_id;
      await db.query("UPDATE opportunity_members SET role = 'collaborator' WHERE opportunity_id = $1 AND role = 'owner'", [id]);
      await db.query(
        `INSERT INTO opportunity_members (opportunity_id, user_id, role) VALUES ($1, $2, 'owner')
         ON CONFLICT (opportunity_id, user_id) DO UPDATE SET role = 'owner'`,
        [id, u.owner_id],
      );
    }
    await db.query(
      `UPDATE opportunities SET name = coalesce($2, name), amount = coalesce($3, amount),
              close_date = CASE WHEN $4::boolean THEN $5::date ELSE close_date END,
              primary_contact_id = CASE WHEN $6::boolean THEN $7::int ELSE primary_contact_id END,
              visibility = coalesce($8, visibility), owner_id = coalesce($9, owner_id), team_id = coalesce($10, team_id),
              custom_fields = coalesce($11, custom_fields), version = version + 1, updated_at = now()
        WHERE id = $1`,
      [id, u.name ?? null, u.amount ?? null, u.close_date !== undefined, u.close_date ?? null, u.primary_contact_id !== undefined,
        u.primary_contact_id ?? null, u.visibility ?? null, u.owner_id ?? null, teamId,
        u.custom_fields ? JSON.stringify(u.custom_fields) : null],
    );
    const { version: _v, ...fields } = u;
    await audit(user.id, "opportunity.update", "opportunity", id, { fields: Object.keys(fields), amount: u.amount }, db);
  });
  return getOpportunity(user, id);
}

export async function moveStage(user: User, id: number, input: unknown) {
  const m = parse(moveSchema, input);
  await tx(async (db) => {
    const row = await getVisible<{ owner_id: string; team_id: string; stage_id: number; version: number; amount: string }>(
      user, "opportunity", id, db, true,
    );
    assertCanEdit(user, "opportunity", row, await membersOf(id, db));
    if (row.version !== m.version)
      throw conflict("STALE_VERSION", "This deal was moved by someone else. Reload to see the latest stage.", { current_version: row.version });
    const stages = await listStages(db);
    const from = stages.find((s) => s.id === row.stage_id)!;
    const to = stages.find((s) => s.id === m.stage_id);
    if (!to) throw notFound("Stage not found");
    const problem = checkTransition(user, from, to, Number(row.amount), m.lost_reason);
    if (problem) throw conflict("INVALID_TRANSITION", problem);
    await db.query(
      `UPDATE opportunities SET stage_id = $2, version = version + 1, stage_changed_at = now(), updated_at = now(),
              closed_at = CASE WHEN $3 = 'open' THEN NULL ELSE now() END,
              lost_reason = CASE WHEN $3 = 'lost' THEN $4 ELSE NULL END
        WHERE id = $1`,
      [id, to.id, to.kind, m.lost_reason ?? null],
    );
    await db.query("INSERT INTO stage_history (opportunity_id, from_stage_id, to_stage_id, changed_by) VALUES ($1, $2, $3, $4)", [
      id, from.id, to.id, user.id,
    ]);
    await audit(user.id, "opportunity.stage", "opportunity", id, { from: from.name, to: to.name }, db);
    const snap = (await opportunitySnapshot(db, id))!;
    await emit(db, "opportunity.stage_changed", "opportunity", id, { ...snap, from_stage_name: from.name }, { key: `v${snap.version}` });
  });
  await runDue();
  return getOpportunity(user, id);
}

export async function addMember(user: User, id: number, input: unknown) {
  const { user_id } = parse(z.object({ user_id: z.string().min(1) }), input);
  await tx(async (db) => {
    const row = await getVisible<{ owner_id: string; team_id: string }>(user, "opportunity", id, db, true);
    assertCanEdit(user, "opportunity", row, await membersOf(id, db));
    await assertSalesUsers(db, [user_id]);
    await db.query("INSERT INTO opportunity_members (opportunity_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [id, user_id]);
    await audit(user.id, "opportunity.add_member", "opportunity", id, { user_id }, db);
  });
  return getOpportunity(user, id);
}

export async function removeMember(user: User, id: number, memberId: string) {
  await tx(async (db) => {
    const row = await getVisible<{ owner_id: string; team_id: string }>(user, "opportunity", id, db, true);
    assertCanEdit(user, "opportunity", row, await membersOf(id, db));
    if (memberId === row.owner_id) throw conflict("OWNER_REQUIRED", "The owner can't be removed. Reassign the deal first.");
    const res = await db.query("DELETE FROM opportunity_members WHERE opportunity_id = $1 AND user_id = $2", [id, memberId]);
    if (!res.rowCount) throw notFound("Not a member of this deal");
    await audit(user.id, "opportunity.remove_member", "opportunity", id, { user_id: memberId }, db);
  });
  return getOpportunity(user, id);
}
