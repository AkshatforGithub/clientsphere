import { z } from "zod";
import { audit } from "../audit";
import { pool, tx } from "../db";
import { AppError, forbidden, unprocessable } from "../errors";
import { phoneKey } from "../normalize";
import { requireRole, type User } from "../user";
import { parse } from "../validate";
import { runDue } from "./automation";
import { insertLead } from "./leads";
import { getVisible } from "./records";

// ---------- telephony webhook (sandbox provider) ----------

const callSchema = z.object({
  call_id: z.string().trim().min(1).max(100),
  direction: z.enum(["inbound", "outbound"]),
  from: z.string().trim().min(3).max(40),
  to: z.string().trim().min(3).max(40),
  status: z.enum(["completed", "missed", "voicemail"]),
  duration_s: z.number().int().min(0).max(86_400).default(0),
  agent_email: z.email().optional(),
  occurred_at: z.iso.datetime({ offset: true }).optional(),
});

/**
 * Logs a call from the phone system. The provider may deliver the same event more than once,
 * so the call id is the idempotency key: a repeat returns the first result and adds nothing.
 */
export async function telephonyWebhook(input: unknown) {
  const c = parse(callSchema, input);
  const result = await tx(async (db) => {
    const ins = await db.query(
      `INSERT INTO integration_events (provider, external_id, status, detail) VALUES ('telephony', $1, 'received', $2)
       ON CONFLICT (provider, external_id) DO NOTHING RETURNING id`,
      [c.call_id, JSON.stringify({ direction: c.direction, status: c.status, duration_s: c.duration_s })],
    );
    if (!ins.rows[0]) {
      const { rows } = await db.query("SELECT status, detail FROM integration_events WHERE provider = 'telephony' AND external_id = $1", [c.call_id]);
      return { duplicate: true, status: rows[0].status, activity_id: rows[0].detail.activity_id ?? null };
    }
    const eventId = ins.rows[0].id;
    const other = phoneKey(c.direction === "inbound" ? c.from : c.to);
    const { rows: contacts } = await db.query(
      "SELECT id, owner_id, first_name, last_name FROM contacts WHERE phone_key = $1 AND deleted_at IS NULL ORDER BY id LIMIT 1",
      [other],
    );
    const { rows: leads } = contacts[0]
      ? { rows: [] }
      : await db.query("SELECT id, owner_id FROM leads WHERE phone_key = $1 AND status <> 'converted' ORDER BY id LIMIT 1", [other]);
    const { rows: agent } = c.agent_email ? await db.query("SELECT id FROM users WHERE email = $1", [c.agent_email]) : { rows: [] };
    const contact = contacts[0];
    const lead = leads[0];
    if (!contact && !lead) {
      await db.query("UPDATE integration_events SET status = 'unmatched' WHERE id = $1", [eventId]);
      return { duplicate: false, status: "unmatched", activity_id: null };
    }
    // log against the contact's open deal when there is exactly one
    const { rows: deals } = contact
      ? await db.query(
          `SELECT o.id FROM opportunities o JOIN stages s ON s.id = o.stage_id WHERE o.primary_contact_id = $1 AND s.kind = 'open'`,
          [contact.id],
        )
      : { rows: [] };
    const minutes = Math.round(c.duration_s / 60);
    const subject = `${c.direction === "inbound" ? "Inbound" : "Outbound"} call · ${c.status}${c.status === "completed" ? ` · ${minutes} min` : ""}`;
    const { rows: act } = await db.query(
      `INSERT INTO activities (kind, subject, body, done_at, owner_id, contact_id, lead_id, opportunity_id, source, external_id)
       VALUES ('call', $1, $2, $3, $4, $5, $6, $7, 'telephony', $8) RETURNING id`,
      [subject, `Logged by phone system (call ${c.call_id}).`, c.occurred_at ?? new Date(), agent[0]?.id ?? (contact ?? lead).owner_id,
        contact?.id ?? null, lead?.id ?? null, deals.length === 1 ? deals[0].id : null, `call:${c.call_id}`],
    );
    await db.query("UPDATE integration_events SET status = 'logged', detail = detail || $2 WHERE id = $1", [
      eventId,
      JSON.stringify({ activity_id: act[0].id, contact_id: contact?.id ?? null, lead_id: lead?.id ?? null }),
    ]);
    return { duplicate: false, status: "logged", activity_id: act[0].id as number };
  });
  return result;
}

// ---------- public lead capture (website form) ----------

