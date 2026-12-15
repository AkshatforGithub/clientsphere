// Builds public/openapi.json. Run: npm run openapi
import { writeFileSync } from "node:fs";

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => ({ content: { "application/json": { schema } } });
const id = { name: "id", in: "path", required: true, schema: { type: "integer", minimum: 1 } };
const page = [
  { name: "page", in: "query", schema: { type: "integer", minimum: 1, default: 1 } },
  { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
];
const q = (name, description, schema = { type: "string" }) => ({ name, in: "query", schema, description });
const errors = (...codes) =>
  Object.fromEntries(
    codes.map((c) => [
      String(c),
      {
        description: {
          400: "Invalid input (BAD_REQUEST)",
          401: "No or unknown demo user (NO_USER)",
          403: "Role or record not allowed (FORBIDDEN)",
          404: "Not found, or not visible to this user (NOT_FOUND)",
          409: "Conflict: duplicate, stale version or invalid transition",
          422: "Business rule refused (NO_CONSENT, NO_EMAIL, IN_THE_PAST)",
          429: "Rate limited (RATE_LIMITED)",
          503: "Provider or feature unavailable",
        }[c],
        ...json(ref("Error")),
      },
    ]),
  );
const ok = (description, schema = { type: "object" }) => ({ 200: { description, ...json(schema) } });
const op = (tag, summary, extra = {}) => ({ tags: [tag], summary, ...extra });

const paths = {
  "/api/health": { get: op("System", "Health check: database reachable and assistant mode", { security: [], responses: ok("Healthy") }) },
  "/api/users": { get: op("System", "Demo users (for the login screen)", { security: [], responses: ok("Users") }) },
  "/api/pipelines": { get: op("Deals", "Pipelines with their stages and probabilities", { responses: ok("Pipelines") }) },

  "/api/companies": {
    get: op("Companies", "List companies visible to the user", { parameters: [...page, q("q", "Name or domain contains")], responses: { ...ok("Page of companies", ref("Page")), ...errors(401) } }),
    post: op("Companies", "Create a company (domain must be unique)", { requestBody: json(ref("CompanyInput")), responses: { ...ok("Created"), ...errors(400, 401, 403, 409) } }),
  },
  "/api/companies/{id}": {
    parameters: [id],
    get: op("Companies", "Company with linked contacts, deals and activity", { responses: { ...ok("Company"), ...errors(404) } }),
    patch: op("Companies", "Update a company", { requestBody: json(ref("CompanyInput")), responses: { ...ok("Updated"), ...errors(400, 403, 404, 409) } }),
    delete: op("Companies", "Soft delete; refused while the company has open deals", { responses: { ...ok("Deleted"), ...errors(403, 404, 409) } }),
  },

  "/api/contacts": {
    get: op("Contacts", "List contacts with their companies", { parameters: [...page, q("q", "Name, email or phone"), q("company_id", "Linked to company", { type: "integer" })], responses: { ...ok("Page of contacts", ref("Page")), ...errors(401) } }),
    post: op("Contacts", "Create a contact (email must be unique); optionally link a company", { requestBody: json(ref("ContactInput")), responses: { ...ok("Created"), ...errors(400, 403, 409) } }),
  },
  "/api/contacts/{id}": {
    parameters: [id],
    get: op("Contacts", "Contact with companies, deals and activity (the view is audited)", { responses: { ...ok("Contact"), ...errors(404) } }),
    patch: op("Contacts", "Update a contact", { requestBody: json(ref("ContactInput")), responses: { ...ok("Updated"), ...errors(400, 403, 404, 409) } }),
    delete: op("Contacts", "Soft delete; refused while main contact on an open deal", { responses: { ...ok("Deleted"), ...errors(403, 404, 409) } }),
  },
  "/api/contacts/{id}/companies": {
    parameters: [id],
    post: op("Contacts", "Link a contact to a company (many-to-many); is_primary demotes the old primary", {
      requestBody: json({ type: "object", required: ["company_id"], properties: { company_id: { type: "integer" }, role: { type: "string" }, is_primary: { type: "boolean" } } }),
      responses: { ...ok("Linked"), ...errors(400, 403, 404) },
    }),
    delete: op("Contacts", "Unlink; refused while main contact on an open deal with that company", { parameters: [q("company_id", "Company to unlink", { type: "integer" })], responses: { ...ok("Unlinked"), ...errors(400, 403, 409) } }),
  },

  "/api/leads": {
    get: op("Leads", "List leads, highest score first", {
      parameters: [...page, q("status", "new | working | qualified | converted | disqualified"), q("source", "manual | web | import | referral | event"), q("q", "Name, email or company"), q("mine", "1 = only mine"), q("unassigned", "1 = no owner"), q("sort", "score (default) | recent")],
      responses: { ...ok("Page of leads", ref("Page")), ...errors(401, 403) },
    }),
    post: op("Leads", "Create a lead; scored and run through automations", { requestBody: json(ref("LeadInput")), responses: { ...ok("Created"), ...errors(400, 403, 409) } }),
  },
  "/api/leads/{id}": {
    parameters: [id],
    get: op("Leads", "Lead with score factors and activity", { responses: { ...ok("Lead"), ...errors(403, 404) } }),
    patch: op("Leads", "Change status, owner or details (rescored)", {
      requestBody: json({ type: "object", properties: { status: { type: "string", enum: ["new", "working", "qualified", "disqualified"] }, owner_id: { type: "string", nullable: true }, title: { type: "string" }, phone: { type: "string" }, company_name: { type: "string" }, consent_email: { type: "boolean" } } }),
      responses: { ...ok("Updated"), ...errors(400, 403, 404, 409) },
    }),
  },
  "/api/leads/{id}/convert": {
    parameters: [id],
    post: op("Leads", "Convert to contact + company (+ optional deal) in one transaction", {
      requestBody: json({ type: "object", properties: { opportunity: { type: "object", properties: { name: { type: "string" }, amount: { type: "number" }, close_date: { type: "string", format: "date" } } } } }),
      responses: { ...ok("IDs of created records"), ...errors(400, 403, 404, 409) },
    }),
  },
  "/api/scoring": {
    get: op("Leads", "Current lead scoring weights", { responses: ok("Weights") }),
    put: op("Leads", "Change weights and rescore open leads", { requestBody: json(ref("Weights")), responses: { ...ok("Rescored"), ...errors(400, 403) } }),
  },

  "/api/opportunities": {
    get: op("Deals", "List deals visible to the user (amounts hidden for support)", {
      parameters: [...page, q("status", "open | won | lost"), q("stage_id", "Stage", { type: "integer" }), q("scope", "mine | closing"), q("q", "Deal or company name")],
      responses: { ...ok("Page of deals", ref("Page")), ...errors(401, 403) },
    }),
    post: op("Deals", "Create a deal; the main contact must work at the company", { requestBody: json(ref("DealInput")), responses: { ...ok("Created"), ...errors(400, 403, 404) } }),
  },
  "/api/opportunities/{id}": {
    parameters: [id],
    get: op("Deals", "Deal with team, stage history, timeline and pending suggestions", { responses: { ...ok("Deal"), ...errors(403, 404) } }),
    patch: op("Deals", "Update a deal. Send the version you loaded; a stale version returns 409 STALE_VERSION", {
      requestBody: json({ type: "object", required: ["version"], properties: { version: { type: "integer" }, name: { type: "string" }, amount: { type: "number" }, close_date: { type: "string", format: "date", nullable: true }, primary_contact_id: { type: "integer", nullable: true }, visibility: { type: "string", enum: ["private", "team", "org"] }, owner_id: { type: "string" } } }),
      responses: { ...ok("Updated"), ...errors(400, 403, 404, 409) },
    }),
  },
  "/api/opportunities/{id}/stage": {
    parameters: [id],
    post: op("Deals", "Move to a stage. Forward any, back one, won needs an amount, lost needs a reason; only managers reopen", {
      requestBody: json({ type: "object", required: ["stage_id", "version"], properties: { stage_id: { type: "integer" }, version: { type: "integer" }, lost_reason: { type: "string" } } }),
      responses: { ...ok("Moved"), ...errors(400, 403, 404, 409) },
    }),
  },
  "/api/opportunities/{id}/members": {
    parameters: [id],
    post: op("Deals", "Add a collaborator (any team)", { requestBody: json({ type: "object", required: ["user_id"], properties: { user_id: { type: "string" } } }), responses: { ...ok("Added"), ...errors(400, 403, 404) } }),
    delete: op("Deals", "Remove a collaborator (not the owner)", { parameters: [q("user_id", "Member to remove")], responses: { ...ok("Removed"), ...errors(403, 404, 409) } }),
  },

  "/api/activities": {
    post: op("Activities", "Log a call, email, meeting, note or task against visible records", { requestBody: json(ref("ActivityInput")), responses: { ...ok("Created"), ...errors(400, 403, 404) } }),
  },
  "/api/activities/{id}": {
    parameters: [id],
    patch: op("Activities", "Mark a task done or reopen it", { requestBody: json({ type: "object", required: ["done"], properties: { done: { type: "boolean" } } }), responses: { ...ok("Updated"), ...errors(403, 404) } }),
  },
  "/api/tasks": { get: op("Activities", "My open tasks (team=1 for a manager's team)", { parameters: [q("team", "1 = whole team")], responses: ok("Tasks") }) },

  "/api/imports": {
    get: op("Imports", "Recent import jobs", { responses: { ...ok("Jobs"), ...errors(403) } }),
    post: op("Imports", "Upload a CSV for preview: normalization, validation report, duplicate candidates. Same file returns the same job", {
      requestBody: json({ type: "object", required: ["filename", "csv"], properties: { filename: { type: "string" }, csv: { type: "string", maxLength: 1000000 } } }),
      responses: { ...ok("Preview with per-row results"), ...errors(400, 403) },
    }),
  },
  "/api/imports/{id}": { parameters: [id], get: op("Imports", "Import job with rows", { responses: { ...ok("Job"), ...errors(403, 404) } }) },
  "/api/imports/{id}/commit": { parameters: [id], post: op("Imports", "Create leads for valid, non-duplicate rows. Idempotent", { responses: { ...ok("Created count"), ...errors(403, 404) } }) },

  "/api/automations": {
    get: op("Automations", "Rules with run counts", { responses: ok("Rules") }),
    post: op("Automations", "Create a rule: trigger, conditions, actions, optional delay", { requestBody: json(ref("RuleInput")), responses: { ...ok("Created"), ...errors(400, 403) } }),
  },
  "/api/automations/{id}": { parameters: [id], patch: op("Automations", "Update or enable/disable a rule", { requestBody: json(ref("RuleInput")), responses: { ...ok("Updated"), ...errors(400, 403, 404) } }) },
  "/api/automations/runs": { get: op("Automations", "Run history", { parameters: [...page, q("status", "pending | running | succeeded | failed | skipped"), q("rule_id", "Rule", { type: "integer" })], responses: ok("Page of runs", ref("Page")) }) },
  "/api/automations/runs/{id}/retry": { parameters: [id], post: op("Automations", "Run a failed or scheduled run now", { responses: { ...ok("Run summary"), ...errors(400, 403) } }) },
  "/api/automations/run-due": { post: op("Automations", "Process due runs and overdue-task events", { responses: ok("Summary") }) },

  "/api/analytics/forecast": { get: op("Analytics", "Weighted pipeline, win rate, velocity, stage conversion, monthly forecast", { parameters: [q("scope", "mine")], responses: { ...ok("Forecast with documented assumptions"), ...errors(403) } }) },
  "/api/analytics/leads": { get: op("Analytics", "Lead funnel by status/source and priority leads", { responses: { ...ok("Lead insights"), ...errors(403) } }) },

  "/api/integrations": { get: op("Integrations", "Provider status, recent events and sandbox outbox", { responses: { ...ok("Status"), ...errors(403) } }) },
  "/api/integrations/outage": { put: op("Integrations", "Admin: switch the sandbox email outage on/off", { requestBody: json({ type: "object", properties: { email_outage: { type: "boolean" } } }), responses: { ...ok("Saved"), ...errors(403) } }) },
  "/api/integrations/email": {
    post: op("Integrations", "Send an email via the sandbox. Needs consent. Idempotent by key", {
      requestBody: json({ type: "object", required: ["contact_id", "subject", "idempotency_key"], properties: { contact_id: { type: "integer" }, opportunity_id: { type: "integer" }, subject: { type: "string" }, body: { type: "string" }, idempotency_key: { type: "string", minLength: 8 } } }),
      responses: { ...ok("Sent (or the earlier send for this key)"), ...errors(400, 403, 404, 422, 503) },
    }),
  },
  "/api/integrations/calendar": {
    post: op("Integrations", "Send a calendar invite via the sandbox. Idempotent by key", {
      requestBody: json({ type: "object", required: ["contact_id", "title", "starts_at", "idempotency_key"], properties: { contact_id: { type: "integer" }, opportunity_id: { type: "integer" }, title: { type: "string" }, starts_at: { type: "string", format: "date-time" }, duration_min: { type: "integer" }, idempotency_key: { type: "string" } } }),
      responses: { ...ok("Scheduled"), ...errors(400, 404, 422) },
    }),
  },
  "/api/integrations/telephony": {
    post: op("Webhooks", "Phone system webhook: logs a call on the matching contact or lead. Repeats with the same call_id are ignored", {
      security: [],
      requestBody: json({ type: "object", required: ["call_id", "direction", "from", "to", "status"], properties: { call_id: { type: "string" }, direction: { type: "string", enum: ["inbound", "outbound"] }, from: { type: "string" }, to: { type: "string" }, status: { type: "string", enum: ["completed", "missed", "voicemail"] }, duration_s: { type: "integer" }, agent_email: { type: "string" }, occurred_at: { type: "string", format: "date-time" } } }),
      responses: { ...ok("logged | unmatched | duplicate"), ...errors(400) },
    }),
  },
  "/api/public/leads": {
    post: op("Webhooks", "Website lead capture with explicit consent. Repeats return the same answer and create nothing", {
      security: [],
      requestBody: json({ type: "object", required: ["first_name", "email", "consent"], properties: { first_name: { type: "string" }, last_name: { type: "string" }, email: { type: "string" }, phone: { type: "string" }, company: { type: "string" }, title: { type: "string" }, consent: { type: "boolean" }, submission_id: { type: "string" } } }),
      responses: { ...ok("Received"), ...errors(400) },
    }),
  },

  "/api/assistant/opportunities/{id}": {
    parameters: [id],
    post: op("Assistant", "Stream a deal brief (NDJSON: meta, proposals, text deltas, done). Grounded in visible records with [S#] sources", {
      responses: { 200: { description: "application/x-ndjson stream" }, ...errors(403, 404, 429, 503) },
    }),
  },
  "/api/assistant/proposals/{id}": {
    parameters: [id],
    post: op("Assistant", "Approve or reject a suggested task. Approving twice returns the same task", { requestBody: json({ type: "object", required: ["decision"], properties: { decision: { type: "string", enum: ["approve", "reject"] } } }), responses: { ...ok("Decision"), ...errors(403, 404, 409) } }),
  },
  "/api/assistant/feedback": {
    post: op("Assistant", "Thumbs up/down and an optional correction", { requestBody: json({ type: "object", required: ["request_id", "rating"], properties: { request_id: { type: "string" }, rating: { type: "string", enum: ["up", "down"] }, correction: { type: "string" } } }), responses: { ...ok("Saved"), ...errors(404) } }),
  },
  "/api/assistant/stats": { get: op("Assistant", "Usage, fallbacks, latency and feedback (7 days)", { responses: { ...ok("Stats"), ...errors(403) } }) },
  "/api/audit": { get: op("System", "Audit log (admin: all; manager: their team)", { parameters: [...page, q("entity", "Entity"), q("action", "Action prefix"), q("actor", "User id")], responses: { ...ok("Page of entries", ref("Page")), ...errors(403) } }) },
};

const doc = {
  openapi: "3.1.0",
  info: {
    title: "ClientSphere API",
    version: "1.0.0",
    description:
      "CRM API. Send the demo user id in the x-demo-user header. Every response has an x-request-id header; errors are { error: { code, message, request_id } }. Lists take page and limit (max 100) and return { items, page, limit, total, pages }.",
  },
  servers: [{ url: "/" }],
  security: [{ demoUser: [] }],
  paths,
  components: {
    securitySchemes: { demoUser: { type: "apiKey", in: "header", name: "x-demo-user", description: "Demo user id, e.g. riya, maya, nina, sam, dana" } },
    schemas: {
      Error: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, request_id: { type: "string" }, details: { type: "object" } } } } },
      Page: { type: "object", properties: { items: { type: "array", items: { type: "object" } }, page: { type: "integer" }, limit: { type: "integer" }, total: { type: "integer" }, pages: { type: "integer" } } },
      CompanyInput: { type: "object", required: ["name"], properties: { name: { type: "string" }, domain: { type: "string" }, industry: { type: "string" }, employees: { type: "integer" }, visibility: { type: "string", enum: ["private", "team", "org"] }, custom_fields: { type: "object" } } },
      ContactInput: { type: "object", required: ["first_name"], properties: { first_name: { type: "string" }, last_name: { type: "string" }, email: { type: "string" }, phone: { type: "string" }, title: { type: "string" }, visibility: { type: "string", enum: ["private", "team", "org"] }, consent_email: { type: "boolean" }, company_id: { type: "integer" }, company_role: { type: "string" }, custom_fields: { type: "object" } } },
      LeadInput: { type: "object", required: ["first_name"], properties: { first_name: { type: "string" }, last_name: { type: "string" }, email: { type: "string" }, phone: { type: "string" }, company_name: { type: "string" }, title: { type: "string" }, source: { type: "string", enum: ["manual", "web", "import", "referral", "event"] }, consent_email: { type: "boolean" } } },
      DealInput: { type: "object", required: ["name", "company_id"], properties: { name: { type: "string" }, company_id: { type: "integer" }, primary_contact_id: { type: "integer" }, stage_id: { type: "integer" }, amount: { type: "number" }, close_date: { type: "string", format: "date" }, visibility: { type: "string", enum: ["private", "team", "org"] }, members: { type: "array", items: { type: "string" } } } },
      ActivityInput: { type: "object", required: ["kind", "subject"], properties: { kind: { type: "string", enum: ["call", "email", "meeting", "note", "task"] }, subject: { type: "string" }, body: { type: "string" }, due_at: { type: "string", format: "date-time" }, contact_id: { type: "integer" }, company_id: { type: "integer" }, opportunity_id: { type: "integer" }, lead_id: { type: "integer" } } },
      Weights: { type: "object", properties: { senior_title: { type: "integer" }, business_email: { type: "integer" }, has_phone: { type: "integer" }, has_company: { type: "integer" }, consent: { type: "integer" }, source: { type: "object", additionalProperties: { type: "integer" } } } },
      RuleInput: {
        type: "object",
        required: ["name", "trigger", "actions"],
        properties: {
          name: { type: "string" },
          trigger: { type: "string", enum: ["lead.created", "lead.status_changed", "opportunity.stage_changed", "task.overdue"] },
          conditions: { type: "array", items: { type: "object", properties: { field: { type: "string" }, op: { type: "string", enum: ["eq", "neq", "gt", "gte", "lt", "lte", "in", "contains"] }, value: {} } } },
          actions: { type: "array", items: { type: "object", properties: { type: { type: "string", enum: ["create_task", "assign_owner", "set_field", "send_email"] } } } },
          delay_minutes: { type: "integer" },
          enabled: { type: "boolean" },
        },
      },
    },
  },
};

writeFileSync("public/openapi.json", JSON.stringify(doc, null, 2) + "\n");
console.log(`wrote public/openapi.json with ${Object.keys(paths).length} paths`);
