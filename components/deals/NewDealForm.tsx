"use client";
import { useState } from "react";
import { Notice } from "@/components/ui";
import { post, useApi, useCurrentUser } from "@/lib/client";

type Company = { id: number; name: string };
type Contact = { id: number; first_name: string; last_name: string };
type User = { id: string; name: string; role: string; team_name: string | null };

export default function NewDealForm({ onCreated, companyId }: { onCreated: (id: number) => void; companyId?: number }) {
  const me = useCurrentUser();
  const companies = useApi<{ items: Company[] }>("/api/companies?limit=100");
  const users = useApi<{ items: User[] }>("/api/users");
  const [company, setCompany] = useState<number | "">(companyId ?? "");
  const contacts = useApi<{ items: Contact[] }>(company ? `/api/contacts?company_id=${company}&limit=100` : null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      const deal = await post<{ id: number }>("/api/opportunities", {
        name: f.get("name"),
        company_id: Number(f.get("company_id")),
        primary_contact_id: f.get("contact_id") ? Number(f.get("contact_id")) : null,
        amount: Number(f.get("amount") || 0),
        close_date: f.get("close_date") || null,
        visibility: f.get("visibility"),
        members: f.getAll("members"),
      });
      onCreated(deal.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const colleagues = (users.data?.items ?? []).filter((u) => ["rep", "manager"].includes(u.role) && u.id !== me?.id);
  return (
    <form onSubmit={submit} className="grid gap-3">
      <label className="field">Deal name<input name="name" className="input" required maxLength={200} placeholder="e.g. Warehouse rollout" /></label>
      <label className="field">Company
        <select name="company_id" className="input" required value={company} onChange={(e) => setCompany(e.target.value ? Number(e.target.value) : "")}>
          <option value="">Choose a company</option>
          {companies.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label className="field">Main contact
        <select name="contact_id" className="input" disabled={!company}>
          <option value="">None yet</option>
          {contacts.data?.items.map((c) => <option key={c.id} value={c.id}>{c.first_name} {c.last_name}</option>)}
        </select>
        <span className="text-xs">Only people linked to the chosen company are listed.</span>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="field">Amount (USD)<input name="amount" type="number" min={0} step={100} className="input figure" /></label>
        <label className="field">Expected close<input name="close_date" type="date" className="input" /></label>
      </div>
      <label className="field">Who can see it
        <select name="visibility" className="input" defaultValue="team">
          <option value="team">My team</option>
          <option value="private">Only me and collaborators</option>
          <option value="org">Everyone in sales</option>
        </select>
      </label>
      <fieldset className="field">
        <legend className="mb-1">Collaborators</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-ink">
          {colleagues.map((u) => (
            <label key={u.id} className="inline-flex items-center gap-1.5"><input type="checkbox" name="members" value={u.id} className="accent-navy" />{u.name}<span className="text-mute text-xs">{u.team_name}</span></label>
          ))}
        </div>
      </fieldset>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex justify-end"><button className="btn" disabled={busy}>{busy ? "Creating…" : "Create deal"}</button></div>
    </form>
  );
}
