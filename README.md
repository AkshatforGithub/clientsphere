# ClientSphere

**Live:** https://clientsphere-nine.vercel.app

A CRM for a sales team. Reps work leads, contacts, companies and deals. Managers watch the pipeline and forecast. Marketing imports and scores leads. Rules handle the follow-ups, and every sensitive read and write is audited.

Built with Next.js (App Router, TypeScript, Tailwind), PostgreSQL on Neon through `pg`, zod for input validation, and the AI SDK for the deal assistant.

## Features

- **Contacts that work with several companies.** A contact links to any number of companies, each with a role, and one link is primary. The app refuses changes that would break a relationship:
  - deleting a company that still has open deals;
  - unlinking a contact who is the main contact on an open deal with that company;
  - naming a deal's main contact from outside the deal's company.
- **Shared deals.** Each deal has an owner plus any number of collaborators, including people from other teams. Visibility is set per record: private, team or everyone in sales.
- **Access rules, enforced in SQL.**

  | Role | Sees | Can change |
  |---|---|---|
  | Rep | Own records, records shared with the team, deals they collaborate on | Own records and deals they're on |
  | Manager | The whole team | Can also reassign owners and reopen closed deals |
  | Marketing | Leads only | Leads; phone numbers are masked |
  | Support | Contacts and companies | Only logs calls and notes; deal amounts are hidden |
  | Admin | Everything | Everything |

  A record you can't see returns 404, not 403.
- **Pipeline.** A board with drag-and-drop and a list view grouped by stage. Moving a deal:
  - forward can skip stages; back only one stage at a time;
  - to Won needs an amount; to Lost needs a reason;
  - every edit carries a version number, so if two people change the same deal, the second is told to reload instead of overwriting.
- **Lead conversion.** One transaction creates the contact, finds or creates the company (by web domain, then by name) and can open a deal.
- **Lead scoring with reasons.** Each lead shows the points every signal added:
  - senior title, business email, phone, company, consent, source.
  - Weights can be edited, and saving them rescores the open leads.
- **CSV import.**
  1. Upload a file; the app cleans up names, emails, phones and companies.
  2. A row-by-row report lists errors and duplicates: same email or phone as a lead, a contact or an earlier row, plus possible matches by name and company.
  3. Import.

  Uploading the same file again returns the first report, and importing twice adds nothing.
