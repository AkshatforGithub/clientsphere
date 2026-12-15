import { pool } from "@/lib/db";
import { handle } from "@/lib/errors";

export const GET = handle(async () => {
  const started = Date.now();
  await pool.query("SELECT 1");
  return { ok: true, db: "up", db_ms: Date.now() - started, ai: process.env.AI_ENABLED === "false" ? "disabled" : process.env.AI_GATEWAY_API_KEY ? "model" : "template" };
});
