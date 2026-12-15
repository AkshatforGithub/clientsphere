import { randomUUID } from "node:crypto";
import { streamText, type LanguageModel } from "ai";
import { z } from "zod";
import { activePrompt } from "../ai/prompts";
import { canEdit } from "../access";
import { audit } from "../audit";
import { pool, tx } from "../db";
import { AppError, conflict, currentRequestId, forbidden, log, notFound } from "../errors";
import type { User } from "../user";
import { parse } from "../validate";
import { getOpportunity } from "./opportunities";
import { getVisible, membersOf } from "./records";

/**
 * Deal assistant.
 *
 * - The brief is grounded only in records the user can already see (it loads the deal through
 *   the same access rules as the API) and lists them as sources [S1], [S2]…
 * - Suggested next steps come from fixed rules, not the model, and are saved as proposals.
 *   Nothing is created until a person approves one.
 * - Without a model key (or if the model call fails) the brief is written from a template, so
 *   the page works the same either way. AI_ENABLED=false turns the assistant off entirely.
 */

const RATE_LIMIT_PER_MINUTE = 10;
const DAY = 86_400_000;

export type Source = { tag: string; type: "deal" | "activity" | "company" | "contact"; id: number; label: string; href: string };
type Activity = { id: number; kind: string; subject: string; body: string; due_at: string | null; done_at: string | null; created_at: string };
export type DealContext = {
  opp: {
    id: number; name: string; stage_name: string; stage_kind: string; probability: number; amount: number | null; close_date: string | null;
    company_id: number; company_name: string; primary_contact_id: number | null; primary_contact_name: string | null; owner_name: string;
  };
  activities: Activity[];
  company_contact_count: number;
  sources: Source[];
};
export type Proposal = { subject: string; due_in_days: number; reason: string };

export function assistantEnabled() {
  return process.env.AI_ENABLED !== "false";
}

/** Strip email addresses and phone numbers before text goes to a model provider. */
export function minimize(text: string) {
  return text.replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, "[email]").replace(/\+?\d[\d\s().-]{7,}\d/g, "[phone]");
}

export async function loadContext(user: User, oppId: number): Promise<DealContext> {
  const d = await getOpportunity(user, oppId);
  const opp = d as unknown as DealContext["opp"];
  const activities = (d.activities as Activity[]).slice(0, 12);
  const sources: Source[] = [
    { tag: "S1", type: "deal", id: opp.id, label: opp.name, href: `/deals/${opp.id}` },
    { tag: "S2", type: "company", id: opp.company_id, label: opp.company_name, href: `/companies/${opp.company_id}` },
  ];
  if (opp.primary_contact_id)
    sources.push({ tag: `S${sources.length + 1}`, type: "contact", id: opp.primary_contact_id, label: opp.primary_contact_name ?? "Contact", href: `/contacts/${opp.primary_contact_id}` });
  for (const a of activities)
    sources.push({ tag: `S${sources.length + 1}`, type: "activity", id: a.id, label: `${a.kind}: ${a.subject}`, href: `/deals/${opp.id}#activity-${a.id}` });
  return { opp, activities, company_contact_count: (d.company_contacts as unknown[]).length, sources };
}

const tagOf = (ctx: DealContext, type: Source["type"], id: number) => ctx.sources.find((s) => s.type === type && s.id === id)?.tag ?? "S1";
const ms = (v: string | Date) => new Date(v).getTime();
const daysAgo = (when: string | Date, now: Date) => Math.floor((now.getTime() - ms(when)) / DAY);
const TOUCHES = new Set(["call", "email", "meeting"]);

