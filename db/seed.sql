INSERT INTO teams (id, name) VALUES
  ('enterprise', 'Enterprise'),
  ('midmarket', 'Mid-market');

INSERT INTO users (id, name, email, role, team_id) VALUES
  ('riya', 'Riya Shah', 'riya@clientsphere.test', 'rep', 'enterprise'),
  ('arjun', 'Arjun Kapoor', 'arjun@clientsphere.test', 'rep', 'enterprise'),
  ('jon', 'Jon Lee', 'jon@clientsphere.test', 'rep', 'midmarket'),
  ('maya', 'Maya Patel', 'maya@clientsphere.test', 'manager', 'enterprise'),
  ('nina', 'Nina Brooks', 'nina@clientsphere.test', 'marketing', NULL),
  ('sam', 'Sam Ortiz', 'sam@clientsphere.test', 'support', NULL),
  ('dana', 'Dana Okafor', 'dana@clientsphere.test', 'admin', NULL);

INSERT INTO settings (key, value) VALUES
  ('lead_scoring', '{"senior_title": 25, "business_email": 15, "has_phone": 10, "has_company": 10, "consent": 5,
    "source": {"referral": 25, "event": 15, "web": 15, "import": 5, "manual": 5}}'),
  ('email_outage', 'false');

INSERT INTO pipelines (name) VALUES ('Sales');
INSERT INTO stages (pipeline_id, name, position, probability, kind) VALUES
  (1, 'Qualify', 1, 20, 'open'),
  (1, 'Discovery', 2, 40, 'open'),
  (1, 'Proposal', 3, 60, 'open'),
  (1, 'Negotiation', 4, 80, 'open'),
  (1, 'Won', 5, 100, 'won'),
  (1, 'Lost', 6, 0, 'lost');

INSERT INTO companies (name, domain, domain_key, industry, employees, owner_id, team_id, visibility) VALUES
  ('Northwind Traders', 'northwind.example', 'northwind.example', 'Wholesale', 850, 'riya', 'enterprise', 'team'),
  ('Lumen Labs', 'lumenlabs.example', 'lumenlabs.example', 'Biotech', 320, 'maya', 'enterprise', 'team'),
  ('Harbor & Co', 'harborco.example', 'harborco.example', 'Logistics', 140, 'riya', 'enterprise', 'team'),
  ('Orbital Freight', 'orbitalfreight.example', 'orbitalfreight.example', 'Logistics', 2100, 'arjun', 'enterprise', 'team'),
  ('Kestrel Bank', 'kestrelbank.example', 'kestrelbank.example', 'Financial services', 5400, 'riya', 'enterprise', 'team'),
  ('Brightline Health', 'brightline.example', 'brightline.example', 'Healthcare', 760, 'jon', 'midmarket', 'team'),
  ('Pinecrest Retail', 'pinecrest.example', 'pinecrest.example', 'Retail', 1200, 'riya', 'enterprise', 'team'),
  ('Vantage Air', 'vantageair.example', 'vantageair.example', 'Aviation', 3300, 'arjun', 'enterprise', 'team'),
  ('Copperleaf Studios', 'copperleaf.example', 'copperleaf.example', 'Media', 60, 'jon', 'midmarket', 'team'),
  ('Meridian Holdings', 'meridian.example', 'meridian.example', 'Investment', 45, 'jon', 'midmarket', 'private');

