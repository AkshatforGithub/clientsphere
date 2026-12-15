import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasDb, rejects, resetDb, url, users } from "./helpers";

describe.skipIf(!hasDb)("core CRM: access, relationships, pipeline", async () => {
  const { pool } = await import("@/lib/db");
  const opps = await import("@/lib/services/opportunities");
  const contacts = await import("@/lib/services/contacts");
  const companies = await import("@/lib/services/companies");
  const leads = await import("@/lib/services/leads");

  beforeAll(resetDb, 60000);
  afterAll(() => pool.end());

  const names = async (u: (typeof users)[keyof typeof users]) =>
    ((await opps.listOpportunities(u, url("/?limit=100"))).items as { name: string }[]).map((o) => o.name);

  it("scopes deals by team, membership and privacy", async () => {
    const riya = await names(users.riya);
    expect(riya).toContain("SSO + audit add-on");
    expect(riya).not.toContain("Clinic network"); // other team
    expect(riya).not.toContain("Advisory retainer"); // private, other team

    const jon = await names(users.jon);
    expect(jon).toContain("SSO + audit add-on"); // collaborator from another team
    expect(jon).not.toContain("Expansion seats");
    expect(jon).toContain("Advisory retainer");

    const maya = await names(users.maya);
    expect(maya).not.toContain("Advisory retainer");
    expect((await names(users.dana)).length).toBe(14);
  });

  it("a cross-team collaborator sees the deal's company and contact but not the rest of that team", async () => {
    await companies.getCompany(users.jon, 5); // Kestrel Bank via the SSO deal
    await contacts.getContact(users.jon, 3); // Elena, primary contact on that deal
    await rejects(companies.getCompany(users.jon, 7), 404); // Pinecrest: enterprise only
  });

  it("hides amounts from support and masks phones for marketing", async () => {
    const list = await opps.listOpportunities(users.sam, url("/"));
    expect((list.items[0] as { amount: unknown }).amount).toBeNull();
    const c = await contacts.getContact(users.nina, 1);
    expect((c as Record<string, unknown>).phone).toMatch(/^•••• \d{4}$/);
    await rejects(opps.listOpportunities(users.nina, url("/")), 403);
  });

  it("blocks writes outside your rights", async () => {
    await rejects(contacts.updateContact(users.sam, 1, { title: "x" }), 403);
    await rejects(opps.updateOpportunity(users.arjun, 7, { version: 1, amount: 1 }), 403); // not a member
    await rejects(leads.listLeads(users.sam, url("/")), 403);
  });

  it("rejects a stale version with 409", async () => {
    const o = await opps.getOpportunity(users.riya, 1);
    await opps.moveStage(users.riya, 1, { stage_id: 2, version: o.version });
    await rejects(opps.moveStage(users.arjun, 1, { stage_id: 3, version: o.version }), 409, "STALE_VERSION");
    await rejects(opps.updateOpportunity(users.riya, 1, { version: o.version, amount: 5 }), 409, "STALE_VERSION");
  });

  it("enforces stage rules", async () => {
    const o = await opps.getOpportunity(users.riya, 3);
    await rejects(opps.moveStage(users.riya, 3, { stage_id: 6, version: o.version }), 409, "INVALID_TRANSITION"); // lost w/o reason
    const won = await opps.getOpportunity(users.riya, 9);
    await rejects(opps.moveStage(users.riya, 9, { stage_id: 1, version: won.version }), 409, "INVALID_TRANSITION"); // rep reopen
    const reopened = await opps.moveStage(users.maya, 9, { stage_id: 4, version: won.version });
    expect(reopened.stage_name).toBe("Negotiation");
  });

  it("keeps relationships consistent", async () => {
    // Elena works with two companies
    const elena = await contacts.getContact(users.riya, 3);
    expect(elena.companies.map((c: { name: string }) => c.name).sort()).toEqual(["Brightline Health", "Kestrel Bank"]);
    // can't unlink her from Kestrel while she's main contact on an open Kestrel deal
    await rejects(contacts.unlinkCompany(users.riya, 3, 5), 409, "PRIMARY_ON_OPEN_DEAL");
    await rejects(contacts.deleteContact(users.riya, 3), 409, "PRIMARY_ON_OPEN_DEAL");
    await rejects(companies.deleteCompany(users.riya, 5), 409, "HAS_OPEN_DEALS");
    // main contact must belong to the deal's company
    await rejects(opps.createOpportunity(users.riya, { name: "x", company_id: 1, primary_contact_id: 1 }), 400);
    // making a link primary demotes the old primary
    await contacts.linkCompany(users.riya, 10, { company_id: 5, is_primary: true });
    const { rows } = await pool.query("SELECT company_id FROM contact_companies WHERE contact_id = 10 AND is_primary");
    expect(rows).toEqual([{ company_id: 5 }]);
  });

  it("refuses duplicate contacts and companies", async () => {
    await rejects(contacts.createContact(users.riya, { first_name: "T", email: " TOM.BECKER@northwind.example " }), 409, "DUPLICATE_CONTACT");
    await rejects(companies.createCompany(users.riya, { name: "NW", domain: "https://www.Northwind.example/" }), 409, "DUPLICATE_COMPANY");
    await rejects(contacts.createContact(users.riya, { first_name: "T", email: "not-an-email" }), 400);
  });

  it("converts a lead into contact, company and deal in one go, once", async () => {
    const r = await leads.convertLead(users.riya, 1, { opportunity: { name: "Altus core banking", amount: 80000 } });
    expect(r.contact_id && r.company_id && r.opportunity_id).toBeTruthy();
    const opp = await opps.getOpportunity(users.riya, r.opportunity_id!);
    expect(opp.company_name).toBe("Altus Bank");
    expect(opp.primary_contact_id).toBe(r.contact_id);
    await rejects(leads.convertLead(users.riya, 1, {}), 409, "ALREADY_CONVERTED");
  });

  it("reuses the existing company when the lead's domain matches", async () => {
    const r = await leads.convertLead(users.riya, 8, {}); // Mei Lin @harborco.example
    expect(r.company_id).toBe(3);
  });

  it("lead email can't duplicate an existing contact", async () => {
    await rejects(leads.createLead(users.nina, { first_name: "Tom", email: "tom.becker@northwind.example" }), 409, "EXISTING_CONTACT");
  });
});
