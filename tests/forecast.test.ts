import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { avgCycleDays, monthlyForecast, salesVelocity, stageConversion, weightedPipeline, winRate, type OppRow } from "@/lib/analytics";
import { hasDb, rejects, resetDb, url, users } from "./helpers";

const o = (p: Partial<OppRow>): OppRow => ({
  id: 1, amount: 0, probability: 0, kind: "open", close_date: null, created_at: "2026-01-01T00:00:00Z", closed_at: null, ...p,
});

describe("sales math (pure, hand-checked)", () => {
  const deals = [
    o({ id: 1, amount: 10000, probability: 20, close_date: "2026-12-20" }),
    o({ id: 2, amount: 50000, probability: 80, close_date: "2027-01-10" }),
    o({ id: 3, amount: 30000, probability: 60, close_date: "2026-11-01" }), // past due
    o({ id: 4, amount: 20000, kind: "won", created_at: "2026-10-01T00:00:00Z", closed_at: "2026-10-31T00:00:00Z" }),
    o({ id: 5, amount: 40000, kind: "won", created_at: "2026-11-01T00:00:00Z", closed_at: "2026-12-11T00:00:00Z" }),
    o({ id: 6, amount: 5000, kind: "lost", created_at: "2026-11-01T00:00:00Z", closed_at: "2026-11-05T00:00:00Z" }),
  ];

  it("weighted pipeline", () => {
    // 10000×0.2 + 50000×0.8 + 30000×0.6 = 2000 + 40000 + 18000
    expect(weightedPipeline(deals)).toEqual({ open_count: 3, open_amount: 90000, weighted: 60000 });
  });

  it("win rate, cycle and velocity", () => {
    expect(winRate(deals)).toEqual({ won: 2, lost: 1, rate: 0.6667 });
    expect(avgCycleDays(deals)).toBe(35); // (30 + 40) / 2
    // 3 open × 30000 avg won × 0.6667 / 35 days
    expect(salesVelocity(deals).per_day).toBeCloseTo((3 * 30000 * 0.6667) / 35, 1);
  });

  it("forecast by month with past-due roll-in", () => {
    const m = monthlyForecast(deals, new Date("2026-12-15T00:00:00Z"));
    expect(m.map((b) => b.month)).toEqual(["2026-12", "2027-01", "2027-02"]);
    expect(m[0]).toMatchObject({ best_case: 40000, weighted: 20000, commit: 0, won: 40000, past_due: 1 });
    expect(m[1]).toMatchObject({ best_case: 50000, weighted: 40000, commit: 50000 });
  });

  it("stage conversion", () => {
    const stages = [
      { id: 1, name: "A", position: 1, kind: "open" as const },
      { id: 2, name: "B", position: 2, kind: "open" as const },
      { id: 9, name: "Won", position: 3, kind: "won" as const },
      { id: 10, name: "Lost", position: 4, kind: "lost" as const },
    ];
    const h = [
      { opportunity_id: 1, to_stage_id: 1 },
      { opportunity_id: 2, to_stage_id: 1 }, { opportunity_id: 2, to_stage_id: 2 },
      { opportunity_id: 3, to_stage_id: 1 }, { opportunity_id: 3, to_stage_id: 2 }, { opportunity_id: 3, to_stage_id: 9 },
      { opportunity_id: 4, to_stage_id: 1 }, { opportunity_id: 4, to_stage_id: 10 },
    ];
    expect(stageConversion(stages, h)).toEqual([
      { stage: "A", reached: 4, advanced: 2, to: "B", conversion: 0.5 },
      { stage: "B", reached: 2, advanced: 1, to: "Won", conversion: 0.5 },
    ]);
  });
});

describe.skipIf(!hasDb)("forecast service (db)", async () => {
  const { pool } = await import("@/lib/db");
  const svc = await import("@/lib/services/forecast");

  beforeAll(resetDb, 60000);
  afterAll(() => pool.end());

  it("manager sees the team; numbers follow visibility", async () => {
    const maya = await svc.forecast(users.maya, url("/"));
    const jon = await svc.forecast(users.jon, url("/"));
    const dana = await svc.forecast(users.dana, url("/"));
    expect(maya.pipeline.open_count).toBe(6); // enterprise open deals
    expect(jon.pipeline.open_count).toBe(4); // his 3 + the Kestrel deal he collaborates on
    expect(dana.pipeline.open_count).toBe(9);
    expect(dana.win_rate.won + dana.win_rate.lost).toBe(5);
    expect(maya.by_owner[0].owner_id).toBe("riya");
  });

  it("blocks revenue numbers for support and marketing", async () => {
    await rejects(svc.forecast(users.sam, url("/")), 403);
    const insights = await svc.leadInsights(users.nina);
    expect(insights.priority[0].score).toBeGreaterThanOrEqual(insights.priority.at(-1)!.score);
  });
});
