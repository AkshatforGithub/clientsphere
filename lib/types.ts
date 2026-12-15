// Shapes returned by the API, as the pages use them.

export type Member = { id: string; name: string; role: "owner" | "collaborator" };

export type Deal = {
  id: number;
  name: string;
  company_id: number;
  company_name: string;
  primary_contact_id: number | null;
  primary_contact_name: string | null;
  stage_id: number;
  stage_name: string;
  stage_kind: "open" | "won" | "lost";
  probability: number;
  stage_position: number;
  amount: number | null;
  amount_hidden?: boolean;
  close_date: string | null;
  owner_id: string;
  owner_name: string;
  team_id: string;
  visibility: "private" | "team" | "org";
  version: number;
  stage_changed_at: string;
  closed_at: string | null;
  lost_reason: string | null;
  members: Member[];
  overdue_tasks: number;
};

export type Stage = { id: number; name: string; position: number; probability: number; kind: "open" | "won" | "lost" };

export type Activity = {
  id: number;
  kind: "call" | "email" | "meeting" | "note" | "task";
  subject: string;
  body: string;
  due_at: string | null;
  done_at: string | null;
  source: string;
  created_at: string;
  owner_name: string | null;
  owner_id?: string;
  opportunity_id?: number | null;
};

export type Factor = { factor: string; points: number; detail: string };

export type Lead = {
  id: number;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  company_name: string | null;
  title: string | null;
  source: string;
  status: "new" | "working" | "qualified" | "converted" | "disqualified";
  score: number;
  score_factors: Factor[];
  owner_id: string | null;
  owner_name: string | null;
  consent_email: boolean;
  created_at: string;
  converted_contact_id?: number | null;
  converted_opportunity_id?: number | null;
};

export type Task = {
  id: number;
  subject: string;
  due_at: string | null;
  source: string;
  owner_id: string;
  owner_name: string;
  opportunity_id: number | null;
  opportunity_name: string | null;
  contact_name: string | null;
  company_name: string | null;
};

export type Page<T> = { items: T[]; page: number; limit: number; total: number; pages: number };
