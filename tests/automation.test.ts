import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { matches, render } from "@/lib/services/automation";
import { hasDb, rejects, resetDb, url, users } from "./helpers";

describe("rule matching (pure)", () => {
  it("evaluates conditions", () => {
    const s = { source: "web", score: 72, title: "Head of Ops" };
    expect(matches([{ field: "source", op: "eq", value: "web" }, { field: "score", op: "gte", value: 60 }], s)).toBe(true);
    expect(matches([{ field: "score", op: "lt", value: 50 }], s)).toBe(false);
    expect(matches([{ field: "source", op: "in", value: ["event", "web"] }], s)).toBe(true);
    expect(matches([{ field: "title", op: "contains", value: "head" }], s)).toBe(true);
    expect(matches([], s)).toBe(true);
  });
  it("fills templates", () => {
    expect(render("Hi {{first_name}} {{ missing }}!", { first_name: "Ana" })).toBe("Hi Ana !");
  });
});

describe.skipIf(!hasDb)("automation engine (db)", async () => {
  const { pool } = await import("@/lib/db");
  const auto = await import("@/lib/services/automation");
  const leads = await import("@/lib/services/leads");
  const opps = await import("@/lib/services/opportunities");

  beforeAll(resetDb, 60000);
  afterAll(() => pool.end());

  const runsFor = async (entityType: string, id: number) =>
    (await pool.query("SELECT r.*, ru.name FROM automation_runs r JOIN automation_rules ru ON ru.id = r.rule_id WHERE entity_type = $1 AND entity_id = $2 ORDER BY r.id", [entityType, id])).rows;

  it("welcome email and hot-lead routing fire on lead.created", async () => {
    const lead = await leads.createLead(users.nina, {
      first_name: "Ines", email: "ines@solaris.example", company_name: "Solaris", title: "VP Sales", source: "web", consent_email: true,
    });
    const runs = await runsFor("lead", lead.id as number);
    expect(runs.map((r) => [r.name, r.status])).toEqual([
      ["Welcome new web leads", "succeeded"],
      ["Route hot leads to Enterprise", "succeeded"],
    ]);
    const { rows } = await pool.query("SELECT owner_id FROM leads WHERE id = $1", [lead.id]);
    expect(["riya", "arjun"]).toContain(rows[0].owner_id);
    const { rows: mail } = await pool.query("SELECT to_address FROM outbox WHERE to_address = 'ines@solaris.example'");
    expect(mail).toHaveLength(1);
    const { rows: tasks } = await pool.query("SELECT subject FROM activities WHERE lead_id = $1 AND kind = 'task'", [lead.id]);
    expect(tasks[0].subject).toBe("Call hot lead Ines ");
  });

  it("the same event twice queues one run", async () => {
    const snap = (await auto.leadSnapshot(pool, 2))!;
    const first = await auto.emit(pool, "lead.created", "lead", 2, { ...snap, source: "web" }, { key: "dup-test" });
    const second = await auto.emit(pool, "lead.created", "lead", 2, { ...snap, source: "web" }, { key: "dup-test" });
    expect(first).toBe(1);
    expect(second).toBe(0);
  });

  it("stops an infinite rule loop at the depth limit", async () => {
    // two rules that keep flipping each other's status
    await auto.createRule(users.dana, {
      name: "ping", trigger: "lead.status_changed", conditions: [{ field: "status", op: "eq", value: "working" }],
      actions: [{ type: "set_field", field: "status", value: "new" }],
    });
    await auto.createRule(users.dana, {
      name: "pong", trigger: "lead.status_changed", conditions: [{ field: "status", op: "eq", value: "new" }],
      actions: [{ type: "set_field", field: "status", value: "working" }],
    });
    await leads.updateLead(users.dana, 9, { status: "working" });
    for (let i = 0; i < 6; i++) await auto.runDue();
    const runs = await runsFor("lead", 9);
    expect(runs.filter((r) => r.status === "skipped")).toHaveLength(1);
    expect(runs.find((r) => r.status === "skipped")!.last_error).toMatch(/Loop guard/);
    expect(Math.max(...runs.map((r) => r.depth))).toBe(auto.MAX_DEPTH + 1);
    expect(runs.filter((r) => r.status === "pending")).toHaveLength(0);
    await pool.query("UPDATE automation_rules SET enabled = false WHERE name IN ('ping', 'pong')");
  });

  it("delays follow-ups until their time", async () => {
    const o = await opps.getOpportunity(users.arjun, 4);
    await opps.moveStage(users.arjun, 4, { stage_id: 3, version: o.version });
    const [run] = (await runsFor("opportunity", 4)).filter((r) => r.name === "Proposal follow-up in 2 days");
    expect(run.status).toBe("pending");
    expect(new Date(run.run_at).getTime() - Date.now()).toBeGreaterThan(47 * 3600_000);
    await auto.retryRun(users.maya, run.id); // "run now"
    const [after] = (await runsFor("opportunity", 4)).filter((r) => r.name === "Proposal follow-up in 2 days");
    expect(after.status).toBe("succeeded");
  });

  it("retries a failing action with backoff, then fails, then can be retried by hand", async () => {
    await pool.query("UPDATE settings SET value = 'true' WHERE key = 'email_outage'");
    const lead = await leads.createLead(users.nina, { first_name: "Otto", email: "otto@kelp.example", source: "web", consent_email: true });
    let [run] = (await runsFor("lead", lead.id as number)).filter((r) => r.name === "Welcome new web leads");
    expect(run).toMatchObject({ status: "pending", attempts: 1 });
    expect(run.last_error).toMatch(/outage/);
    for (let i = 0; i < 2; i++) {
      await pool.query("UPDATE automation_runs SET run_at = now() WHERE id = $1", [run.id]);
      await auto.runDue();
    }
    [run] = (await runsFor("lead", lead.id as number)).filter((r) => r.name === "Welcome new web leads");
    expect(run).toMatchObject({ status: "failed", attempts: 3 });
    await pool.query("UPDATE settings SET value = 'false' WHERE key = 'email_outage'");
    await auto.retryRun(users.dana, run.id);
    [run] = (await runsFor("lead", lead.id as number)).filter((r) => r.name === "Welcome new web leads");
    expect(run.status).toBe("succeeded");
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM outbox WHERE to_address = 'otto@kelp.example'");
    expect(rows[0].n).toBe(1);
  });

  it("emails only leads that opted in", async () => {
    const lead = await leads.createLead(users.nina, { first_name: "Pia", email: "pia@noconsent.example", source: "web" });
    const [run] = (await runsFor("lead", lead.id as number)).filter((r) => r.name === "Welcome new web leads");
    expect(run.result).toEqual(["skipped: no email consent"]);
  });

  it("validates rules and limits who manages them", async () => {
    await rejects(auto.createRule(users.dana, { name: "x", trigger: "nope", actions: [] }), 400);
    await rejects(auto.createRule(users.riya, { name: "x", trigger: "lead.created", actions: [{ type: "create_task", subject: "s" }] }), 403);
    const list = await auto.listRuns(users.maya, url("/?status=failed"));
    expect(list.items).toHaveLength(0);
  });
});