/** Rule-based next steps, at most three. Deterministic, so they can be tested and explained. */
export function suggestNextSteps(ctx: DealContext, now = new Date()): Proposal[] {
  const { opp, activities } = ctx;
  if (opp.stage_kind !== "open") return [];
  const out: Proposal[] = [];
  const who = opp.primary_contact_name ?? opp.company_name;
  const touches = activities.filter((a) => TOUCHES.has(a.kind) && a.done_at).sort((a, b) => ms(b.done_at!) - ms(a.done_at!));
  const last = touches[0];
  if (!last) out.push({ subject: `First outreach to ${who}`, due_in_days: 1, reason: `No calls, emails or meetings logged yet [S1]` });
  else if (daysAgo(last.done_at!, now) > 7)
    out.push({ subject: `Check in with ${who}`, due_in_days: 1, reason: `Last touch was ${daysAgo(last.done_at!, now)} days ago [${tagOf(ctx, "activity", last.id)}]` });

  if (opp.close_date) {
    const days = Math.ceil((Date.parse(`${opp.close_date}T23:59:59Z`) - now.getTime()) / DAY);
    if (days < 0) out.push({ subject: `Update the close date for ${opp.name}`, due_in_days: 0, reason: `Close date ${opp.close_date} has passed [S1]` });
    else if (days <= 14 && opp.probability < 80)
      out.push({ subject: `Confirm the decision timeline with ${who}`, due_in_days: 1, reason: `Closes in ${days} days but is still at ${opp.stage_name} [S1]` });
  }

  if (opp.stage_name === "Proposal") {
    const recentMeeting = activities.some((a) => a.kind === "meeting" && daysAgo(a.due_at ?? a.done_at ?? a.created_at, now) <= 14);
    if (!recentMeeting) out.push({ subject: `Book a proposal review with ${who}`, due_in_days: 2, reason: "No meeting in the last 14 days while at Proposal [S1]" });
  }

  if (ctx.company_contact_count <= 1)
    out.push({ subject: `Find a second contact at ${opp.company_name}`, due_in_days: 5, reason: `Only one contact on record at the company [S2]` });

  // don't suggest what is already an open task
  const open = new Set(activities.filter((a) => a.kind === "task" && !a.done_at).map((a) => a.subject.toLowerCase()));
  return out.filter((p) => !open.has(p.subject.toLowerCase())).slice(0, 3);
}

const money = (n: number | null) => (n == null ? "hidden" : `$${n.toLocaleString("en-US")}`);

/** The brief written without a model, from the same records. */
export function templateBrief(ctx: DealContext, proposals: Proposal[], now = new Date()): string {
  const { opp, activities } = ctx;
  const lines = [
    `${opp.name} for ${opp.company_name} is at ${opp.stage_name} (${opp.probability}%), worth ${money(opp.amount)}` +
      `${opp.close_date ? `, expected to close ${opp.close_date}` : ""} [S1].`,
  ];
  const recent = activities.filter((a) => a.done_at || a.kind === "note").slice(0, 2);
  for (const a of recent) lines.push(`${a.kind[0].toUpperCase()}${a.kind.slice(1)} ${daysAgo(a.done_at ?? a.created_at, now)} days ago: ${a.subject} [${tagOf(ctx, "activity", a.id)}].`);
  const overdue = activities.filter((a) => a.kind === "task" && !a.done_at && a.due_at && ms(a.due_at) < now.getTime());
  if (overdue.length) lines.push(`${overdue.length} task(s) overdue, e.g. "${overdue[0].subject}" [${tagOf(ctx, "activity", overdue[0].id)}].`);
  if (proposals.length) lines.push(`Main risk: ${proposals[0].reason.replace(/ \[S\d+\]$/, "").toLowerCase()}.`);
  else lines.push("No obvious risks in the records.");
  return lines.join("\n");
}

function recordsBlock(ctx: DealContext) {
  const { opp } = ctx;
  const parts = [
    `[S1] Deal "${opp.name}": stage ${opp.stage_name} (${opp.probability}%), amount ${money(opp.amount)}, close date ${opp.close_date ?? "not set"}, owner ${opp.owner_name}.`,
    `[S2] Company: ${opp.company_name}. Contacts on record: ${ctx.company_contact_count}.`,
  ];
  if (opp.primary_contact_id) parts.push(`[${tagOf(ctx, "contact", opp.primary_contact_id)}] Main contact: ${opp.primary_contact_name}.`);
  for (const a of ctx.activities) {
    const when = a.done_at ?? a.due_at ?? a.created_at;
    parts.push(`[${tagOf(ctx, "activity", a.id)}] ${a.kind}${a.kind === "task" ? (a.done_at ? " (done)" : " (open)") : ""} ${new Date(when).toISOString().slice(0, 10)}: ${a.subject}. ${a.body}`);
  }
  return minimize(parts.join("\n"));
}

