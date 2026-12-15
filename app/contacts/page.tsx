"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Modal from "@/components/Modal";
import { Empty, ErrorBox, Loading, Notice, PageHead, Pager, Tag } from "@/components/ui";
import { post, useApi, useCurrentUser } from "@/lib/client";
import type { Page } from "@/lib/types";

type Contact = {
  id: number; first_name: string; last_name: string; email: string | null; phone: string | null; phone_masked?: boolean; title: string | null;
  owner_name: string; visibility: string; consent_email: boolean; companies: { id: number; name: string; role: string; is_primary: boolean }[];
};

function NewContactForm({ onCreated }: { onCreated: (id: number) => void }) {
  const companies = useApi<{ items: { id: number; name: string }[] }>("/api/companies?limit=100");
  const [err, setErr] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const c = await post<{ id: number }>("/api/contacts", {
        first_name: f.get("first_name"), last_name: f.get("last_name"), email: f.get("email") || null, phone: f.get("phone") || null,
        title: f.get("title") || null, consent_email: f.get("consent") === "on", visibility: f.get("visibility"),
        ...(f.get("company_id") ? { company_id: Number(f.get("company_id")), company_role: f.get("company_role") } : {}),
      });
      onCreated(c.id);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="field">First name<input name="first_name" className="input" required /></label>
        <label className="field">Last name<input name="last_name" className="input" /></label>
        <label className="field">Email<input name="email" type="email" className="input" /></label>
        <label className="field">Phone<input name="phone" className="input" /></label>
        <label className="field">Job title<input name="title" className="input" /></label>
        <label className="field">Who can see it<select name="visibility" className="input" defaultValue="team"><option value="team">My team</option><option value="private">Only me</option><option value="org">Everyone</option></select></label>
        <label className="field">Company<select name="company_id" className="input"><option value="">None</option>{companies.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="field">Role there<input name="company_role" className="input" placeholder="e.g. Decision maker" /></label>
      </div>
      <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" name="consent" className="accent-navy" />They agreed to receive email</label>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="flex justify-end"><button className="btn">Create contact</button></div>
    </form>
  );
}

export default function Contacts() {
  const me = useCurrentUser();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const { data, error, reload } = useApi<Page<Contact>>(`/api/contacts?page=${page}&q=${encodeURIComponent(q)}`);
  const canCreate = me && ["rep", "manager", "admin"].includes(me.role);
  return (
    <div className="page">
      <PageHead title="Contacts" sub="People can work with more than one company." actions={canCreate ? <button className="btn" onClick={() => setCreating(true)}>New contact</button> : undefined} />
      <input aria-label="Search contacts" className="input w-72 mb-4" placeholder="Search name, email or phone" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
      {error ? <ErrorBox message={error} retry={reload} /> : !data ? <Loading /> : data.items.length === 0 ? <Empty title="No contacts match" /> : (
        <>
          <div className="overflow-x-auto">
            <table className="table min-w-[720px]">
              <thead><tr><th>Name</th><th>Companies</th><th>Email</th><th>Phone</th><th>Owner</th></tr></thead>
              <tbody>{data.items.map((c) => (
                <tr key={c.id}>
                  <td><Link className="font-medium hover:underline" href={`/contacts/${c.id}`}>{c.first_name} {c.last_name}</Link>{c.visibility === "private" && <span className="ml-2"><Tag tone="navy">private</Tag></span>}<div className="text-xs text-mute">{c.title}</div></td>
                  <td>{c.companies.map((x) => <div key={x.id}><Link href={`/companies/${x.id}`} className="hover:underline">{x.name}</Link>{x.is_primary && c.companies.length > 1 && <span className="text-xs text-mute"> (primary)</span>}</div>)}</td>
                  <td className="text-mute">{c.email}{c.email && !c.consent_email && <div className="text-xs">no email consent</div>}</td>
                  <td className="figure text-xs" title={c.phone_masked ? "Masked for your role" : undefined}>{c.phone}</td>
                  <td className="text-mute">{c.owner_name}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <Pager page={data.page} pages={data.pages} onPage={setPage} />
        </>
      )}
      <Modal open={creating} title="New contact" onClose={() => setCreating(false)} wide><NewContactForm onCreated={(id) => router.push(`/contacts/${id}`)} /></Modal>
    </div>
  );
}
