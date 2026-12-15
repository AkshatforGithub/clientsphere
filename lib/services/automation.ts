import type { PoolClient } from "pg";
import { z } from "zod";
import { audit, type Db } from "../audit";
import { pool, tx } from "../db";
import { badRequest, log, notFound } from "../errors";
import { requireRole, type User } from "../user";
import { pageParams, paged, parse } from "../validate";

/**
 * Workflow automation.
 *
 * emit() is called inside the transaction that changed a record. It matches enabled rules
 * and queues one run per (rule, event, record, event key) — the unique dedupe_key makes a
 * repeated event a no-op. runDue() claims due runs with SKIP LOCKED, runs each one in its own
 * transaction, and retries failures with backoff up to max_attempts.
 *
 * Loop guard: actions may change records and fire new events. Each follow-on event carries
 * depth + 1; past MAX_DEPTH the run is recorded as skipped instead of executed.
 */
export const MAX_DEPTH = 3;
export const TRIGGERS = ["lead.created", "lead.status_changed", "opportunity.stage_changed", "task.overdue"] as const;
export type Trigger = (typeof TRIGGERS)[number];
type EntityType = "lead" | "opportunity" | "task";

const conditionSchema = z.object({
  field: z.string().regex(/^[a-z_]+$/),
  op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "in", "contains"]),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))]),
});

const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("create_task"), subject: z.string().min(1).max(200), due_in_days: z.number().int().min(0).max(90).default(1) }),
  z.object({
    type: z.literal("assign_owner"),
    strategy: z.literal("round_robin"),
    team_id: z.string().min(1),
  }),
  z.object({ type: z.literal("set_field"), field: z.literal("status"), value: z.enum(["new", "working", "qualified", "disqualified"]) }),
  z.object({
    type: z.literal("send_email"),
    to: z.enum(["record", "owner"]),
    subject: z.string().min(1).max(200),
    body: z.string().max(2000).default(""),
  }),
]);

export const ruleSchema = z.object({
  name: z.string().trim().min(1).max(120),
  trigger: z.enum(TRIGGERS),
  conditions: z.array(conditionSchema).max(10).default([]),
  actions: z.array(actionSchema).min(1).max(5),
  delay_minutes: z.number().int().min(0).max(43200).default(0),
  enabled: z.boolean().default(true),
});

export type Condition = z.infer<typeof conditionSchema>;
export type Action = z.infer<typeof actionSchema>;
type Snapshot = Record<string, unknown>;

export function matches(conditions: Condition[], s: Snapshot): boolean {
  return conditions.every((c) => {
    const v = s[c.field];
    switch (c.op) {
      case "eq":
        return v === c.value;
      case "neq":
        return v !== c.value;
      case "gt":
        return Number(v) > Number(c.value);
      case "gte":
        return Number(v) >= Number(c.value);
      case "lt":
        return Number(v) < Number(c.value);
      case "lte":
        return Number(v) <= Number(c.value);
      case "in":
        return Array.isArray(c.value) && (c.value as unknown[]).includes(v);
      case "contains":
        return typeof v === "string" && v.toLowerCase().includes(String(c.value).toLowerCase());
    }
  });
}

/** {{field}} placeholders filled from the record. */
export function render(template: string, s: Snapshot): string {
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => (s[k] == null ? "" : String(s[k])));
}

