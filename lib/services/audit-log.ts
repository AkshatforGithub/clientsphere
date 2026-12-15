import { pool } from "../db";
import { forbidden } from "../errors";
import type { User } from "../user";
import { pageParams, paged } from "../validate";

/** Admins see every entry; managers see what people on their team did. */
export async function listAudit(user: User, url: URL) {
  if (user.role !== "admin" && user.role !== "manager") throw forbidden("The audit log is for admins and managers");
  const p = pageParams(url, 50);
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (user.role === "manager") where.push(`u.team_id = ${add(user.team_id)}`);
  const entity = url.searchParams.get("entity");
  if (entity) where.push(`a.entity = ${add(entity)}`);
  const action = url.searchParams.get("action");
  if (action) where.push(`a.action LIKE ${add(`${action}%`)}`);
  const actor = url.searchParams.get("actor");
  if (actor) where.push(`a.actor_id = ${add(actor)}`);
  const { rows } = await pool.query(
    `SELECT a.id, a.actor_id, u.name AS actor_name, a.action, a.entity, a.entity_id, a.detail, a.created_at, count(*) OVER()::int AS total
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY a.id DESC LIMIT ${p.limit} OFFSET ${p.offset}`,
    params,
  );
  return paged(rows.map(({ total: _t, ...r }) => r), rows[0]?.total ?? 0, p);
}
