import { Params, visibleSql, type Entity } from "../access";
import { pool } from "../db";
import type { Db } from "../audit";
import { notFound } from "../errors";
import type { User } from "../user";

const TABLE: Record<Entity, string> = {
  company: "companies",
  contact: "contacts",
  opportunity: "opportunities",
  lead: "leads",
};

/**
 * Load one row the user is allowed to see. Rows they can't see look the same as rows that
 * don't exist (404), so ids can't be probed.
 */
export async function getVisible<T = Record<string, unknown>>(
  user: User,
  entity: Entity,
  id: number,
  db: Db = pool,
  lock = false,
): Promise<T> {
  const p = new Params([id]);
  const where = visibleSql(user, entity, "r", p);
  const { rows } = await db.query(`SELECT r.* FROM ${TABLE[entity]} r WHERE r.id = $1 AND ${where}${lock ? " FOR UPDATE OF r" : ""}`, p.values);
  if (!rows[0]) throw notFound(`${entity[0].toUpperCase()}${entity.slice(1)} not found`);
  return rows[0] as T;
}

export async function membersOf(oppId: number, db: Db = pool): Promise<string[]> {
  const { rows } = await db.query<{ user_id: string }>("SELECT user_id FROM opportunity_members WHERE opportunity_id = $1", [oppId]);
  return rows.map((r) => r.user_id);
}
