DROP TABLE IF EXISTS ai_proposals, ai_requests, integration_events, outbox, automation_runs, automation_rules,
  import_rows, import_jobs, activities, stage_history, opportunity_members, opportunities, stages, pipelines,
  leads, contact_companies, contacts, companies, settings, audit_log, users, teams CASCADE;

CREATE TABLE teams (
  id text PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE users (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('rep', 'manager', 'marketing', 'support', 'admin')),
  team_id text REFERENCES teams(id)
);

-- key/value settings: lead scoring weights, sandbox outage switch
CREATE TABLE settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by text REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- visibility: private = owner (+ deal members), team = owner's team, org = every sales user
CREATE TABLE companies (
  id serial PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  domain text,
  domain_key text,
  industry text,
  employees int CHECK (employees >= 0),
  owner_id text NOT NULL REFERENCES users(id),
  team_id text NOT NULL REFERENCES teams(id),
  visibility text NOT NULL DEFAULT 'team' CHECK (visibility IN ('private', 'team', 'org')),
  custom_fields jsonb NOT NULL DEFAULT '{}',
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- one live company per domain: the dedup key
CREATE UNIQUE INDEX companies_domain_key ON companies (domain_key) WHERE deleted_at IS NULL AND domain_key IS NOT NULL;
CREATE INDEX companies_team ON companies (team_id, owner_id);

CREATE TABLE contacts (
  id serial PRIMARY KEY,
  first_name text NOT NULL,
  last_name text NOT NULL DEFAULT '',
  email text,
  email_key text,
  phone text,
  phone_key text,
  title text,
  owner_id text NOT NULL REFERENCES users(id),
  team_id text NOT NULL REFERENCES teams(id),
  visibility text NOT NULL DEFAULT 'team' CHECK (visibility IN ('private', 'team', 'org')),
  consent_email boolean NOT NULL DEFAULT false,
  consent_source text,
  custom_fields jsonb NOT NULL DEFAULT '{}',
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX contacts_email_key ON contacts (email_key) WHERE deleted_at IS NULL AND email_key IS NOT NULL;
CREATE INDEX contacts_phone_key ON contacts (phone_key);
CREATE INDEX contacts_team ON contacts (team_id, owner_id);

-- many-to-many: a contact can work with several companies
CREATE TABLE contact_companies (
  contact_id int NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  company_id int NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT '',
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (contact_id, company_id)
);
CREATE UNIQUE INDEX contact_one_primary ON contact_companies (contact_id) WHERE is_primary;
CREATE INDEX contact_companies_company ON contact_companies (company_id);

CREATE TABLE pipelines (
  id serial PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE stages (
  id serial PRIMARY KEY,
  pipeline_id int NOT NULL REFERENCES pipelines(id),
  name text NOT NULL,
  position int NOT NULL,
  probability int NOT NULL CHECK (probability BETWEEN 0 AND 100),
  kind text NOT NULL DEFAULT 'open' CHECK (kind IN ('open', 'won', 'lost')),
  UNIQUE (pipeline_id, position)
);

CREATE TABLE opportunities (
  id serial PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  company_id int NOT NULL REFERENCES companies(id),
  primary_contact_id int REFERENCES contacts(id),
  pipeline_id int NOT NULL REFERENCES pipelines(id),
  stage_id int NOT NULL REFERENCES stages(id),
  amount numeric(12, 2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  close_date date,
  owner_id text NOT NULL REFERENCES users(id),
  team_id text NOT NULL REFERENCES teams(id),
  visibility text NOT NULL DEFAULT 'team' CHECK (visibility IN ('private', 'team', 'org')),
  lost_reason text,
  version int NOT NULL DEFAULT 1,
  stage_changed_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  custom_fields jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX opportunities_stage ON opportunities (stage_id);
CREATE INDEX opportunities_team ON opportunities (team_id, owner_id);
CREATE INDEX opportunities_company ON opportunities (company_id);

-- several reps collaborate on one deal
CREATE TABLE opportunity_members (
  opportunity_id int NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id),
  role text NOT NULL DEFAULT 'collaborator' CHECK (role IN ('owner', 'collaborator')),
  PRIMARY KEY (opportunity_id, user_id)
);
CREATE INDEX opportunity_members_user ON opportunity_members (user_id);

CREATE TABLE stage_history (
  id serial PRIMARY KEY,
  opportunity_id int NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  from_stage_id int REFERENCES stages(id),
  to_stage_id int NOT NULL REFERENCES stages(id),
  changed_by text REFERENCES users(id),
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stage_history_opp ON stage_history (opportunity_id, changed_at);

CREATE TABLE leads (
  id serial PRIMARY KEY,
  first_name text NOT NULL,
  last_name text NOT NULL DEFAULT '',
  email text,
  email_key text,
  phone text,
  phone_key text,
  company_name text,
  title text,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'web', 'import', 'referral', 'event')),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'working', 'qualified', 'converted', 'disqualified')),
  score int NOT NULL DEFAULT 0,
  score_factors jsonb NOT NULL DEFAULT '[]',
  owner_id text REFERENCES users(id),
  team_id text REFERENCES teams(id),
  consent_email boolean NOT NULL DEFAULT false,
  converted_contact_id int REFERENCES contacts(id),
  converted_opportunity_id int REFERENCES opportunities(id),
  import_job_id int,
  custom_fields jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email_key IS NOT NULL OR phone_key IS NOT NULL)
);
CREATE UNIQUE INDEX leads_email_key ON leads (email_key) WHERE email_key IS NOT NULL;
CREATE INDEX leads_phone_key ON leads (phone_key);
CREATE INDEX leads_status ON leads (status, score DESC);

