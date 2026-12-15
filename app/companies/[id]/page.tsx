"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import Modal from "@/components/Modal";
import NewDealForm from "@/components/deals/NewDealForm";
import Timeline, { LogActivity } from "@/components/Timeline";
import { ErrorBox, Loading, Notice, PageHead, Section, StageDot, Tag } from "@/components/ui";
import { money, post, useApi, useCurrentUser } from "@/lib/client";
import type { Activity } from "@/lib/types";

type Detail = {
  id: number; name: string; domain: string | null; industry: string | null; employees: number | null; visibility: string; owner_id: string; team_id: string;
  contacts: { id: number; first_name: string; last_name: string; title: string | null; role: string; is_primary: boolean; email: string | null }[];
  opportunities: { id: number; name: string; amount: number | null; amount_hidden?: boolean; close_date: string | null; stage_name: string; stage_kind: string }[];
  activities: Activity[];
};

export default function CompanyPage() {
  const { id } = useParams<{ id: string }>();
  const me = useCurrentUser();
  const router = useRouter();
  const { data: c, error, reload } = useApi<Detail>(`/api/companies/${id}`);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  if (error) return <div className="page"><ErrorBox message={error} retry={reload} /></div>;
  if (!c) return <div className="page"><Loading /></div>;
  const sales = !!me && ["rep", "manager", "admin"].includes(me.role);

  async function remove() {
    try {
      await post(`/api/companies/${c!.id}`, undefined, "DELETE");
      router.push("/companies");
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    }
  }

  return (
    <div className="page">
      <nav aria-label="Breadcrumb" className="text-sm text-mute mb-3"><Link href="/companies" className="hover:underline">Companies</Link> / {c.name}</nav>
      <PageHead title={c.name} sub={[c.domain, c.industry, c.employees ? `${c.employees.toLocaleString("en-US")} employees` : null].filter(Boolean).join(", ")}
        actions={sales ? <><button className="btn-danger" onClick={remove}>Delete</button><button className="btn" onClick={() => setCreating(true)}>New deal</button></> : undefined} />
      {notice && <div className="mb-4"><Notice kind={notice.kind}>{notice.text}</Notice></div>}
      <div className="grid lg:grid-cols-[1fr_360px] gap-8">
        <div className="space-y-8 min-w-0">
          {me?.role !== "marketing" && (
            <Section title="Deals">
              {c.opportunities.length ? (
                <table className="table"><tbody>{c.opportunities.map((o) => (
                  <tr key={o.id}><td><Link href={`/deals/${o.id}`} className="hover:underline">{o.name}</Link></td><td><span className="inline-flex items-center gap-2"><StageDot name={o.stage_name} />{o.stage_name}</span></td><td className="text-right figure">{o.amount_hidden ? "hidden" : money(o.amount)}</td></tr>
                ))}</tbody></table>
              ) : <p className="text-sm text-mute">No deals you can see.</p>}
            </Section>
          )}
          {me?.role !== "marketing" && (
            <Section title="Activity">
              {me?.role !== "support" && <LogActivity links={{ company_id: c.id }} kinds={["call", "email", "meeting", "note", "task"]} onSaved={reload} />}
              {me?.role === "support" && <LogActivity links={{ company_id: c.id }} kinds={["call", "note"]} onSaved={reload} />}
              <Timeline items={c.activities} onChange={reload} />
            </Section>
          )}
        </div>
        <Section title="People">
          <ul className="panel divide-y divide-line text-sm">
            {c.contacts.map((p) => (
              <li key={p.id} className="px-4 py-2.5">
                <Link href={`/contacts/${p.id}`} className="hover:underline">{p.first_name} {p.last_name}</Link> {!p.is_primary && <Tag>also works elsewhere</Tag>}
                <div className="text-xs text-mute">{[p.title, p.role].filter(Boolean).join(", ")}</div>
              </li>
            ))}
            {!c.contacts.length && <li className="px-4 py-3 text-mute">No contacts you can see.</li>}
          </ul>
        </Section>
      </div>
      <Modal open={creating} title={`New deal with ${c.name}`} onClose={() => setCreating(false)} wide>
        <NewDealForm companyId={c.id} onCreated={(dealId) => router.push(`/deals/${dealId}`)} />
      </Modal>
    </div>
  );
}
