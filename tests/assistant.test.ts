import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { minimize, suggestNextSteps, templateBrief, type DealContext } from "@/lib/services/assistant";
import { hasDb, rejects, resetDb, users } from "./helpers";

const NOW = new Date("2026-12-15T12:00:00Z");
const ctx = (over: Partial<DealContext["opp"]> = {}, acts: DealContext["activities"] = [], contacts = 1): DealContext => ({
  opp: {
    id: 1, name: "Pilot", stage_name: "Qualify", stage_kind: "open", probability: 20, amount: 1000, close_date: "2027-03-01",
    company_id: 2, company_name: "Acme", primary_contact_id: 3, primary_contact_name: "Ana Diaz", owner_name: "Riya", ...over,
  },
  activities: acts,
  company_contact_count: contacts,
  sources: [{ tag: "S1", type: "deal", id: 1, label: "Pilot", href: "/deals/1" }, { tag: "S4", type: "activity", id: 9, label: "call", href: "" }],
});

describe("assistant rules (pure, deterministic)", () => {
  it("suggests outreach, timeline and multi-threading with reasons", () => {
    const p = suggestNextSteps(ctx({ close_date: "2026-12-20" }), NOW);
    expect(p.map((x) => x.subject)).toEqual(["First outreach to Ana Diaz", "Confirm the decision timeline with Ana Diaz", "Find a second contact at Acme"]);
    expect(p[1].reason).toMatch(/Closes in 6 days/);
  });

  it("flags a stale deal by citing the last touch", () => {
    const acts = [{ id: 9, kind: "call", subject: "Intro", body: "", due_at: null, done_at: "2026-12-01T00:00:00Z", created_at: "2026-12-01T00:00:00Z" }];
    const p = suggestNextSteps(ctx({}, acts, 3), NOW);
    expect(p).toEqual([{ subject: "Check in with Ana Diaz", due_in_days: 1, reason: "Last touch was 14 days ago [S4]" }]);
  });

  it("does not re-suggest an open task, and is quiet on closed deals", () => {
    const acts = [{ id: 9, kind: "task", subject: "First outreach to Ana Diaz", body: "", due_at: "2026-12-16T00:00:00Z", done_at: null, created_at: "2026-12-14T00:00:00Z" }];
    expect(suggestNextSteps(ctx({}, acts, 3), NOW)).toEqual([]);
    expect(suggestNextSteps(ctx({ stage_kind: "won" }), NOW)).toEqual([]);
  });

  it("template brief states facts with source tags; hidden amounts stay hidden", () => {
    const text = templateBrief(ctx({ amount: null }), [], NOW);
    expect(text).toContain("worth hidden");
    expect(text).toContain("[S1]");
  });

  it("strips emails and phone numbers before text goes to a model", () => {
    expect(minimize("mail ana@acme.example or call +1 (555) 010-0101")).toBe("mail [email] or call [phone]");
  });
});