async function checkRateLimit(user: User) {
  const { rows } = await pool.query(
    "SELECT count(*)::int AS n FROM ai_requests WHERE user_id = $1 AND created_at > now() - interval '1 minute'",
    [user.id],
  );
  if (rows[0].n >= RATE_LIMIT_PER_MINUTE) throw new AppError(429, "RATE_LIMITED", "Too many assistant requests. Wait a minute and try again.");
}

async function* words(text: string, signal: AbortSignal) {
  for (const w of text.split(/(?<=\s)/)) {
    if (signal.aborted) return;
    yield w;
    await new Promise((r) => setTimeout(r, 12));
  }
}

export type BriefRun = {
  meta: { request_id: string; mode: "ai" | "template"; prompt_version: string; sources: Source[] };
  proposals: (Proposal & { id: number })[];
  text: () => AsyncGenerator<string>;
  finish: () => Promise<{ status: "ok" | "fallback" | "error"; latency_ms: number }>;
};

/**
 * Does every check up front (access, rate limit), saves the request and its proposals,
 * then hands back a text generator for the route to stream.
 */
export async function startBrief(user: User, oppId: number, signal: AbortSignal, opts: { model?: LanguageModel } = {}): Promise<BriefRun> {
  if (!assistantEnabled()) throw new AppError(503, "AI_DISABLED", "The assistant is turned off");
  await checkRateLimit(user);
  const ctx = await loadContext(user, oppId);
  const proposals = suggestNextSteps(ctx);
  const useModel = !!opts.model || !!process.env.AI_GATEWAY_API_KEY;
  const prompt = activePrompt();
  const requestId = currentRequestId() ?? randomUUID();
  const started = Date.now();

  const saved = await tx(async (db) => {
    await db.query(
      `INSERT INTO ai_requests (request_id, user_id, opportunity_id, prompt_version, mode, status, sources)
       VALUES ($1, $2, $3, $4, $5, 'ok', $6)`,
      [requestId, user.id, oppId, prompt.version, useModel ? "ai" : "template", JSON.stringify(ctx.sources.map((s) => ({ type: s.type, id: s.id })))],
    );
    const out: (Proposal & { id: number })[] = [];
    for (const p of proposals) {
      const { rows } = await db.query(
        `INSERT INTO ai_proposals (request_id, opportunity_id, kind, payload, reason) VALUES ($1, $2, 'task', $3, $4) RETURNING id`,
        [requestId, oppId, JSON.stringify({ subject: p.subject, due_in_days: p.due_in_days }), p.reason],
      );
      out.push({ ...p, id: rows[0].id });
    }
    return out;
  });

  let status: "ok" | "fallback" | "error" = "ok";
  const controller = new AbortController();
  signal.addEventListener("abort", () => controller.abort());

  async function* text(): AsyncGenerator<string> {
    if (!useModel) {
      yield* words(templateBrief(ctx, proposals), controller.signal);
      return;
    }
    let sent = 0;
    let failed: unknown = null;
    try {
      const result = streamText({
        model: opts.model ?? process.env.AI_MODEL ?? "openai/gpt-5-mini",
        instructions: prompt.instructions,
        prompt: `<records>\n${recordsBlock(ctx)}\n</records>\n\nWrite the brief.`,
        maxOutputTokens: 350,
        maxRetries: 2,
        abortSignal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
        onError: ({ error }) => {
          failed = error;
        },
      });
      for await (const part of result.textStream) {
        sent += part.length;
        yield part;
      }
    } catch (e) {
      failed = e;
    }
    if (failed && !controller.signal.aborted) {
      log("warn", "assistant model failed", { request_id: requestId, error: failed instanceof Error ? failed.message : String(failed) });
      if (sent === 0) {
        status = "fallback";
        yield* words(templateBrief(ctx, proposals), controller.signal);
      } else {
        status = "error";
        yield "\n\n(The assistant stopped early. The suggestions below come from rules, not the model.)";
      }
    }
  }

  return {
    meta: { request_id: requestId, mode: useModel ? "ai" : "template", prompt_version: prompt.version, sources: ctx.sources },
    proposals: saved,
    text,
    async finish() {
      const latency = Date.now() - started;
      if (controller.signal.aborted && status === "ok") status = "error";
      await pool.query("UPDATE ai_requests SET status = $2, latency_ms = $3 WHERE request_id = $1", [requestId, status, latency]);
      // metadata only; no prompt or answer text in logs
      log("info", "assistant brief", { request_id: requestId, mode: useModel ? "ai" : "template", status, latency_ms: latency, prompt_version: prompt.version });
      return { status, latency_ms: latency };
    },
  };
}

