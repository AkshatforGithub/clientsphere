import { Params, visibleSql } from "../access";
import {
  ASSUMPTIONS, avgCycleDays, monthlyForecast, salesVelocity, stageConversion, weightedPipeline, winRate,
  type HistoryRow, type OppRow, type StageRow,
} from "../analytics";
import { pool } from "../db";
import { forbidden } from "../errors";
import type { User } from "../user";

/**
 * Forecast over the deals this user can see. `scope=mine` narrows to deals they are on.
 * Support and marketing don't get revenue numbers.
 */
export async function forecast(user: User, url: URL) {
  if (user.role === "support" || user.role === "marketing") throw forbidden("Forecasts are for sales roles");
  const p = new Params();
  const where = [visibleSql(user, "opportunity", "o", p)];
  if (url.searchParams.get("scope") === "mine")
    where.push(`EXISTS (SELECT 1 FROM opportunity_members m WHERE m.opportunity_id = o.id AND m.user_id = ${p.add(user.id)})`);
  // open deals, plus deals closed in the last 180 days
  where.push("(s.kind = 'open' OR o.closed_at > now() - interval '180 days')");
  const { rows } = await pool.query<OppRow & { owner_id: string; owner_name: string }>(
    `SELECT o.id, o.amount::float AS amount, s.probability, s.kind, o.close_date, o.created_at::text, o.closed_at::text,
            o.owner_id, u.name AS owner_name
       FROM opportunities o JOIN stages s ON s.id = o.stage_id JOIN users u ON u.id = o.owner_id
      WHERE ${where.join(" AND ")}`,
    p.values,
  );
  const ids = rows.map((r) => r.id);
  const { rows: stages } = await pool.query<StageRow>("SELECT id, name, position, kind FROM stages WHERE pipeline_id = 1 ORDER BY position");
  const { rows: history } = await pool.query<HistoryRow>(
    "SELECT opportunity_id, to_stage_id FROM stage_history WHERE opportunity_id = ANY($1)",
    [ids],
  );

  // per-owner breakdown for managers
  const owners = new Map<string, { owner_id: string; owner_name: string; rows: OppRow[] }>();
  for (const r of rows) {
    if (!owners.has(r.owner_id)) owners.set(r.owner_id, { owner_id: r.owner_id, owner_name: r.owner_name, rows: [] });
    owners.get(r.owner_id)!.rows.push(r);
  }

  return {
    pipeline: weightedPipeline(rows),
    win_rate: winRate(rows),
    avg_cycle_days: avgCycleDays(rows),
    velocity: salesVelocity(rows),
    conversion: stageConversion(stages, history),
    months: monthlyForecast(rows),
    by_owner: [...owners.values()]
      .map((o) => ({ owner_id: o.owner_id, owner_name: o.owner_name, ...weightedPipeline(o.rows), won: winRate(o.rows).won }))
      .sort((a, b) => b.weighted - a.weighted),
    deal_count: rows.length,
    assumptions: ASSUMPTIONS,
    generated_at: new Date().toISOString(),
  };
}

/** Lead funnel for marketing and managers: counts by status and source, plus the hottest open leads. */
export async function leadInsights(user: User) {
  if (!["marketing", "manager", "admin"].includes(user.role)) throw forbidden("Lead insights are for marketing and managers");
  const p = new Params();
  const where = visibleSql(user, "lead", "l", p);
  const { rows: byStatus } = await pool.query(`SELECT status, count(*)::int AS n FROM leads l WHERE ${where} GROUP BY status`, p.values);
  const { rows: bySource } = await pool.query(
    `SELECT source, count(*)::int AS n, round(avg(score))::int AS avg_score,
            count(*) FILTER (WHERE status = 'converted')::int AS converted
       FROM leads l WHERE ${where} GROUP BY source ORDER BY n DESC`,
    p.values,
  );
  const { rows: hot } = await pool.query(
    `SELECT l.id, l.first_name, l.last_name, l.company_name, l.title, l.score, l.score_factors, l.status, l.source, u.name AS owner_name
       FROM leads l LEFT JOIN users u ON u.id = l.owner_id
      WHERE ${where} AND l.status IN ('new', 'working', 'qualified') ORDER BY l.score DESC, l.created_at DESC LIMIT 8`,
    p.values,
  );
  return { by_status: byStatus, by_source: bySource, priority: hot };
}