INSERT INTO contacts (first_name, last_name, email, email_key, phone, phone_key, title, owner_id, team_id, consent_email, consent_source) VALUES
  ('Priya', 'Nair', 'priya.nair@harborco.example', 'priya.nair@harborco.example', '+1 555 010 0101', '+15550100101', 'VP Operations', 'riya', 'enterprise', true, 'web form'),
  ('Tom', 'Becker', 'tom.becker@northwind.example', 'tom.becker@northwind.example', '+1 555 010 0102', '+15550100102', 'Head of IT', 'riya', 'enterprise', true, 'meeting'),
  ('Elena', 'Ruiz', 'elena.ruiz@kestrelbank.example', 'elena.ruiz@kestrelbank.example', '+1 555 010 0103', '+15550100103', 'CISO', 'riya', 'enterprise', true, 'event'),
  ('Marcus', 'Hale', 'marcus.hale@pinecrest.example', 'marcus.hale@pinecrest.example', '+1 555 010 0104', '+15550100104', 'Procurement Director', 'riya', 'enterprise', false, NULL),
  ('Aiko', 'Tanaka', 'aiko.tanaka@orbitalfreight.example', 'aiko.tanaka@orbitalfreight.example', '+1 555 010 0105', '+15550100105', 'COO', 'arjun', 'enterprise', true, 'web form'),
  ('Grace', 'Owusu', 'grace.owusu@lumenlabs.example', 'grace.owusu@lumenlabs.example', '+1 555 010 0106', '+15550100106', 'CTO', 'maya', 'enterprise', true, 'referral'),
  ('Ben', 'Carter', 'ben.carter@vantageair.example', 'ben.carter@vantageair.example', '+1 555 010 0107', '+15550100107', 'Ground Ops Manager', 'arjun', 'enterprise', false, NULL),
  ('Sofia', 'Marin', 'sofia.marin@brightline.example', 'sofia.marin@brightline.example', '+1 555 010 0108', '+15550100108', 'Director of Clinics', 'jon', 'midmarket', true, 'web form'),
  ('Leo', 'Fischer', 'leo@copperleaf.example', 'leo@copperleaf.example', '+1 555 010 0109', '+15550100109', 'Founder', 'jon', 'midmarket', true, 'event'),
  ('Hannah', 'Wells', 'hannah@wellsadvisory.example', 'hannah@wellsadvisory.example', '+1 555 010 0110', '+15550100110', 'Independent consultant', 'riya', 'enterprise', true, 'meeting'),
  ('Victor', 'Osei', 'victor@meridian.example', 'victor@meridian.example', '+1 555 010 0111', '+15550100111', 'Managing Partner', 'jon', 'midmarket', false, NULL);
UPDATE contacts SET visibility = 'private' WHERE id = 11;

INSERT INTO contact_companies (contact_id, company_id, role, is_primary) VALUES
  (1, 3, 'Decision maker', true),
  (2, 1, 'Technical buyer', true),
  (3, 5, 'Security sign-off', true),
  (3, 6, 'Advisory board', false),
  (4, 7, 'Procurement', true),
  (5, 4, 'Executive sponsor', true),
  (6, 2, 'Champion', true),
  (7, 8, 'User lead', true),
  (8, 6, 'Decision maker', true),
  (9, 9, 'Owner', true),
  (10, 1, 'Consultant', true),
  (10, 5, 'Consultant', false),
  (11, 10, 'Decision maker', true);

