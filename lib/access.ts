import { forbidden } from "./errors";
import type { User } from "./user";

/**
 * Who can see and change what. Every list and detail query adds the SQL from `visibleSql`,
 * so the rules live in one place and are enforced by the database query, not the UI.
 *
 * - admin: everything
 * - manager: their team's records, deals they collaborate on, org-wide records
 * - rep: own records, their team's shared records, deals they collaborate on
 *   (and the company/contact on those deals), org-wide records
 * - marketing: all leads; non-private contacts and companies read-only with phones masked
 * - support: non-private contacts, companies and deals read-only, deal amounts hidden
 */
export type Entity = "company" | "contact" | "opportunity" | "lead";

/** Collects positional parameters while building SQL. */
export class Params {
  values: unknown[] = [];
  constructor(initial: unknown[] = []) {
    this.values = [...initial];
  }
  add(v: unknown) {
    this.values.push(v);
    return `$${this.values.length}`;
  }
}

export function visibleSql(user: User, entity: Entity, alias: string, p: Params): string {
  const a = alias;
  if (user.role === "admin") return entity === "company" || entity === "contact" ? `${a}.deleted_at IS NULL` : "TRUE";
  const me = p.add(user.id);
  const team = p.add(user.team_id ?? "");

  if (entity === "lead") {
    if (user.role === "marketing") return "TRUE";
    if (user.role === "manager") return `(${a}.team_id = ${team} OR ${a}.owner_id = ${me} OR ${a}.owner_id IS NULL)`;
    if (user.role === "rep") return `(${a}.owner_id = ${me} OR ${a}.team_id = ${team})`;
    return "FALSE";
  }

  if (entity === "opportunity") {
    const member = `EXISTS (SELECT 1 FROM opportunity_members om WHERE om.opportunity_id = ${a}.id AND om.user_id = ${me})`;
    if (user.role === "support") return `${a}.visibility <> 'private'`;
    if (user.role === "manager") return `(${a}.team_id = ${team} OR ${a}.visibility = 'org' OR ${member})`;
    if (user.role === "rep")
      return `(${a}.owner_id = ${me} OR ${member} OR (${a}.visibility = 'team' AND ${a}.team_id = ${team}) OR ${a}.visibility = 'org')`;
    return "FALSE";
  }

  // company or contact
  const base = `${a}.deleted_at IS NULL`;
  if (user.role === "support" || user.role === "marketing") return `(${base} AND ${a}.visibility <> 'private')`;
  const onMyDeal =
    entity === "company"
      ? `EXISTS (SELECT 1 FROM opportunities o2 JOIN opportunity_members m2 ON m2.opportunity_id = o2.id WHERE o2.company_id = ${a}.id AND m2.user_id = ${me})`
      : `EXISTS (SELECT 1 FROM opportunities o2 JOIN opportunity_members m2 ON m2.opportunity_id = o2.id WHERE o2.primary_contact_id = ${a}.id AND m2.user_id = ${me})`;
  if (user.role === "manager")
    return `(${base} AND (${a}.team_id = ${team} OR ${a}.owner_id = ${me} OR ${a}.visibility = 'org' OR ${onMyDeal}))`;
  return `(${base} AND (${a}.owner_id = ${me} OR (${a}.visibility = 'team' AND ${a}.team_id = ${team}) OR ${a}.visibility = 'org' OR ${onMyDeal}))`;
}

type Owned = { owner_id: string | null; team_id: string | null; visibility?: string };

/** Write access, checked after loading the row. Deal members are passed for opportunities. */
export function canEdit(user: User, entity: Entity, row: Owned, members: string[] = []): boolean {
  if (user.role === "admin") return true;
  const sameTeam = !!user.team_id && row.team_id === user.team_id;
  switch (entity) {
    case "lead":
      if (user.role === "marketing") return true;
      if (user.role === "manager") return sameTeam || row.owner_id === null || row.owner_id === user.id;
      if (user.role === "rep") return row.owner_id === user.id || sameTeam;
      return false;
    case "opportunity":
      if (user.role === "manager") return sameTeam || members.includes(user.id);
      if (user.role === "rep") return row.owner_id === user.id || members.includes(user.id);
      return false;
    default:
      if (user.role === "manager") return sameTeam || row.owner_id === user.id;
      if (user.role === "rep") return row.owner_id === user.id || (sameTeam && row.visibility !== "private");
      return false;
  }
}

export function assertCanEdit(user: User, entity: Entity, row: Owned, members: string[] = []) {
  if (!canEdit(user, entity, row, members)) throw forbidden(`You can't change this ${entity}`);
}

export function maskPhone(phone: string | null) {
  if (!phone) return phone;
  const digits = phone.replace(/\D/g, "");
  return `•••• ${digits.slice(-4)}`;
}

/** Field-level restrictions applied to rows before they leave the API. */
export function redact<T extends Record<string, unknown>>(user: User, entity: Entity, row: T): T {
  const out: Record<string, unknown> = { ...row };
  if (entity === "opportunity" && user.role === "support") {
    out.amount = null;
    out.amount_hidden = true;
  }
  if (entity === "contact" && user.role === "marketing" && "phone" in out) {
    out.phone = maskPhone(out.phone as string | null);
    out.phone_masked = true;
  }
  delete out.email_key;
  delete out.phone_key;
  delete out.domain_key;
  return out as T;
}
