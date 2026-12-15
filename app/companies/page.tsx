"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Modal from "@/components/Modal";
import { Empty, ErrorBox, Loading, Notice, PageHead, Pager, Tag } from "@/components/ui";
import { post, useApi, useCurrentUser } from "@/lib/client";
import type { Page } from "@/lib/types";

type Company = { id: number; name: string; domain: string | null; industry: string | null; employees: number | null; owner_name: string; visibility: string; contact_count: number; open_deals: number };

export default function Companies() {
  const me = useCurrentUser();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState("");
  const { data, error, reload } = useApi<Page<Company>>(`/api/companies?page=${page}&q=${encodeURIComponent(q)}`);
  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const c = await post<{ id: number }>("/api/companies", { name: f.get("name"), domain: f.get("domain") || null, industry: f.get("industry") || null, employees: f.get("employees") ? Number(f.get("employees")) : null, visibility: f.get("visibility") });
      router.push(`/companies/${c.id}`);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }
  return (
    <div className="page">
      <PageHead title="Companies" actions={me && ["rep", "manager", "admin"].includes(me.role) ? <button className="btn" onClick={() => setCreating(true)}>New company</button> : undefined} />
      <input aria-label="Search companies" className="input w-72 mb-4" placeholder="Search name or domain" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
      {error ? <ErrorBox message={error} retry={reload} /> : !data ? <Loading /> : data.items.length === 0 ? <Empty title="No companies match" /> : (
        <>
          <div className="overflow-x-auto">
            <table className="table min-w-[640px]">
              <thead><tr><th>Company</th><th>Industry</th><th className="text-right">Employees</th><th className="text-right">Contacts</th><th className="text-right">Open deals</th><th>Owner</th></tr></thead>
              <tbody>{data.items.map((c) => (
                <tr key={c.id}>
                  <td><Link href={`/companies/${c.id}`} className="font-medium hover:underline">{c.name}</Link>{c.visibility === "private" && <span className="ml-2"><Tag tone="navy">private</Tag></span>}<div className="text-xs text-mute">{c.domain}</div></td>
                  <td className="text-mute">{c.industry}</td>
                  <td className="text-right figure">{c.employees?.toLocaleString("en-US")}</td>
                  <td className="text-right figure">{c.contact_count}</td>
                  <td className="text-right figure">{c.open_deals}</td>
                  <td className="text-mute">{c.owner_name}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <Pager page={data.page} pages={data.pages} onPage={setPage} />
        </>
      )}
      <Modal open={creating} title="New company" onClose={() => setCreating(false)}>
        <form onSubmit={create} className="grid gap-3">
          <label className="field">Name<input name="name" className="input" required /></label>
          <label className="field">Website domain<input name="domain" className="input" placeholder="example.com" /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="field">Industry<input name="industry" className="input" /></label>
            <label className="field">Employees<input name="employees" type="number" min={0} className="input figure" /></label>
          </div>
          <label className="field">Who can see it<select name="visibility" className="input" defaultValue="team"><option value="team">My team</option><option value="private">Only me</option><option value="org">Everyone</option></select></label>
          <p className="text-xs text-mute">One company per domain: a second company with the same domain is refused.</p>
          {err && <Notice kind="error">{err}</Notice>}
          <div className="flex justify-end"><button className="btn">Create company</button></div>
        </form>
      </Modal>
    </div>
  );
}