INSERT INTO opportunities (name, company_id, primary_contact_id, pipeline_id, stage_id, amount, close_date, owner_id, team_id, lost_reason, created_at, closed_at) VALUES
  ('Expansion seats', 1, 2, 1, 1, 24000, current_date + 30, 'riya', 'enterprise', NULL, now() - interval '9 days', NULL),
  ('Pilot rollout', 2, 6, 1, 1, 40000, current_date + 45, 'maya', 'enterprise', NULL, now() - interval '6 days', NULL),
  ('Starter plan', 3, 1, 1, 1, 18000, current_date + 20, 'riya', 'enterprise', NULL, now() - interval '15 days', NULL),
  ('Fleet tracking', 4, 5, 1, 2, 62000, current_date + 40, 'arjun', 'enterprise', NULL, now() - interval '21 days', NULL),
  ('SSO + audit add-on', 5, 3, 1, 3, 90000, current_date + 25, 'riya', 'enterprise', NULL, now() - interval '34 days', NULL),
  ('Clinic network', 6, 8, 1, 3, 50000, current_date + 35, 'jon', 'midmarket', NULL, now() - interval '28 days', NULL),
  ('Annual renewal', 7, 4, 1, 4, 45500, current_date + 10, 'riya', 'enterprise', NULL, now() - interval '48 days', NULL),
  ('Ground ops suite', 8, 7, 1, 5, 38000, current_date - 13, 'arjun', 'enterprise', NULL, now() - interval '60 days', now() - interval '13 days'),
  ('Data export', 1, 2, 1, 5, 23000, current_date - 27, 'riya', 'enterprise', NULL, now() - interval '66 days', now() - interval '27 days'),
  ('Studio licenses', 9, 9, 1, 2, 15000, current_date + 50, 'jon', 'midmarket', NULL, now() - interval '12 days', NULL),
  ('Warehouse sensors', 4, 5, 1, 6, 30000, current_date - 40, 'arjun', 'enterprise', 'Budget cut', now() - interval '80 days', now() - interval '40 days'),
  ('Branch kiosks', 5, 3, 1, 5, 52000, current_date - 70, 'riya', 'enterprise', NULL, now() - interval '115 days', now() - interval '70 days'),
  ('Brand refresh', 9, 9, 1, 6, 12000, current_date - 55, 'jon', 'midmarket', 'Chose competitor', now() - interval '90 days', now() - interval '55 days'),
  ('Advisory retainer', 10, 11, 1, 2, 20000, current_date + 60, 'jon', 'midmarket', NULL, now() - interval '5 days', NULL);
UPDATE opportunities SET visibility = 'private' WHERE id = 14;

-- owners are members; a few deals have collaborators (including one from another team)
INSERT INTO opportunity_members (opportunity_id, user_id, role)
  SELECT id, owner_id, 'owner' FROM opportunities;
INSERT INTO opportunity_members (opportunity_id, user_id, role) VALUES
  (1, 'arjun', 'collaborator'),
  (5, 'maya', 'collaborator'),
  (5, 'jon', 'collaborator');

-- stage path each deal took, spread evenly between creation and its last move
WITH paths(opp, path) AS (VALUES
  (1, ARRAY[1]), (2, ARRAY[1]), (3, ARRAY[1]), (4, ARRAY[1, 2]), (5, ARRAY[1, 2, 3]), (6, ARRAY[1, 2, 3]),
  (7, ARRAY[1, 2, 3, 4]), (8, ARRAY[1, 2, 3, 4, 5]), (9, ARRAY[1, 2, 3, 5]), (10, ARRAY[1, 2]),
  (11, ARRAY[1, 2, 6]), (12, ARRAY[1, 2, 3, 4, 5]), (13, ARRAY[1, 2, 3, 6]), (14, ARRAY[1, 2])
), steps AS (
  SELECT p.opp, s.stage, s.ord, array_length(p.path, 1) AS n, lag(s.stage) OVER (PARTITION BY p.opp ORDER BY s.ord) AS prev
  FROM paths p, unnest(p.path) WITH ORDINALITY AS s(stage, ord)
)
INSERT INTO stage_history (opportunity_id, from_stage_id, to_stage_id, changed_by, changed_at)
SELECT o.id, st.prev, st.stage, o.owner_id,
  o.created_at + (coalesce(o.closed_at, now() - interval '2 days') - o.created_at) * ((st.ord - 1)::numeric / greatest(st.n - 1, 1))
FROM steps st JOIN opportunities o ON o.id = st.opp;

UPDATE opportunities o SET stage_changed_at = h.at, updated_at = h.at
  FROM (SELECT opportunity_id, max(changed_at) AS at FROM stage_history GROUP BY opportunity_id) h
 WHERE h.opportunity_id = o.id;

