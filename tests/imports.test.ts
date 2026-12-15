import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/csv";
import { analyze, mapHeaders, normalizeRow } from "@/lib/services/imports";
import { DEFAULT_WEIGHTS, scoreLead } from "@/lib/scoring";
import { hasDb, rejects, resetDb, users } from "./helpers";

describe("csv, normalization and scoring (pure)", () => {
  it("parses quotes, escaped quotes and embedded newlines", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi""\nthere"\n')).toEqual([["a", "b"], ["x, y", 'say "hi"\nthere']]);
    expect(() => parseCsv('a\n"open')).toThrow(/Unclosed/);
  });

  it("maps common header names", () => {
    expect(mapHeaders(["First Name", "E-mail", "Mobile", "Organisation", "Job Title", "Opt In", "Shoe size"])).toEqual([
      "first_name", "email", "phone", "company_name", "title", "consent", null,
    ]);
  });

  it("normalizes and validates a row", () => {
    const { lead, errors } = normalizeRow({ first_name: "  julia ", email: "JULIA@Kite.Example ", phone: "(555) 030-0301", consent: "Yes" });
    expect(errors).toEqual([]);
    expect(lead).toMatchObject({ first_name: "Julia", email_key: "julia@kite.example", phone_key: "+15550300301", consent_email: true, source: "import" });
    expect(normalizeRow({ email: "bad" }).errors).toEqual(["First name is missing", '"bad" is not a valid email']);
  });

  it("explains every point of a lead score", () => {
    const s = scoreLead({ title: "Head of Ops", email: "a@gmail.com", source: "web" });
    expect(s.score).toBe(40);
    expect(s.factors.map((f) => f.factor)).toEqual(["senior_title", "source"]);
  });

  it("finds exact and possible duplicates", () => {
    const rows = analyze(
      parseCsv("first_name,last_name,email,company\nA,One,a@x.example,Acme\nA,One,A@x.example,Acme\nB,Two,b@y.example,Acme Inc.\nC,Three,c@z.example,"),
      [{ type: "contact", id: 7, name: "B Two", email_key: null, phone_key: null, name_key: "b two", company_key: "acme" }],
      DEFAULT_WEIGHTS,
    );
    expect(rows.map((r) => r.action)).toEqual(["create", "skip", "create", "create"]);
    expect(rows[1].duplicate).toEqual({ type: "in_file", row: 2, match: "email" });
    expect(rows[2].duplicate).toMatchObject({ type: "possible", of: "contact", id: 7 });
  });

  it("rejects files without the needed columns", () => {
    expect(() => analyze(parseCsv("name,company\nA,B"), [], DEFAULT_WEIGHTS)).toThrow(/header row/);
  });

  it("benchmark: analyzes 2000 rows against 5000 records quickly", () => {
    const header = "first_name,last_name,email,phone,company,title,source,consent";
    const lines = Array.from({ length: 2000 }, (_, i) => `P${i},L${i},p${i % 1900}@co${i % 50}.example,555${String(i).padStart(7, "0")},Co ${i % 50},Director,web,yes`);
    const existing = Array.from({ length: 5000 }, (_, i) => ({
      type: "lead" as const, id: i, name: `E ${i}`, email_key: `e${i}@old.example`, phone_key: null, name_key: `e ${i}`, company_key: "old",
    }));
    const started = performance.now();
    const rows = analyze(parseCsv([header, ...lines].join("\n")), existing, DEFAULT_WEIGHTS);
    const ms = performance.now() - started;
    expect(rows).toHaveLength(2000);
    expect(rows.filter((r) => r.duplicate?.type === "in_file")).toHaveLength(100);
    expect(ms).toBeLessThan(1000);
  });
});

describe.skipIf(!hasDb)("import pipeline (db)", async () => {
  const { pool } = await import("@/lib/db");
  const imports = await import("@/lib/services/imports");
  const leads = await import("@/lib/services/leads");
  const csv = readFileSync("public/sample-leads.csv", "utf8");

  beforeAll(resetDb, 60000);
  afterAll(() => pool.end());

  it("previews with a validation report and duplicate candidates", async () => {
    const job = await imports.previewImport(users.nina, { filename: "sample-leads.csv", csv });
    expect(job.reused).toBe(false);
    expect({ total: job.total, invalid: job.invalid, duplicates: job.duplicates }).toEqual({ total: 10, invalid: 2, duplicates: 3 });
    const byRow = Object.fromEntries(job.rows.map((r: { row_num: number }) => [r.row_num, r]));
    expect(byRow[5].duplicate).toMatchObject({ type: "contact", match: "email" }); // Tom Becker
    expect(byRow[6].duplicate).toMatchObject({ type: "lead" }); // Rohan
    expect(byRow[7].duplicate).toMatchObject({ type: "in_file", row: 2 });
    expect(byRow[10].duplicate).toMatchObject({ type: "possible", of: "contact" }); // Grace Owusu at Lumen Labs
  });

  it("returns the same job for the same file", async () => {
    const again = await imports.previewImport(users.nina, { filename: "copy.csv", csv: csv.replace(/\n/g, "\r\n") });
    expect(again.reused).toBe(true);
  });

  it("commits once; a second commit is a no-op", async () => {
    const { rows } = await pool.query("SELECT id FROM import_jobs");
    const first = await imports.commitImport(users.nina, rows[0].id);
    expect(first.created).toBe(5);
    const second = await imports.commitImport(users.nina, rows[0].id);
    expect(second).toMatchObject({ already_committed: true, created: 5 });
    const { rows: n } = await pool.query("SELECT count(*)::int AS n FROM leads WHERE import_job_id = $1", [rows[0].id]);
    expect(n[0].n).toBe(5);
  });

  it("only import roles can import", async () => {
    await rejects(imports.previewImport(users.riya, { filename: "x.csv", csv }), 403);
  });

  it("rescoring with new weights changes the ranking", async () => {
    const before = (await leads.listLeads(users.dana, new URL("http://t/?limit=100"))).items as { first_name: string; score: number }[];
    await leads.updateWeights(users.dana, { ...DEFAULT_WEIGHTS, senior_title: 0, source: { ...DEFAULT_WEIGHTS.source, referral: 0 } });
    const after = (await leads.listLeads(users.dana, new URL("http://t/?limit=100"))).items as { first_name: string; score: number }[];
    const fatima = (l: typeof before) => l.find((x) => x.first_name === "Fatima")!.score;
    expect(fatima(after)).toBe(fatima(before) - 50);
    await rejects(leads.updateWeights(users.dana, { senior_title: 500 }), 400);
  });
});