/**
 * Approve or reject a suggested task. Approving twice returns the same task: the proposal row
 * is locked and its status checked, and the task's external id is unique per proposal.
 */
export async function decideProposal(user: User, id: number, input: unknown) {
  const { decision } = parse(z.object({ decision: z.enum(["approve", "reject"]) }), input);
  return tx(async (db) => {
    const { rows } = await db.query("SELECT * FROM ai_proposals WHERE id = $1 FOR UPDATE", [id]);
    const p = rows[0];
    if (!p) throw notFound("Suggestion not found");
    const opp = await getVisible<{ owner_id: string; team_id: string; company_id: number; primary_contact_id: number | null }>(
      user, "opportunity", p.opportunity_id, db,
    );
    if (!canEdit(user, "opportunity", opp, await membersOf(p.opportunity_id, db))) throw forbidden("Only people on this deal can act on suggestions");
    if (p.status !== "proposed") {
      if ((p.status === "approved") === (decision === "approve")) return { id, status: p.status, activity_id: p.activity_id, duplicate: true };
      throw conflict("ALREADY_DECIDED", `This suggestion was already ${p.status}`);
    }
    let activityId: number | null = null;
    if (decision === "approve") {
      const { rows: a } = await db.query(
        `INSERT INTO activities (kind, subject, due_at, owner_id, opportunity_id, company_id, contact_id, source, external_id, created_by)
         VALUES ('task', $1, now() + make_interval(days => $2), $3, $4, $5, $6, 'assistant', $7, $3) RETURNING id`,
        [p.payload.subject, p.payload.due_in_days, user.id, p.opportunity_id, opp.company_id, opp.primary_contact_id, `proposal:${id}`],
      );
      activityId = a[0].id;
    }
    await db.query("UPDATE ai_proposals SET status = $2, decided_by = $3, decided_at = now(), activity_id = $4 WHERE id = $1", [
      id, decision === "approve" ? "approved" : "rejected", user.id, activityId,
    ]);
    // who approved what the assistant proposed
    await audit(user.id, `assistant.${decision}`, "ai_proposal", id, { proposed: p.payload, reason: p.reason, request_id: p.request_id, activity_id: activityId }, db);
    return { id, status: decision === "approve" ? "approved" : "rejected", activity_id: activityId, duplicate: false };
  });
}

export async function saveFeedback(user: User, input: unknown) {
  const f = parse(
    z.object({ request_id: z.string().min(1).max(100), rating: z.enum(["up", "down"]), correction: z.string().trim().max(1000).optional() }),
    input,
  );
  const res = await pool.query("UPDATE ai_requests SET feedback = $3, correction = $4 WHERE request_id = $1 AND user_id = $2", [
    f.request_id, user.id, f.rating, f.correction ?? null,
  ]);
  if (!res.rowCount) throw notFound("Request not found");
  return { ok: true };
}

/** Recent assistant usage for the admin page: counts, fallbacks, latency, feedback. */
export async function assistantStats(user: User) {
  if (!["admin", "manager"].includes(user.role)) throw forbidden();
  const { rows } = await pool.query(
    `SELECT count(*)::int AS requests,
            count(*) FILTER (WHERE status = 'fallback')::int AS fallbacks,
            count(*) FILTER (WHERE status = 'error')::int AS errors,
            coalesce(round(avg(latency_ms))::int, 0) AS avg_latency_ms,
            count(*) FILTER (WHERE feedback = 'up')::int AS thumbs_up,
            count(*) FILTER (WHERE feedback = 'down')::int AS thumbs_down
       FROM ai_requests WHERE created_at > now() - interval '7 days'`,
  );
  const { rows: proposals } = await pool.query(
    `SELECT status, count(*)::int AS n FROM ai_proposals GROUP BY status`,
  );
  return { ...rows[0], proposals, enabled: assistantEnabled(), mode: process.env.AI_GATEWAY_API_KEY ? "ai" : "template", prompt_version: activePrompt().version };
}
