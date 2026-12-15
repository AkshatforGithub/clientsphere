import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasDb, rejects, resetDb, users } from "./helpers";

describe.skipIf(!hasDb)("integrations", async () => {
  const { pool } = await import("@/lib/db");
  const int = await import("@/lib/services/integrations");

  beforeAll(resetDb, 60000);
  afterAll(() => pool.end());

  it("logs a call once, even when the webhook is delivered twice", async () => {
    const call = { call_id: "CA-1001", direction: "inbound", from: "(555) 010-0103", to: "+1 555 999 0000", status: "completed", duration_s: 420 };
    const first = await int.telephonyWebhook(call);
    expect(first).toMatchObject({ duplicate: false, status: "logged" });
    const again = await int.telephonyWebhook(call);
    expect(again).toMatchObject({ duplicate: true, activity_id: first.activity_id });
    const { rows } = await pool.query("SELECT contact_id, opportunity_id, subject FROM activities WHERE external_id = 'call:CA-1001'");
    expect(rows).toEqual([{ contact_id: 3, opportunity_id: 5, subject: "Inbound call · completed · 7 min" }]); // Elena, Kestrel SSO deal
  });

  it("records unmatched calls without inventing records", async () => {
    const r = await int.telephonyWebhook({ call_id: "CA-1002", direction: "outbound", from: "+15559990000", to: "+15550009999", status: "missed" });
    expect(r).toMatchObject({ status: "unmatched", activity_id: null });
    await rejects(int.telephonyWebhook({ call_id: "x", direction: "sideways" }), 400);
  });

  it("captures a web lead with consent, and repeats are not duplicated", async () => {
    const form = { first_name: "Lena", last_name: "Vogel", email: "lena@arcadia.example", company: "Arcadia", consent: true, submission_id: "f-1" };
    expect(await int.captureLead(form)).toMatchObject({ ok: true, status: "created" });
    expect(await int.captureLead(form)).toMatchObject({ ok: true, status: "received" });
    expect(await int.captureLead({ ...form, submission_id: "f-2" })).toMatchObject({ status: "received" }); // same email
    const { rows } = await pool.query("SELECT source, consent_email FROM leads WHERE email_key = 'lena@arcadia.example'");
    expect(rows).toEqual([{ source: "web", consent_email: true }]);
    await rejects(int.captureLead({ first_name: "A", email: "a@b.example" }), 400); // consent missing
    await rejects(int.captureLead({ ...form, submission_id: "f-3", website: "spam" }), 400);
  });

  it("emails need consent and are idempotent", async () => {
    await rejects(int.sendEmail(users.riya, { contact_id: 4, subject: "Hi", idempotency_key: "key-aaaa-1" }), 422, "NO_CONSENT");
    const a = await int.sendEmail(users.riya, { contact_id: 3, opportunity_id: 5, subject: "SOC 2 report", idempotency_key: "key-aaaa-2" });
    const b = await int.sendEmail(users.riya, { contact_id: 3, opportunity_id: 5, subject: "SOC 2 report", idempotency_key: "key-aaaa-2" });
    expect(a.duplicate).toBe(false);
    expect(b).toMatchObject({ duplicate: true, id: a.id });
    await rejects(int.sendEmail(users.jon, { contact_id: 4, subject: "x", idempotency_key: "key-aaaa-3" }), 404); // can't see contact
  });

  it("refuses to send during a provider outage", async () => {
    await int.setEmailOutage(users.dana, { email_outage: true });
    await rejects(int.sendEmail(users.riya, { contact_id: 3, subject: "x", idempotency_key: "key-aaaa-4" }), 503, "PROVIDER_UNAVAILABLE");
    await int.setEmailOutage(users.dana, { email_outage: false });
    await rejects(int.setEmailOutage(users.maya, { email_outage: true }), 403);
  });

  it("schedules a meeting into the calendar sandbox", async () => {
    const at = new Date(Date.now() + 86_400_000).toISOString();
    const r = await int.scheduleMeeting(users.riya, { contact_id: 3, opportunity_id: 5, title: "Security review", starts_at: at, idempotency_key: "key-mtg-1" });
    expect(r).toMatchObject({ channel: "calendar", duplicate: false });
    const status = await int.integrationStatus(users.dana);
    expect(status.providers.find((p) => p.provider === "telephony")!.needs_attention).toBe(1);
  });
});
