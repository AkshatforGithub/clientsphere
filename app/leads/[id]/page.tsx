"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import ScoreFactors from "@/components/ScoreFactors";
import Timeline, { LogActivity } from "@/components/Timeline";
import { ErrorBox, Loading, Notice, PageHead, Section, Tag, statusTone } from "@/components/ui";
import { post, relTime, useApi, useCurrentUser } from "@/lib/client";
import type { Activity, Lead } from "@/lib/types";

type User = { id: string; name: string; role: string; team_name: string | null };

export default function LeadPage() {
  const { id } = useParams<{ id: string }>();
  const me = useCurrentUser();
  const router = useRouter();
  const { data: l, error, reload } = useApi<Lead & { activities: Activity[] }>(`/api/leads/${id}`);
  const users = useApi<{ items: User[] }>("/api/users");
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [withDeal, setWithDeal] = useState(true);

  if (error) return <div className="page"><ErrorBox message={error} retry={reload} /></div>;
  if (!l) return <div className="page"><Loading /></div>;

  async function patch(body: Record<string, unknown>, okText: string) {
    try {
      await post(`/api/leads/${l!.id}`, body, "PATCH");
      setNotice({ kind: "ok", text: okText });
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    }
    reload();
  }

  async function convert(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const r = await post<{ contact_id: number; opportunity_id: number | null }>(`/api/leads/${l!.id}/convert`, withDeal
        ? { opportunity: { name: f.get("deal_name"), amount: Number(f.get("amount") || 0), close_date: f.get("close_date") || null } }
        : {});
      router.push(r.opportunity_id ? `/deals/${r.opportunity_id}` : `/contacts/${r.contact_id}`);
    } catch (err) {
      setNotice({ kind: "error", text: (err as Error).message });
    }
  }

  const converted = l.status === "converted";
  const salesUsers = (users.data?.items ?? []).filter((u) => ["rep", "manager"].includes(u.role));
  const canConvert = me && ["rep", "manager", "admin"].includes(me.role) && !converted && l.status !== "disqualified";

  return (
    <div className="page">
      <nav aria-label="Breadcrumb" className="text-sm text-mute mb-3"><Link href="/leads" className="hover:underline">Leads</Link> / {l.first_name} {l.last_name}</nav>
      <PageHead title={`${l.first_name} ${l.last_name}`} sub={[l.title, l.company_name].filter(Boolean).join(" at ") || "No company yet"}
        actions={<Tag tone={statusTone[l.status]}>{l.status}</Tag>} />
      {notice && <div className="mb-4"><Notice kind={notice.kind}>{notice.text}</Notice></div>}
      {converted && (
        <p className="mb-6 text-sm">Converted to {l.converted_contact_id && <Link className="underline" href={`/contacts/${l.converted_contact_id}`}>a contact</Link>}
          {l.converted_opportunity_id && <> and <Link className="underline" href={`/deals/${l.converted_opportunity_id}`}>a deal</Link></>}.</p>
      )}
      <div className="grid lg:grid-cols-[1fr_360px] gap-8">
        <div className="space-y-8 min-w-0">
          <dl className="panel grid sm:grid-cols-2 gap-x-6 gap-y-3 px-5 py-4 text-sm">
            <div><dt className="text-xs text-mute">Email</dt><dd>{l.email ?? "none"} {l.consent_email ? <Tag tone="green">opted in</Tag> : <Tag>no consent</Tag>}</dd></div>
            <div><dt className="text-xs text-mute">Phone</dt><dd className="figure">{l.phone ?? "none"}</dd></div>
            <div><dt className="text-xs text-mute">Source</dt><dd className="capitalize">{l.source}</dd></div>
            <div><dt className="text-xs text-mute">Added</dt><dd>{relTime(l.created_at)}</dd></div>
          </dl>
          {!converted && (
            <div className="flex flex-wrap gap-4 items-end">
              <label className="field">Status
                <select className="input w-44 capitalize" value={l.status} onChange={(e) => patch({ status: e.target.value }, `Status set to ${e.target.value}.`)}>
                  {["new", "working", "qualified", "disqualified"].map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
              <label className="field">Owner
                <select className="input w-56" value={l.owner_id ?? ""} onChange={(e) => patch({ owner_id: e.target.value || null }, "Owner updated.")}>
                  <option value="">Unassigned</option>
                  {salesUsers.map((u) => <option key={u.id} value={u.id} disabled={me?.role === "rep" && u.id !== me.id}>{u.name} ({u.team_name})</option>)}
                </select>
              </label>
              {me?.role === "rep" && l.owner_id !== me.id && <button className="btn-ghost" onClick={() => patch({ owner_id: me.id }, "This lead is yours now.")}>Take this lead</button>}
            </div>
          )}
          <Section title="Activity">
            {!converted && <LogActivity links={{ lead_id: l.id }} kinds={["call", "email", "note", "task"]} onSaved={reload} />}
            <Timeline items={l.activities} onChange={reload} />
          </Section>
        </div>
        <div className="space-y-6">
          <Section title={`Score ${l.score}`} aside={<Link href="/leads" className="btn-quiet">Ranking</Link>}>
            <div className="panel px-5 py-3"><ScoreFactors factors={l.score_factors} score={l.score} /></div>
          </Section>
          {canConvert && (
            <Section title="Convert">
              <form onSubmit={convert} className="panel px-5 py-4 grid gap-3">
                <p className="text-sm text-mute">Creates a contact, finds or creates the company{withDeal ? ", and opens a deal" : ""}. All in one step: if anything fails, nothing is created.</p>
                <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" className="accent-navy" checked={withDeal} onChange={(e) => setWithDeal(e.target.checked)} />Also open a deal</label>
                {withDeal && (
                  <>
                    <label className="field">Deal name<input name="deal_name" required className="input" defaultValue={`${l.company_name ?? l.last_name} opportunity`} /></label>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="field">Amount<input name="amount" type="number" min={0} className="input figure" /></label>
                      <label className="field">Expected close<input name="close_date" type="date" className="input" /></label>
                    </div>
                  </>
                )}
                <button className="btn">Convert lead</button>
              </form>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