const captureSchema = z.object({
  first_name: z.string().trim().min(1).max(100),
  last_name: z.string().trim().max(100).default(""),
  email: z.email().max(200),
  phone: z.string().trim().max(40).optional(),
  company: z.string().trim().max(200).optional(),
  title: z.string().trim().max(150).optional(),
  consent: z.boolean({ error: "consent must be true or false" }),
  submission_id: z.string().trim().min(1).max(100).optional(),
  website: z.string().max(0, "Rejected").optional(), // honeypot: real people leave it empty
});

/**
 * Website form → lead with source "web". Consent is stored as given. Re-sending the same
 * submission (same submission_id, or same email without one) does not create a second lead.
 */
export async function captureLead(input: unknown) {
  const f = parse(captureSchema, input);
  const externalId = f.submission_id ?? `email:${f.email.toLowerCase()}`;
  const outcome = await tx(async (db) => {
    const ins = await db.query(
      `INSERT INTO integration_events (provider, external_id, status, detail) VALUES ('lead_capture', $1, 'received', $2)
       ON CONFLICT (provider, external_id) DO NOTHING RETURNING id`,
      [externalId, JSON.stringify({ consent: f.consent })],
    );
    if (!ins.rows[0]) return { status: "duplicate" as const, lead_id: null };
    await db.query("SAVEPOINT capture");
    try {
      const lead = await insertLead(
        db,
        { first_name: f.first_name, last_name: f.last_name, email: f.email, phone: f.phone, company_name: f.company, title: f.title,
          source: "web", consent_email: f.consent, custom_fields: {} },
        { actorId: null },
      );
      await db.query("UPDATE integration_events SET status = 'created', detail = detail || $2 WHERE id = $1", [
        ins.rows[0].id, JSON.stringify({ lead_id: lead.id }),
      ]);
      return { status: "created" as const, lead_id: lead.id as number };
    } catch (e) {
      if (!(e instanceof AppError) || e.status !== 409) throw e;
      await db.query("ROLLBACK TO SAVEPOINT capture");
      await db.query("UPDATE integration_events SET status = 'duplicate', detail = detail || $2 WHERE id = $1", [
        ins.rows[0].id, JSON.stringify({ reason: e.code }),
      ]);
      return { status: "duplicate" as const, lead_id: null };
    }
  });
  if (outcome.status === "created") await runDue();
  // the same answer for new and known people, so the form can't be used to look up who is in the CRM
  return { ok: true, received: true, status: outcome.status === "created" ? "created" : "received" };
}

// ---------- email and calendar sandbox ----------

const emailSchema = z.object({
  contact_id: z.number().int().positive(),
  opportunity_id: z.number().int().positive().optional(),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().max(5000).default(""),
  idempotency_key: z.string().trim().min(8).max(100),
});

const meetingSchema = z.object({
  contact_id: z.number().int().positive(),
  opportunity_id: z.number().int().positive().optional(),
  title: z.string().trim().min(1).max(200),
  starts_at: z.iso.datetime({ offset: true }),
  duration_min: z.number().int().min(15).max(480).default(30),
  idempotency_key: z.string().trim().min(8).max(100),
});

async function emailOutage() {
  const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'email_outage'");
  return rows[0]?.value === true;
}

/**
 * Send an email through the sandbox. Needs the contact's consent. The client sends an
 * idempotency key; a retry with the same key returns the first send instead of sending twice.
 */
