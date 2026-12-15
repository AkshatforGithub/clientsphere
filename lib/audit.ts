import type { PoolClient } from "pg";
import { pool } from "./db";
import { currentRequestId } from "./errors";

export type Db = Pick<PoolClient, "query">;

export async function audit(
  actorId: string | null,
  action: string,
  entity: string,
  entityId: string | number,
  detail: Record<string, unknown> = {},
  db: Db = pool,
) {
  const requestId = currentRequestId();
  await db.query("INSERT INTO audit_log (actor_id, action, entity, entity_id, detail) VALUES ($1, $2, $3, $4, $5)", [
    actorId,
    action,
    entity,
    String(entityId),
    JSON.stringify(requestId ? { ...detail, request_id: requestId } : detail),
  ]);
}