INSERT INTO leads (first_name, last_name, email, email_key, phone, phone_key, company_name, title, source, status, owner_id, team_id, consent_email, created_at) VALUES
  ('Rohan', 'Mehta', 'rohan.mehta@altusbank.example', 'rohan.mehta@altusbank.example', '+1 555 020 0201', '+15550200201', 'Altus Bank', 'VP Technology', 'referral', 'working', 'riya', 'enterprise', true, now() - interval '3 days'),
  ('Claire', 'Dubois', 'claire@novafoods.example', 'claire@novafoods.example', NULL, NULL, 'Nova Foods', 'Operations Analyst', 'web', 'new', NULL, NULL, true, now() - interval '1 day'),
  ('Kwame', 'Asante', 'kwame.asante@gmail.com', 'kwame.asante@gmail.com', '+1 555 020 0203', '+15550200203', NULL, 'Freelancer', 'web', 'new', NULL, NULL, false, now() - interval '2 days'),
  ('Isabel', 'Costa', 'isabel.costa@terrasolar.example', 'isabel.costa@terrasolar.example', '+1 555 020 0204', '+15550200204', 'Terra Solar', 'Head of Procurement', 'event', 'qualified', 'arjun', 'enterprise', true, now() - interval '8 days'),
  ('Daniel', 'Park', 'dpark@quillmedia.example', 'dpark@quillmedia.example', NULL, NULL, 'Quill Media', 'Marketing Manager', 'event', 'working', 'jon', 'midmarket', true, now() - interval '5 days'),
  ('Fatima', 'Zahra', 'fatima@oasisclinics.example', 'fatima@oasisclinics.example', '+1 555 020 0206', '+15550200206', 'Oasis Clinics', 'Chief Medical Officer', 'referral', 'new', NULL, NULL, true, now() - interval '6 hours'),
  ('Lucas', 'Moreau', 'lucas.moreau@yahoo.com', 'lucas.moreau@yahoo.com', NULL, NULL, NULL, 'Student', 'web', 'disqualified', NULL, NULL, false, now() - interval '12 days'),
  ('Mei', 'Lin', 'mei.lin@harborco.example', 'mei.lin@harborco.example', '+1 555 020 0208', '+15550200208', 'Harbor & Co', 'Logistics Director', 'manual', 'working', 'riya', 'enterprise', true, now() - interval '4 days'),
  ('Owen', 'Price', 'owen@pricebuild.example', 'owen@pricebuild.example', '+1 555 020 0209', '+15550200209', 'Price Build', 'Owner', 'import', 'new', NULL, NULL, false, now() - interval '10 days'),
  ('Nadia', 'Petrova', 'nadia@vectorai.example', 'nadia@vectorai.example', NULL, NULL, 'Vector AI', 'Director of Engineering', 'web', 'new', NULL, NULL, true, now() - interval '20 hours');

