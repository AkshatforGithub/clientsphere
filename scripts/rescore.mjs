import { scoreLead } from "../lib/scoring.ts";

/** Fill in score and score_factors for every seeded lead, using the saved weights. */
export async function rescoreAll(db) {
  const { rows: [setting] } = await db.query("SELECT value FROM settings WHERE key = 'lead_scoring'");
  const { rows } = await db.query("SELECT id, title, email, phone, company_name, consent_email, source FROM leads");
  for (const lead of rows) {
    const { score, factors } = scoreLead(lead, setting.value);
    await db.query("UPDATE leads SET score = $2, score_factors = $3 WHERE id = $1", [lead.id, score, JSON.stringify(factors)]);
  }
  return rows.length;
}
