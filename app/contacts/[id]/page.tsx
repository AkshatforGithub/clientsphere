"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import Timeline, { LogActivity } from "@/components/Timeline";
import { ErrorBox, Loading, Notice, PageHead, Section, StageDot, Tag } from "@/components/ui";
import { money, post, useApi, useCurrentUser } from "@/lib/client";
import type { Activity } from "@/lib/types";

type Detail = {
  id: number; first_name: string; last_name: string; email: string | null; phone: string | null; phone_masked?: boolean; title: string | null;
  visibility: string; consent_email: boolean; consent_source: string | null; owner_id: string; team_id: string;
  companies: { id: number; name: string; domain: string | null; role: string; is_primary: boolean }[];
  opportunities: { id: number; name: string; amount: number | null; amount_hidden?: boolean; stage_name: string; company_name: string }[];
  activities: Activity[];
};

export default function ContactPage() {
  const { id } = useParams<{ id: string }>();
  const me = useCurrentUser();
  const { data: c, error, reload } = useApi<Detail>(`/api/contacts/${id}`);
  const companies = useApi<{ items: { id: number; name: string }[] }>("/api/companies?limit=100");
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  if (error) return <div className="page"><ErrorBox message={error} retry={reload} /></div>;
  if (!c) return <div className="page"><Loading /></div>;

  const canEdit = !!me && (me.role === "admin" || (["rep", "manager"].includes(me.role) && (c.owner_id === me.id || c.team_id === me.team_id)));
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setNotice({ kind: "ok", text: ok });
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    }
    reload();
  };
  const linked = new Set(c.companies.map((x) => x.id));

  return (
    <div className="page">
      <nav aria-label="Breadcrumb" className="text-sm text-mute mb-3"><Link href="/contacts" className="hover:underline">Contacts</Link> / {c.first_name} {c.last_name}</nav>
      <PageHead title={`${c.first_name} ${c.last_name}`} sub={c.title ?? undefined} actions={c.visibility === "private" ? <Tag tone="navy">private</Tag> : undefined} />
      {notice && <div className="mb-4"><Notice kind={notice.kind}>{notice.text}</Notice></div>}
      <div className="grid lg:grid-cols-[1fr_360px] gap-8">
        <div className="space-y-8 min-w-0">
          <dl className="panel grid sm:grid-cols-2 gap-x-6 gap-y-3 px-5 py-4 text-sm">
            <div><dt className="text-xs text-mute">Email</dt><dd>{c.email ?? "none"}</dd></div>
            <div><dt className="text-xs text-mute">Phone</dt><dd className="figure">{c.phone ?? "none"}{c.phone_masked && <span className="text-xs text-mute font-sans"> (masked for your role)</span>}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs text-mute">Email consent</dt><dd>{c.consent_email ? <>Opted in{c.consent_source ? `, via ${c.consent_source}` : ""}</> : "Not given. Email sending is blocked."}
              {canEdit && <button className="btn-quiet ml-3 text-xs" onClick={() => run(() => post(`/api/contacts/${c.id}`, { consent_email: !c.consent_email }, "PATCH"), "Consent updated.")}>{c.consent_email ? "Withdraw" : "Record consent"}</button>}</dd></div>
          </dl>
          <Section title="Activity">
            {me?.role !== "marketing" && <LogActivity links={{ contact_id: c.id }} kinds={me?.role === "support" ? ["call", "note"] : ["call", "email", "meeting", "note", "task"]} onSaved={reload} />}
            <Timeline items={c.activities} onChange={reload} />
          </Section>
        </div>
        <div className="space-y-6">
          <Section title="Companies">
            <ul className="panel divide-y divide-line text-sm">
              {c.companies.map((x) => (
                <li key={x.id} className="px-4 py-2.5 flex items-start gap-3">
                  <div className="flex-1">
                    <Link className="hover:underline" href={`/companies/${x.id}`}>{x.name}</Link> {x.is_primary && <Tag tone="green">primary</Tag>}
                    <div className="text-xs text-mute">{x.role || "No role set"}</div>
                  </div>
                  {canEdit && (
                    <div className="flex flex-col items-end gap-0.5">
                      {!x.is_primary && <button className="btn-quiet text-xs" onClick={() => run(() => post(`/api/contacts/${c.id}/companies`, { company_id: x.id, role: x.role, is_primary: true }), `${x.name} is now primary.`)}>Make primary</button>}
                      <button className="btn-quiet text-xs text-rose" onClick={() => run(() => post(`/api/contacts/${c.id}/companies?company_id=${x.id}`, undefined, "DELETE"), `Unlinked from ${x.name}.`)}>Unlink</button>
                    </div>
                  )}
                </li>
              ))}
              {!c.companies.length && <li className="px-4 py-3 text-mute">Not linked to a company.</li>}
            </ul>
            {canEdit && (
              <form className="grid grid-cols-[1fr_auto] gap-2 mt-2" onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                run(() => post(`/api/contacts/${c.id}/companies`, { company_id: Number(f.get("company_id")), role: f.get("role") || "" }), "Company linked.");
              }}>
                <select name="company_id" className="input" required aria-label="Company to link">
                  {(companies.data?.items ?? []).filter((x) => !linked.has(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
                <button className="btn-ghost">Link</button>
                <input name="role" className="input col-span-2" placeholder="Role at that company (optional)" aria-label="Role" />
              </form>
            )}
          </Section>
          {me?.role !== "marketing" && (
            <Section title="Deals as main contact">
              <ul className="panel divide-y divide-line text-sm">
                {c.opportunities.map((o) => (
                  <li key={o.id} className="px-4 py-2.5 flex justify-between gap-3">
                    <span><Link href={`/deals/${o.id}`} className="hover:underline">{o.name}</Link><span className="flex items-center gap-1.5 text-xs text-mute"><StageDot name={o.stage_name} />{o.stage_name}, {o.company_name}</span></span>
                    <span className="figure">{o.amount_hidden ? "hidden" : money(o.amount)}</span>
                  </li>
                ))}
                {!c.opportunities.length && <li className="px-4 py-3 text-mute">None you can see.</li>}
              </ul>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