INSERT INTO activities (kind, subject, body, due_at, done_at, owner_id, contact_id, company_id, opportunity_id, created_by, created_at) VALUES
  ('call', 'Discovery call', 'Tom confirmed 40 more seats for the warehouse team. Budget approved for Q1.', NULL, now() - interval '8 days', 'riya', 2, 1, 1, 'riya', now() - interval '8 days'),
  ('email', 'Sent seat pricing', 'Shared tiered pricing for 40 and 60 seats.', NULL, now() - interval '6 days', 'riya', 2, 1, 1, 'riya', now() - interval '6 days'),
  ('meeting', 'Security review with Elena', 'Elena needs SOC 2 report and SSO via SAML. Legal review takes about two weeks.', NULL, now() - interval '12 days', 'riya', 3, 5, 5, 'riya', now() - interval '12 days'),
  ('note', 'Procurement timeline', 'Kestrel procurement freezes new vendors in the last week of the quarter.', NULL, NULL, 'maya', 3, 5, 5, 'maya', now() - interval '9 days'),
  ('email', 'Proposal v1 sent', 'Proposal for SSO + audit add-on at $90k/yr sent to Elena and Hannah.', NULL, now() - interval '7 days', 'riya', 3, 5, 5, 'riya', now() - interval '7 days'),
  ('task', 'Send SSO proposal v2', 'Include the audit log retention options.', now() + interval '6 hours', NULL, 'riya', 3, 5, 5, 'riya', now() - interval '2 days'),
  ('task', 'Call Priya at Harbor & Co', 'Check if the starter plan fits their 3 depots.', now() - interval '2 days', NULL, 'riya', 1, 3, 3, 'riya', now() - interval '5 days'),
  ('task', 'Renewal pricing review', 'Marcus wants a 3-year price lock.', now() + interval '1 day', NULL, 'riya', 4, 7, 7, 'riya', now() - interval '3 days'),
  ('call', 'Renewal check-in', 'Marcus is comparing two vendors. Asked for a 3-year price lock.', NULL, now() - interval '4 days', 'riya', 4, 7, 7, 'riya', now() - interval '4 days'),
  ('meeting', 'Fleet tracking demo', 'Aiko liked live ETA view; wants pilot on 50 trucks.', NULL, now() - interval '10 days', 'arjun', 5, 4, 4, 'arjun', now() - interval '10 days'),
  ('task', 'Send pilot scope to Aiko', '', now() + interval '2 days', NULL, 'arjun', 5, 4, 4, 'arjun', now() - interval '1 day'),
  ('call', 'Clinic network scoping', 'Sofia runs 14 clinics; Elena Ruiz sits on their advisory board.', NULL, now() - interval '9 days', 'jon', 8, 6, 6, 'jon', now() - interval '9 days'),
  ('task', 'Follow up with Sofia', '', now() - interval '1 day', NULL, 'jon', 8, 6, 6, 'jon', now() - interval '4 days'),
  ('note', 'Pilot champion', 'Grace wants the pilot to start with the genomics team.', NULL, NULL, 'maya', 6, 2, 2, 'maya', now() - interval '5 days'),
  ('call', 'Support: export question', 'Tom asked how to export last year''s orders. Sent help article.', NULL, now() - interval '3 days', 'sam', 2, 1, NULL, 'sam', now() - interval '3 days'),
  ('note', 'Partner intro', 'Victor wants a quiet advisory engagement. Keep this deal private.', NULL, NULL, 'jon', 11, 10, 14, 'jon', now() - interval '5 days');

INSERT INTO automation_rules (name, trigger, conditions, actions, delay_minutes, created_by) VALUES
  ('Welcome new web leads', 'lead.created', '[{"field": "source", "op": "eq", "value": "web"}]',
   '[{"type": "send_email", "to": "record", "subject": "Thanks for reaching out", "body": "Hi {{first_name}}, thanks for your interest in ClientSphere. A specialist will be in touch shortly."}]', 0, 'dana'),
  ('Route hot leads to Enterprise', 'lead.created', '[{"field": "score", "op": "gte", "value": 60}]',
   '[{"type": "assign_owner", "strategy": "round_robin", "team_id": "enterprise"}, {"type": "create_task", "subject": "Call hot lead {{first_name}} {{last_name}}", "due_in_days": 1}]', 0, 'dana'),
  ('Proposal follow-up in 2 days', 'opportunity.stage_changed', '[{"field": "stage_name", "op": "eq", "value": "Proposal"}]',
   '[{"type": "create_task", "subject": "Follow up on proposal: {{name}}", "due_in_days": 0}]', 2880, 'maya'),
  ('Remind owner about overdue tasks', 'task.overdue', '[]',
   '[{"type": "send_email", "to": "owner", "subject": "Overdue: {{subject}}", "body": "This task is past due. Please update or close it."}]', 0, 'maya'),
  ('Qualified leads to working queue', 'lead.status_changed', '[{"field": "status", "op": "eq", "value": "qualified"}]',
   '[{"type": "create_task", "subject": "Convert qualified lead {{first_name}} {{last_name}}", "due_in_days": 2}]', 0, 'nina');