describe.skipIf(!hasDb)("assistant service (db)", async () => {
  const { pool } = await import("@/lib/db");
  const a = await import("@/lib/services/assistant");

  beforeAll(resetDb, 60000);
  afterAll(() => pool.end());
  afterEach(() => {
    delete process.env.AI_ENABLED;
  });

  const collect = async (gen: AsyncGenerator<string>) => {
    let s = "";
    for await (const d of gen) s += d;
    return s;
  };

  const textModel = (text: string) =>
    new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start", id: "t" },
            ...text.split(" ").map((w) => ({ type: "text-delta" as const, id: "t", delta: `${w} ` })),
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } } },
          ],
        }),
      }),
    });

  it("streams a template brief with sources and saves proposals (no model key)", async () => {
    const run = await a.startBrief(users.riya, 3, new AbortController().signal);
    expect(run.meta.mode).toBe("template");
    expect(run.meta.sources[0]).toMatchObject({ tag: "S1", type: "deal", id: 3 });
    expect(run.proposals.map((p) => p.subject)).toEqual(["First outreach to Priya Nair", "Find a second contact at Harbor & Co"]);
    const text = await collect(run.text());
    expect(text).toMatch(/^Starter plan for Harbor & Co is at Qualify/);
    expect((await run.finish()).status).toBe("ok");
  });

  it("uses the model when configured, grounded in records only", async () => {
    const model = textModel("Deal is in Proposal [S1].");
    const run = await a.startBrief(users.riya, 5, new AbortController().signal, { model });
    expect(run.meta.mode).toBe("ai");
    expect((await collect(run.text())).trim()).toBe("Deal is in Proposal [S1].");
    const seen = JSON.stringify(model.doStreamCalls[0].prompt);
    expect(seen).toContain("<records>");
    expect(seen).not.toContain("elena.ruiz@kestrelbank.example");
  });

  it("falls back to the template when the model fails", async () => {
    const broken = new MockLanguageModelV4({ doStream: async () => { throw new Error("provider down"); } });
    const run = await a.startBrief(users.riya, 3, new AbortController().signal, { model: broken });
    const text = await collect(run.text());
    expect(text).toMatch(/^Starter plan/);
    expect((await run.finish()).status).toBe("fallback");
  });

  it("respects access: hidden deals 404, support can't approve", async () => {
    await rejects(a.startBrief(users.jon, 3, new AbortController().signal), 404);
    const { rows } = await pool.query("SELECT id FROM ai_proposals ORDER BY id LIMIT 1");
    await rejects(a.decideProposal(users.sam, rows[0].id, { decision: "approve" }), 403);
  });

  it("approving twice creates one task and records who approved", async () => {
    const { rows } = await pool.query("SELECT id FROM ai_proposals WHERE status = 'proposed' ORDER BY id LIMIT 2");
    const first = await a.decideProposal(users.riya, rows[0].id, { decision: "approve" });
    const again = await a.decideProposal(users.riya, rows[0].id, { decision: "approve" });
    expect(again).toMatchObject({ duplicate: true, activity_id: first.activity_id });
    const { rows: tasks } = await pool.query("SELECT count(*)::int AS n FROM activities WHERE external_id = $1", [`proposal:${rows[0].id}`]);
    expect(tasks[0].n).toBe(1);
    const { rows: log } = await pool.query("SELECT actor_id, detail FROM audit_log WHERE action = 'assistant.approve' AND entity_id = $1", [String(rows[0].id)]);
    expect(log[0].actor_id).toBe("riya");
    expect(log[0].detail.proposed.subject).toBeTruthy();
    await a.decideProposal(users.riya, rows[1].id, { decision: "reject" });
    await rejects(a.decideProposal(users.riya, rows[1].id, { decision: "approve" }), 409, "ALREADY_DECIDED");
  });

  it("feedback is stored for the requester only", async () => {
    const { rows } = await pool.query("SELECT request_id FROM ai_requests WHERE user_id = 'riya' LIMIT 1");
    await a.saveFeedback(users.riya, { request_id: rows[0].request_id, rating: "down", correction: "Wrong close date" });
    await rejects(a.saveFeedback(users.arjun, { request_id: rows[0].request_id, rating: "up" }), 404);
  });

  it("can be switched off, and is rate limited", async () => {
    process.env.AI_ENABLED = "false";
    await rejects(a.startBrief(users.riya, 3, new AbortController().signal), 503, "AI_DISABLED");
    delete process.env.AI_ENABLED;
    await pool.query(
      `INSERT INTO ai_requests (request_id, user_id, prompt_version, mode, status) SELECT 'rl-' || g, 'maya', 'deal-brief@1', 'template', 'ok' FROM generate_series(1, 10) g`,
    );
    await rejects(a.startBrief(users.maya, 5, new AbortController().signal), 429, "RATE_LIMITED");
  });
});