CREATE TABLE activities (
  id serial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('call', 'email', 'meeting', 'note', 'task')),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 300),
  body text NOT NULL DEFAULT '',
  due_at timestamptz,
  done_at timestamptz,
  owner_id text REFERENCES users(id),
  contact_id int REFERENCES contacts(id),
  company_id int REFERENCES companies(id),
  opportunity_id int REFERENCES opportunities(id) ON DELETE CASCADE,
  lead_id int REFERENCES leads(id),
  source text NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'automation', 'telephony', 'assistant', 'integration')),
  external_id text UNIQUE,
  created_by text REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (contact_id IS NOT NULL OR company_id IS NOT NULL OR opportunity_id IS NOT NULL OR lead_id IS NOT NULL)
);
CREATE INDEX activities_opp ON activities (opportunity_id, created_at DESC);
CREATE INDEX activities_contact ON activities (contact_id, created_at DESC);
CREATE INDEX activities_open_tasks ON activities (owner_id, due_at) WHERE kind = 'task' AND done_at IS NULL;

CREATE TABLE import_jobs (
  id serial PRIMARY KEY,
  file_hash text NOT NULL UNIQUE,
  filename text NOT NULL,
  created_by text NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'previewed' CHECK (status IN ('previewed', 'committed')),
  total int NOT NULL DEFAULT 0,
  valid int NOT NULL DEFAULT 0,
  invalid int NOT NULL DEFAULT 0,
  duplicates int NOT NULL DEFAULT 0,
  created_count int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  committed_at timestamptz
);

CREATE TABLE import_rows (
  id serial PRIMARY KEY,
  job_id int NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
  row_num int NOT NULL,
  raw jsonb NOT NULL,
  normalized jsonb,
  errors jsonb NOT NULL DEFAULT '[]',
  duplicate jsonb,
  action text NOT NULL CHECK (action IN ('create', 'skip')),
  lead_id int REFERENCES leads(id),
  UNIQUE (job_id, row_num)
);

CREATE TABLE automation_rules (
  id serial PRIMARY KEY,
  name text NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('lead.created', 'lead.status_changed', 'opportunity.stage_changed', 'task.overdue')),
  conditions jsonb NOT NULL DEFAULT '[]',
  actions jsonb NOT NULL,
  delay_minutes int NOT NULL DEFAULT 0 CHECK (delay_minutes BETWEEN 0 AND 43200),
  enabled boolean NOT NULL DEFAULT true,
  created_by text REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE automation_runs (
  id serial PRIMARY KEY,
  rule_id int NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
  event text NOT NULL,
  entity_type text NOT NULL,
  entity_id int NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  depth int NOT NULL DEFAULT 0,
  payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'skipped')),
  attempts int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 3,
  run_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX automation_runs_due ON automation_runs (run_at) WHERE status = 'pending';

-- sandbox for outgoing email and calendar invites
CREATE TABLE outbox (
  id serial PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('email', 'calendar')),
  to_address text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL DEFAULT '',
  starts_at timestamptz,
  related jsonb NOT NULL DEFAULT '{}',
  idempotency_key text NOT NULL UNIQUE,
  created_by text REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE integration_events (
  id serial PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('telephony', 'lead_capture', 'email', 'calendar')),
  external_id text NOT NULL,
  status text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, external_id)
);

CREATE TABLE ai_requests (
  id serial PRIMARY KEY,
  request_id text NOT NULL UNIQUE,
  user_id text NOT NULL REFERENCES users(id),
  opportunity_id int REFERENCES opportunities(id) ON DELETE SET NULL,
  prompt_version text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('ai', 'template')),
  status text NOT NULL CHECK (status IN ('ok', 'fallback', 'error')),
  latency_ms int,
  sources jsonb NOT NULL DEFAULT '[]',
  feedback text CHECK (feedback IN ('up', 'down')),
  correction text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- actions the assistant suggests; nothing happens until a person approves
CREATE TABLE ai_proposals (
  id serial PRIMARY KEY,
  request_id text NOT NULL REFERENCES ai_requests(request_id) ON DELETE CASCADE,
  opportunity_id int NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('task')),
  payload jsonb NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected')),
  decided_by text REFERENCES users(id),
  decided_at timestamptz,
  activity_id int REFERENCES activities(id)
);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  actor_id text,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity ON audit_log (entity, entity_id);
CREATE INDEX audit_log_created ON audit_log (created_at DESC);