export async function emit(
  db: Db,
  event: Trigger,
  entityType: EntityType,
  entityId: number,
  snapshot: Snapshot,
  opts: { depth?: number; key: string },
): Promise<number> {
  const depth = opts.depth ?? 0;
  const { rows: rules } = await db.query<{ id: number; conditions: Condition[]; delay_minutes: number }>(
    "SELECT id, conditions, delay_minutes FROM automation_rules WHERE enabled AND trigger = $1 ORDER BY id",
    [event],
  );
  let queued = 0;
  for (const rule of rules) {
    if (!matches(rule.conditions, snapshot)) continue;
    const dedupeKey = `${rule.id}:${event}:${entityType}:${entityId}:${opts.key}`;
    const guarded = depth > MAX_DEPTH;
    const res = await db.query(
      `INSERT INTO automation_runs (rule_id, event, entity_type, entity_id, dedupe_key, depth, payload, status, last_error, run_at, finished_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + make_interval(mins => $10), $11)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        rule.id,
        event,
        entityType,
        entityId,
        dedupeKey,
        depth,
        JSON.stringify(snapshot),
        guarded ? "skipped" : "pending",
        guarded ? `Loop guard: chain depth ${depth} is over the limit of ${MAX_DEPTH}` : null,
        rule.delay_minutes,
        guarded ? new Date() : null,
      ],
    );
    queued += res.rowCount ?? 0;
  }
  return queued;
}

// ---------- snapshots: the fields conditions and templates can use ----------

export async function leadSnapshot(db: Db, id: number): Promise<Snapshot | null> {
  const { rows } = await db.query(
    `SELECT id, first_name, last_name, email, phone, company_name, title, source, status, score, owner_id, team_id, consent_email
       FROM leads WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function opportunitySnapshot(db: Db, id: number): Promise<Snapshot | null> {
  const { rows } = await db.query(
    `SELECT o.id, o.name, o.amount::float AS amount, o.owner_id, o.team_id, o.company_id, o.primary_contact_id, o.version,
            s.name AS stage_name, s.kind AS stage_kind, s.probability, c.name AS company_name
       FROM opportunities o JOIN stages s ON s.id = o.stage_id JOIN companies c ON c.id = o.company_id WHERE o.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

async function taskSnapshot(db: Db, id: number): Promise<Snapshot | null> {
  const { rows } = await db.query(
    `SELECT id, subject, owner_id, due_at, done_at, lead_id, opportunity_id, contact_id, company_id FROM activities WHERE id = $1 AND kind = 'task'`,
    [id],
  );
  return rows[0] ?? null;
}

async function currentSnapshot(db: Db, type: string, id: number) {
  if (type === "lead") return leadSnapshot(db, id);
  if (type === "opportunity") return opportunitySnapshot(db, id);
  return taskSnapshot(db, id);
}

// ---------- actions ----------

class ActionError extends Error {}

type Run = {
  id: number;
  rule_id: number;
  event: string;
  entity_type: EntityType;
  entity_id: number;
  depth: number;
  attempts: number;
  max_attempts: number;
  payload: Snapshot;
};

async function runAction(db: PoolClient, run: Run, index: number, action: Action, s: Snapshot): Promise<string> {
  const key = `auto:${run.id}:${index}`;
  switch (action.type) {
    case "create_task": {
      const links =
        run.entity_type === "lead"
          ? { lead_id: s.id }
          : run.entity_type === "opportunity"
            ? { opportunity_id: s.id, company_id: s.company_id, contact_id: s.primary_contact_id }
            : { lead_id: s.lead_id, opportunity_id: s.opportunity_id, contact_id: s.contact_id, company_id: s.company_id };
      const res = await db.query(
        `INSERT INTO activities (kind, subject, due_at, owner_id, lead_id, opportunity_id, contact_id, company_id, source, external_id)
         VALUES ('task', $1, now() + make_interval(days => $2), $3, $4, $5, $6, $7, 'automation', $8)
         ON CONFLICT (external_id) DO NOTHING RETURNING id`,
        [render(action.subject, s), action.due_in_days, s.owner_id ?? null, links.lead_id ?? null, links.opportunity_id ?? null,
          links.contact_id ?? null, links.company_id ?? null, key],
      );
      return res.rows[0] ? `created task #${res.rows[0].id}` : "task already created";
    }
    case "assign_owner": {
      if (run.entity_type !== "lead") return "skipped: only leads can be routed";
      if (s.owner_id) return `skipped: already owned by ${s.owner_id}`;
      // round robin = the rep on the team with the fewest open leads
      const { rows } = await db.query<{ id: string }>(
        `SELECT u.id FROM users u
           LEFT JOIN leads l ON l.owner_id = u.id AND l.status IN ('new', 'working', 'qualified')
          WHERE u.team_id = $1 AND u.role = 'rep'
          GROUP BY u.id ORDER BY count(l.id), u.id LIMIT 1`,
        [action.team_id],
      );
      if (!rows[0]) throw new ActionError(`No reps on team ${action.team_id}`);
      await db.query("UPDATE leads SET owner_id = $2, team_id = $3, updated_at = now() WHERE id = $1", [s.id, rows[0].id, action.team_id]);
      s.owner_id = rows[0].id;
      return `assigned to ${rows[0].id}`;
    }
    case "set_field": {
      if (run.entity_type !== "lead") return "skipped: set_field works on leads";
      if (s.status === "converted") return "skipped: lead already converted";
      if (s.status === action.value) return `status already ${action.value}`;
      await db.query("UPDATE leads SET status = $2, updated_at = now() WHERE id = $1", [s.id, action.value]);
      const next = { ...s, status: action.value };
      await emit(db, "lead.status_changed", "lead", Number(s.id), next, { depth: run.depth + 1, key: `run${run.id}` });
      Object.assign(s, next);
      return `status set to ${action.value}`;
    }
    case "send_email": {
      let to: string | null = null;
      if (action.to === "owner") {
        if (!s.owner_id) return "skipped: record has no owner";
        const { rows } = await db.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [s.owner_id]);
        to = rows[0]?.email ?? null;
      } else {
        if (run.entity_type !== "lead") return "skipped: only leads have a direct email";
        if (!s.consent_email) return "skipped: no email consent";
        to = (s.email as string) ?? null;
      }
      if (!to) return "skipped: no email address";
      const { rows: outage } = await db.query("SELECT value FROM settings WHERE key = 'email_outage'");
      if (outage[0]?.value === true) throw new ActionError("Email provider unavailable (sandbox outage)");
      const res = await db.query(
        `INSERT INTO outbox (channel, to_address, subject, body, related, idempotency_key)
         VALUES ('email', $1, $2, $3, $4, $5) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
        [to, render(action.subject, s), render(action.body, s), JSON.stringify({ rule_id: run.rule_id, run_id: run.id }), key],
      );
      return res.rows[0] ? `emailed ${to}` : "email already sent";
    }
  }
}

/** Find overdue tasks and fire task.overdue once per task. */
async function scanOverdue() {
  const { rows } = await pool.query<{ id: number }>(
    `SELECT id FROM activities WHERE kind = 'task' AND done_at IS NULL AND due_at < now() ORDER BY due_at LIMIT 50`,
  );
  for (const r of rows) {
    const s = await taskSnapshot(pool, r.id);
    if (s) await emit(pool, "task.overdue", "task", r.id, s, { key: "overdue" });
  }
}

export function backoffSeconds(attempt: number) {
  return 30 * 2 ** (attempt - 1);
}

export type RunSummary = { processed: number; succeeded: number; retrying: number; failed: number };

export async function runDue(limit = 25): Promise<RunSummary> {
  await scanOverdue();
  const summary: RunSummary = { processed: 0, succeeded: 0, retrying: 0, failed: 0 };
  const { rows: claimed } = await pool.query<Run>(
    `UPDATE automation_runs SET status = 'running', attempts = attempts + 1
      WHERE id IN (SELECT id FROM automation_runs WHERE status = 'pending' AND run_at <= now()
                    ORDER BY run_at, id LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING id, rule_id, event, entity_type, entity_id, depth, attempts, max_attempts, payload`,
    [limit],
  );
  for (const run of claimed) {
    summary.processed++;
    try {
      const results = await tx(async (db) => {
        const { rows } = await db.query<{ actions: Action[]; enabled: boolean }>("SELECT actions, enabled FROM automation_rules WHERE id = $1", [run.rule_id]);
        if (!rows[0]?.enabled) return ["skipped: rule disabled"];
        // delayed runs act on the record as it is now
        const s = (await currentSnapshot(db, run.entity_type, run.entity_id)) ?? run.payload;
        const out: string[] = [];
        for (const [i, a] of rows[0].actions.entries()) out.push(await runAction(db, run, i, a, s));
        await db.query("UPDATE automation_runs SET status = 'succeeded', result = $2, finished_at = now(), last_error = NULL WHERE id = $1", [
          run.id,
          JSON.stringify(out),
        ]);
        return out;
      });
      summary.succeeded++;
      log("info", "automation run succeeded", { run_id: run.id, rule_id: run.rule_id, results });
    } catch (err) {
      const message = err instanceof ActionError ? err.message : "Action failed unexpectedly";
      if (!(err instanceof ActionError)) log("error", "automation run crashed", { run_id: run.id, error: String(err) });
      const final = run.attempts >= run.max_attempts;
      await pool.query(
        `UPDATE automation_runs SET status = $2, last_error = $3,
                run_at = CASE WHEN $2 = 'pending' THEN now() + make_interval(secs => $4) ELSE run_at END,
                finished_at = CASE WHEN $2 = 'failed' THEN now() ELSE NULL END
          WHERE id = $1`,
        [run.id, final ? "failed" : "pending", message, backoffSeconds(run.attempts)],
      );
      if (final) summary.failed++;
      else summary.retrying++;
    }
  }
  return summary;
}

// ---------- API ----------

const MANAGERS = ["admin", "manager", "marketing"] as const;

export async function listRules(user: User) {
  requireRole(user, ...MANAGERS, "rep");
  const { rows } = await pool.query(
    `SELECT r.*, u.name AS created_by_name,
            count(ar.id) FILTER (WHERE ar.status = 'succeeded')::int AS succeeded,
            count(ar.id) FILTER (WHERE ar.status = 'failed')::int AS failed,
            count(ar.id) FILTER (WHERE ar.status = 'pending')::int AS pending
       FROM automation_rules r LEFT JOIN users u ON u.id = r.created_by LEFT JOIN automation_runs ar ON ar.rule_id = r.id
      GROUP BY r.id, u.name ORDER BY r.id`,
  );
  return { items: rows, max_depth: MAX_DEPTH };
}

export async function createRule(user: User, input: unknown) {
  requireRole(user, ...MANAGERS);
  const r = parse(ruleSchema, input);
  const { rows } = await pool.query(
    `INSERT INTO automation_rules (name, trigger, conditions, actions, delay_minutes, enabled, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [r.name, r.trigger, JSON.stringify(r.conditions), JSON.stringify(r.actions), r.delay_minutes, r.enabled, user.id],
  );
  await audit(user.id, "automation.create", "automation_rule", rows[0].id, { name: r.name, trigger: r.trigger });
  return rows[0];
}

export async function updateRule(user: User, id: number, input: unknown) {
  requireRole(user, ...MANAGERS);
  const patch = parse(ruleSchema.partial(), input);
  const { rows: existing } = await pool.query("SELECT * FROM automation_rules WHERE id = $1", [id]);
  if (!existing[0]) throw notFound("Rule not found");
  const merged = parse(ruleSchema, { ...existing[0], ...patch });
  const { rows } = await pool.query(
    `UPDATE automation_rules SET name = $2, trigger = $3, conditions = $4, actions = $5, delay_minutes = $6, enabled = $7
      WHERE id = $1 RETURNING *`,
    [id, merged.name, merged.trigger, JSON.stringify(merged.conditions), JSON.stringify(merged.actions), merged.delay_minutes, merged.enabled],
  );
  await audit(user.id, "automation.update", "automation_rule", id, { fields: Object.keys(patch) });
  return rows[0];
}

export async function listRuns(user: User, url: URL) {
  requireRole(user, ...MANAGERS, "rep");
  const p = pageParams(url);
  const status = url.searchParams.get("status");
  const ruleId = Number(url.searchParams.get("rule_id")) || null;
  const where = ["($1::text IS NULL OR ar.status = $1)", "($2::int IS NULL OR ar.rule_id = $2)"];
  const params = [status, ruleId];
  const { rows } = await pool.query(
    `SELECT ar.id, ar.rule_id, r.name AS rule_name, ar.event, ar.entity_type, ar.entity_id, ar.depth, ar.status, ar.attempts,
            ar.max_attempts, ar.run_at, ar.last_error, ar.result, ar.created_at, ar.finished_at, count(*) OVER()::int AS total
       FROM automation_runs ar JOIN automation_rules r ON r.id = ar.rule_id
      WHERE ${where.join(" AND ")} ORDER BY ar.id DESC LIMIT ${p.limit} OFFSET ${p.offset}`,
    params,
  );
  return paged(rows.map(({ total: _t, ...r }) => r), rows[0]?.total ?? 0, p);
}

/** Put a failed (or scheduled) run back in the queue to run now. */
export async function retryRun(user: User, id: number) {
  requireRole(user, ...MANAGERS);
  const { rows } = await pool.query(
    `UPDATE automation_runs SET status = 'pending', attempts = 0, run_at = now(), last_error = NULL, finished_at = NULL
      WHERE id = $1 AND status IN ('failed', 'pending') RETURNING id`,
    [id],
  );
  if (!rows[0]) throw badRequest("Only failed or scheduled runs can be run again");
  await audit(user.id, "automation.retry", "automation_run", id);
  const summary = await runDue();
  return { ok: true, summary };
}