export async function sendEmail(user: User, input: unknown) {
  requireRole(user, "rep", "manager", "admin");
  const e = parse(emailSchema, input);
  const { rows: prior } = await pool.query("SELECT * FROM outbox WHERE idempotency_key = $1", [`user:${e.idempotency_key}`]);
  if (prior[0]) return { ...prior[0], duplicate: true };
  const contact = await getVisible<{ email: string | null; consent_email: boolean }>(user, "contact", e.contact_id);
  if (!contact.email) throw unprocessable("NO_EMAIL", "This contact has no email address");
  if (!contact.consent_email) throw unprocessable("NO_CONSENT", "This contact hasn't agreed to receive email");
  if (e.opportunity_id) await getVisible(user, "opportunity", e.opportunity_id);
  if (await emailOutage()) throw new AppError(503, "PROVIDER_UNAVAILABLE", "The email provider is down. Nothing was sent; try again later.");
  return tx(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO outbox (channel, to_address, subject, body, related, idempotency_key, created_by)
       VALUES ('email', $1, $2, $3, $4, $5, $6) ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`,
      [contact.email, e.subject, e.body, JSON.stringify({ contact_id: e.contact_id, opportunity_id: e.opportunity_id ?? null }),
        `user:${e.idempotency_key}`, user.id],
    );
    if (!rows[0]) return { duplicate: true };
    await db.query(
      `INSERT INTO activities (kind, subject, body, done_at, owner_id, contact_id, opportunity_id, source, created_by)
       VALUES ('email', $1, $2, now(), $3, $4, $5, 'integration', $3)`,
      [e.subject, e.body, user.id, e.contact_id, e.opportunity_id ?? null],
    );
    await db.query("INSERT INTO integration_events (provider, external_id, status) VALUES ('email', $1, 'sent')", [`outbox:${rows[0].id}`]);
    await audit(user.id, "email.send", "contact", e.contact_id, { outbox_id: rows[0].id }, db);
    return { ...rows[0], duplicate: false };
  });
}

export async function scheduleMeeting(user: User, input: unknown) {
  requireRole(user, "rep", "manager", "admin");
  const m = parse(meetingSchema, input);
  const { rows: prior } = await pool.query("SELECT * FROM outbox WHERE idempotency_key = $1", [`user:${m.idempotency_key}`]);
  if (prior[0]) return { ...prior[0], duplicate: true };
  const contact = await getVisible<{ email: string | null }>(user, "contact", m.contact_id);
  if (!contact.email) throw unprocessable("NO_EMAIL", "This contact has no email address for the invite");
  if (m.opportunity_id) await getVisible(user, "opportunity", m.opportunity_id);
  if (new Date(m.starts_at).getTime() < Date.now()) throw unprocessable("IN_THE_PAST", "Pick a time in the future");
  return tx(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO outbox (channel, to_address, subject, body, starts_at, related, idempotency_key, created_by)
       VALUES ('calendar', $1, $2, $3, $4, $5, $6, $7) ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`,
      [contact.email, m.title, `${m.duration_min} minute meeting`, m.starts_at,
        JSON.stringify({ contact_id: m.contact_id, opportunity_id: m.opportunity_id ?? null }), `user:${m.idempotency_key}`, user.id],
    );
    if (!rows[0]) return { duplicate: true };
    await db.query(
      `INSERT INTO activities (kind, subject, body, due_at, owner_id, contact_id, opportunity_id, source, created_by)
       VALUES ('meeting', $1, $2, $3, $4, $5, $6, 'integration', $4)`,
      [m.title, `Calendar invite sent (${m.duration_min} min).`, m.starts_at, user.id, m.contact_id, m.opportunity_id ?? null],
    );
    await db.query("INSERT INTO integration_events (provider, external_id, status) VALUES ('calendar', $1, 'sent')", [`outbox:${rows[0].id}`]);
    await audit(user.id, "calendar.invite", "contact", m.contact_id, { outbox_id: rows[0].id }, db);
    return { ...rows[0], duplicate: false };
  });
}

// ---------- status ----------

export async function integrationStatus(user: User) {
  requireRole(user, "admin", "manager", "marketing");
  const { rows: providers } = await pool.query(
    `SELECT p.provider,
            count(e.id) FILTER (WHERE e.created_at > now() - interval '24 hours')::int AS events_24h,
            count(e.id) FILTER (WHERE e.status IN ('unmatched', 'duplicate'))::int AS needs_attention,
            max(e.created_at) AS last_event_at
       FROM unnest(ARRAY['telephony', 'lead_capture', 'email', 'calendar']) AS p(provider)
       LEFT JOIN integration_events e ON e.provider = p.provider
      GROUP BY p.provider ORDER BY p.provider`,
  );
  const outage = await emailOutage();
  const { rows: events } = await pool.query(
    "SELECT id, provider, external_id, status, created_at FROM integration_events ORDER BY id DESC LIMIT 15",
  );
  const { rows: outbox } = await pool.query(
    `SELECT id, channel, to_address, subject, starts_at, created_at, related FROM outbox ORDER BY id DESC LIMIT 15`,
  );
  return {
    providers: providers.map((p) => ({
      ...p,
      mode: "sandbox",
      status: p.provider === "email" && outage ? "outage" : "connected",
      endpoint: { telephony: "/api/integrations/telephony", lead_capture: "/api/public/leads", email: "/api/integrations/email", calendar: "/api/integrations/calendar" }[
        p.provider as string
      ],
    })),
    email_outage: outage,
    events,
    outbox,
  };
}

/** Switch the sandbox email provider off and on, to see automation retries in action. */
export async function setEmailOutage(user: User, input: unknown) {
  if (user.role !== "admin") throw forbidden("Only an admin can change integration settings");
  const { email_outage } = parse(z.object({ email_outage: z.boolean() }), input);
  await pool.query("UPDATE settings SET value = $1, updated_by = $2, updated_at = now() WHERE key = 'email_outage'", [JSON.stringify(email_outage), user.id]);
  await audit(user.id, "integration.email_outage", "settings", "email_outage", { email_outage });
  return { email_outage };
}
