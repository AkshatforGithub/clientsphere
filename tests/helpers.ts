import { readFileSync } from "node:fs";
import dotenv from "dotenv";
import type { User } from "@/lib/user";

dotenv.config({ path: [".env.local", ".env"], quiet: true });
export const hasDb = !!process.env.DATABASE_URL;

export async function resetDb() {
  const { pool } = await import("@/lib/db");
  for (const file of ["db/schema.sql", "db/seed.sql"]) await pool.query(readFileSync(file, "utf8"));
  const { rescoreAll } = await import("../scripts/rescore.mjs");
  await rescoreAll(pool);
}

export const users = {
  riya: { id: "riya", name: "Riya Shah", email: "riya@clientsphere.test", role: "rep", team_id: "enterprise" },
  arjun: { id: "arjun", name: "Arjun Kapoor", email: "arjun@clientsphere.test", role: "rep", team_id: "enterprise" },
  jon: { id: "jon", name: "Jon Lee", email: "jon@clientsphere.test", role: "rep", team_id: "midmarket" },
  maya: { id: "maya", name: "Maya Patel", email: "maya@clientsphere.test", role: "manager", team_id: "enterprise" },
  nina: { id: "nina", name: "Nina Brooks", email: "nina@clientsphere.test", role: "marketing", team_id: null },
  sam: { id: "sam", name: "Sam Ortiz", email: "sam@clientsphere.test", role: "support", team_id: null },
  dana: { id: "dana", name: "Dana Okafor", email: "dana@clientsphere.test", role: "admin", team_id: null },
} satisfies Record<string, User>;

export const url = (path: string) => new URL(`http://test${path}`);

/** Expect a promise to reject with an AppError of this status (and code). */
export async function rejects(p: Promise<unknown>, status: number, code?: string) {
  try {
    await p;
  } catch (e) {
    const err = e as { status?: number; code?: string; message: string };
    if (err.status !== status || (code && err.code !== code)) throw new Error(`expected ${status} ${code ?? ""}, got ${err.status} ${err.code}: ${err.message}`);
    return err;
  }
  throw new Error(`expected ${status} ${code ?? ""}, but it succeeded`);
}