- **Workflow automation.**
  - Triggers: a lead is created, a lead's status changes, a deal changes stage, a task becomes overdue.
  - Rules have conditions and actions (create a task, assign an owner in turn, change a lead's status, send an email), and an optional delay.
  - Every run is logged. Failures retry with backoff up to three times. Each event runs a rule at most once.
  - Rules that trigger each other stop after three levels.
- **Forecast.** Open and weighted pipeline, win rate, sales cycle, sales velocity, stage conversion, the next three months (won, commit, weighted, best case) and a breakdown by owner. The formulas are shown on the page.
- **Integrations (sandbox providers).**
  - A phone-system webhook logs calls on the matching contact and deal. Repeat deliveries of the same call are ignored.
  - A public website-form endpoint creates web leads and records consent.
  - Email and calendar sending: email is blocked without consent, and admins can simulate an email outage.
- **Deal assistant.** It streams a short brief built from the deal's records, with links to each source. It also suggests next steps:
  - Each suggestion becomes a task only when someone on the deal approves it.
  - Requests are logged with the prompt version, latency and feedback.
  - It uses a model through the AI Gateway when `AI_GATEWAY_API_KEY` is set; otherwise the brief is written from a template.
- **Audit log** of record views, changes, imports, automation edits and approvals. Each entry has the request id, which every API response also returns in `x-request-id`.

## Demo accounts

There is no password login. Pick an account on the start page; the choice is kept in `localStorage` and sent as the `x-demo-user` header.

| Account | Role | Team |
|---|---|---|
| Riya Shah | Sales rep | Enterprise |
| Arjun Kapoor | Sales rep | Enterprise |
| Jon Lee | Sales rep | Mid-market |
| Maya Patel | Sales manager | Enterprise |
| Nina Brooks | Marketing | |
| Sam Ortiz | Support | |
| Dana Okafor | CRM admin | |

Things to try in the seed data:
- *SSO + audit add-on* (Kestrel Bank) is Riya's deal, with Maya and Jon (from another team) as collaborators.
- Elena Ruiz works with Kestrel Bank and Brightline Health. Hannah Wells consults for Northwind Traders and Kestrel Bank.
- Jon's *Advisory retainer* deal and the Meridian company are private, so other users don't see them.
- Riya has an overdue task.
- On the Imports page, *Try the sample file* uploads a CSV with bad rows and duplicates.
- On Integrations, as Dana, try simulating a call, a duplicate call, the website form, or an email outage.

## Run locally

```bash
npm install
cp .env.example .env.local     # set DATABASE_URL to a Postgres connection string
npm run db:setup               # creates the tables and loads the demo data (also resets it)
npm run dev                    # http://localhost:3000
```

Optional settings in `.env.local`:

- `AI_GATEWAY_API_KEY` and `AI_MODEL`: model-written deal briefs
- `AI_ENABLED=false`: turns the assistant off (everything else keeps working)

Delayed automations run whenever someone opens a page, or on demand with `POST /api/automations/run-due`.

## Tests

```bash
npm test
```

The suite runs against the database in `DATABASE_URL` and resets it before each file. It covers:
- the access rules for every role, and relationship integrity;
- stale-version conflicts and stage transitions;
- lead conversion;
- CSV parsing, cleanup, duplicate detection and idempotent imports (including a 2,000-row run);
- scoring;
- automation retries, delays, dedupe and the loop guard;
- forecast formulas;
- webhook and form idempotency, consent, and the email outage;
- the assistant's template fallback, mid-stream failure, approvals, rate limit and data minimization;
- that the OpenAPI file matches the routes.

## API

The full reference is at `/docs` in the app, and in `public/openapi.json` (regenerate it with `npm run openapi`).

Every request needs an `x-demo-user` header, except the website form and the telephony webhook. Errors come back as `{ "error": { "code", "message", "request_id" } }`.

| Method | Path | What |
|---|---|---|
| GET / POST | `/api/leads` | List (filters, sorted by score) / create |
| GET / PATCH | `/api/leads/:id` | Lead with activity / update status, owner, fields |
| POST | `/api/leads/:id/convert` | Contact + company + optional deal, in one transaction |
| GET / PUT | `/api/scoring` | Scoring weights / change and rescore |
| GET / POST | `/api/contacts`, `/api/companies` | List / create (duplicate email or domain is refused) |
| GET / PATCH / DELETE | `/api/contacts/:id`, `/api/companies/:id` | Profile with relationships / edit / delete |
| POST / DELETE | `/api/contacts/:id/companies` | Link or unlink a company |
| GET / POST | `/api/opportunities` | Deals you can see / create |
| GET / PATCH | `/api/opportunities/:id` | Deal with history and timeline / edit (needs `version`) |
| POST | `/api/opportunities/:id/stage` | Move stage (needs `version`) |
| POST / DELETE | `/api/opportunities/:id/members` | Add or remove a collaborator |
| POST / PATCH | `/api/activities`, `/api/activities/:id` | Log a call, email, meeting, note or task / complete a task |
| GET | `/api/tasks` | My open tasks (`team=1` for managers) |
| POST | `/api/imports` | Preview a CSV |
| POST | `/api/imports/:id/commit` | Import the valid rows |
| GET / POST | `/api/automations` | List / create rules |
| PATCH | `/api/automations/:id` | Edit, pause or resume a rule |
| GET | `/api/automations/runs` | Run history |
| POST | `/api/automations/runs/:id/retry` | Run again |
| GET | `/api/analytics/forecast`, `/api/analytics/leads` | Forecast and lead insights |
| POST | `/api/integrations/telephony` | Phone-system webhook (idempotent on `call_id`) |
| POST | `/api/public/leads` | Website form (needs `consent`) |
| POST | `/api/integrations/email`, `/api/integrations/calendar` | Send through the sandbox (needs `idempotency_key`) |
| POST | `/api/assistant/opportunities/:id` | Deal brief, streamed as NDJSON |
| POST | `/api/assistant/proposals/:id` | Approve or dismiss a suggested task |
| POST | `/api/assistant/feedback` | Rate a brief |
| GET | `/api/audit` | Audit log (admin; managers see their team) |
