"use client";
import Link from "next/link";
import { useState } from "react";
import { Avatar, Empty, ErrorBox, Loading, PageHead, RecordLink, Score, Section, StageDot, Tag, statusTone } from "@/components/ui";
import { isOverdue, money, post, relTime, shortDate, useApi, useCurrentUser, type DemoUser } from "@/lib/client";
import type { Deal, Lead, Task } from "@/lib/types";

function TaskList({ tasks, reload, showOwner = false }: { tasks: Task[]; reload: () => void; showOwner?: boolean }) {
  const [busy, setBusy] = useState<number | null>(null);
  if (!tasks.length) return <Empty title="No open tasks">You’re all caught up.</Empty>;
  async function done(id: number) {
    setBusy(id);
    await post(`/api/activities/${id}`, { done: true }, "PATCH").catch(() => null);
    setBusy(null);
    reload();
  }
  return (
    <ul className="panel divide-y divide-dashed divide-line">
      {tasks.map((t) => (
        <li key={t.id} className="px-4 py-3 flex gap-3 items-start">
          <input type="checkbox" aria-label={`Mark "${t.subject}" done`} className="mt-1 accent-navy w-4 h-4" disabled={busy === t.id} onChange={() => done(t.id)} />
          <div className="min-w-0 flex-1">
            <div className="text-[14px]">{t.subject}</div>
            <div className={`text-xs ${isOverdue(t.due_at) ? "text-rose" : "text-mute"}`}>
              {isOverdue(t.due_at) ? `Overdue, due ${relTime(t.due_at)}` : `Due ${relTime(t.due_at)}`}
              {t.opportunity_name && <>, <Link className="underline underline-offset-2" href={`/deals/${t.opportunity_id}`}>{t.opportunity_name}</Link></>}
              {!t.opportunity_name && t.company_name && <>, {t.company_name}</>}
              {showOwner && <>, {t.owner_name}</>}
              {t.source !== "user" && <>, from {t.source}</>}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function DealRows({ deals }: { deals: Deal[] }) {
  if (!deals.length) return <Empty title="No open deals">Deals you own or join show up here.</Empty>;
  return (
    <table className="table">
      <tbody>
        {deals.map((d) => (
          <tr key={d.id}>
            <td>
              <RecordLink href={`/deals/${d.id}`}>{d.name}</RecordLink>
              <div className="text-xs text-mute">{d.company_name}{d.close_date ? `, closes ${shortDate(d.close_date)}` : ""}</div>
            </td>
            <td className="whitespace-nowrap"><span className="inline-flex items-center gap-2"><StageDot name={d.stage_name} />{d.stage_name}</span></td>
            <td className="text-right figure">{money(d.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RepHome() {
  const tasks = useApi<{ items: Task[] }>("/api/tasks");
  const deals = useApi<{ items: Deal[] }>("/api/opportunities?scope=mine&status=open");
  const leads = useApi<{ items: Lead[] }>("/api/leads?mine=1&limit=5");
  return (
    <div className="grid lg:grid-cols-[1fr_340px] gap-8">
      <div className="space-y-8">
        <Section title="My open deals" aside={<Link className="btn-quiet" href="/deals">Pipeline</Link>}>
          {deals.error ? <ErrorBox message={deals.error} /> : deals.data ? <DealRows deals={deals.data.items} /> : <Loading />}
        </Section>
        <Section title="My leads" aside={<Link className="btn-quiet" href="/leads">All leads</Link>}>
          {leads.data ? <LeadRows leads={leads.data.items} /> : <Loading />}
        </Section>
      </div>
      <Section title="Today's follow-ups">
        {tasks.data ? <TaskList tasks={tasks.data.items} reload={tasks.reload} /> : <Loading />}
      </Section>
    </div>
  );
}

function LeadRows({ leads }: { leads: Lead[] }) {
  if (!leads.length) return <Empty title="No leads here" />;
  return (
    <table className="table">
      <tbody>
        {leads.map((l) => (
          <tr key={l.id}>
            <td><RecordLink href={`/leads/${l.id}`}>{l.first_name} {l.last_name}</RecordLink><div className="text-xs text-mute">{[l.title, l.company_name].filter(Boolean).join(", ")}</div></td>
            <td><Tag tone={statusTone[l.status]}>{l.status}</Tag></td>
            <td className="text-right"><Score value={l.score} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Forecast = {
  by_owner: { owner_id: string; owner_name: string; open_count: number; open_amount: number; weighted: number; won: number }[];
  months: { month: string; commit: number; best_case: number; weighted: number; won: number }[];
};

/** A deal is stalled when it has sat in its stage for over two weeks. */
function isStalled(since: string) {
  return Date.now() - new Date(since).getTime() > 14 * 86_400_000;
}

function ManagerHome() {
  const f = useApi<Forecast>("/api/analytics/forecast");
  const tasks = useApi<{ items: Task[] }>("/api/tasks?team=1");
  const deals = useApi<{ items: Deal[] }>("/api/opportunities?status=open&limit=100");
  const stalled = (deals.data?.items ?? []).filter((d) => isStalled(d.stage_changed_at));
  const overdue = (tasks.data?.items ?? []).filter((t) => isOverdue(t.due_at));
  return (
    <div className="grid lg:grid-cols-[1fr_340px] gap-8">
      <div className="space-y-8">
        <Section title="Team pipeline by rep" aside={<Link className="btn-quiet" href="/forecast">Forecast</Link>}>
          {f.data ? (
            <table className="table">
              <thead><tr><th>Rep</th><th className="text-right">Open</th><th className="text-right">Pipeline</th><th className="text-right">Weighted</th><th className="text-right">Won (180d)</th></tr></thead>
              <tbody>
                {f.data.by_owner.map((o) => (
                  <tr key={o.owner_id}>
                    <td><span className="inline-flex items-center gap-2"><Avatar name={o.owner_name} />{o.owner_name}</span></td>
                    <td className="text-right figure">{o.open_count}</td>
                    <td className="text-right figure">{money(o.open_amount)}</td>
                    <td className="text-right figure">{money(o.weighted)}</td>
                    <td className="text-right figure">{o.won}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : f.error ? <ErrorBox message={f.error} /> : <Loading />}
        </Section>
        <Section title="Stalled deals" aside="No stage change in 14 days">
          {deals.data ? <DealRows deals={stalled} /> : <Loading />}
        </Section>
      </div>
      <Section title="Team tasks overdue" aside={`${overdue.length}`}>
        {tasks.data ? <TaskList tasks={overdue} reload={tasks.reload} showOwner /> : <Loading />}
      </Section>
    </div>
  );
}

type LeadStats = { by_source: { source: string; n: number; avg_score: number; converted: number }[]; priority: Lead[] };
type ImportJob = { id: number; filename: string; status: string; total: number; created_count: number; created_at: string };

function MarketingHome() {
  const s = useApi<LeadStats>("/api/analytics/leads");
  const imports = useApi<{ items: ImportJob[] }>("/api/imports");
  return (
    <div className="grid lg:grid-cols-[1fr_340px] gap-8">
      <div className="space-y-8">
        <Section title="Priority leads" aside="Highest score first">
          {s.data ? <LeadRows leads={s.data.priority} /> : <Loading />}
        </Section>
        <Section title="Leads by source">
          {s.data && (
            <table className="table">
              <thead><tr><th>Source</th><th className="text-right">Leads</th><th className="text-right">Avg score</th><th className="text-right">Converted</th></tr></thead>
              <tbody>{s.data.by_source.map((r) => (
                <tr key={r.source}><td className="capitalize">{r.source}</td><td className="text-right figure">{r.n}</td><td className="text-right"><Score value={r.avg_score} /></td><td className="text-right figure">{r.converted}</td></tr>
              ))}</tbody>
            </table>
          )}
        </Section>
      </div>
      <Section title="Recent imports" aside={<Link className="btn-quiet" href="/imports">Import a file</Link>}>
        {imports.data && imports.data.items.length === 0 && <Empty title="No imports yet">Upload a CSV of leads to get started.</Empty>}
        <ul className="panel divide-y divide-line">
          {imports.data?.items.slice(0, 6).map((j) => (
            <li key={j.id} className="px-4 py-3 text-sm">
              <Link href={`/imports?job=${j.id}`} className="hover:underline">{j.filename}</Link>
              <div className="text-xs text-mute">{j.status === "committed" ? `${j.created_count} leads created` : `${j.total} rows waiting for review`}, {relTime(j.created_at)}</div>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

type Contact = { id: number; first_name: string; last_name: string; email: string | null; phone: string | null; title: string | null; companies: { id: number; name: string }[] };

function SupportHome() {
  const [q, setQ] = useState("");
  const list = useApi<{ items: Contact[] }>(`/api/contacts?limit=12&q=${encodeURIComponent(q)}`);
  return (
    <div className="max-w-3xl">
      <label className="field mb-4">
        Find a customer by name, email or phone
        <input className="input h-11 text-base" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Priya, @northwind, 0101" autoFocus />
      </label>
      {list.data ? (
        list.data.items.length ? (
          <table className="table">
            <tbody>
              {list.data.items.map((c) => (
                <tr key={c.id}>
                  <td><RecordLink href={`/contacts/${c.id}`}>{c.first_name} {c.last_name}</RecordLink><div className="text-xs text-mute">{c.title}</div></td>
                  <td className="text-mute">{c.companies.map((x) => x.name).join(", ")}</td>
                  <td className="figure text-xs">{c.phone}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No one matches">Try part of a name, an email domain or the last digits of a phone number.</Empty>
      ) : <Loading />}
    </div>
  );
}

type Run = { id: number; rule_name: string; status: string; last_error: string | null; entity_type: string; entity_id: number; created_at: string };
type Integrations = { providers: { provider: string; status: string; events_24h: number; needs_attention: number }[] };
type AuditRow = { id: number; actor_name: string | null; action: string; entity: string; entity_id: string; created_at: string };
type AiStats = { requests: number; fallbacks: number; avg_latency_ms: number; thumbs_up: number; thumbs_down: number; mode: string; prompt_version: string; enabled: boolean };

function AdminHome() {
  const runs = useApi<{ items: Run[] }>("/api/automations/runs?status=failed&limit=5");
  const integ = useApi<Integrations>("/api/integrations");
  const audit = useApi<{ items: AuditRow[] }>("/api/audit?limit=8");
  const ai = useApi<AiStats>("/api/assistant/stats");
  return (
    <div className="grid lg:grid-cols-2 gap-8">
      <Section title="Failed automation runs" aside={<Link className="btn-quiet" href="/automations">Automations</Link>}>
        {runs.data ? (runs.data.items.length ? (
          <ul className="panel divide-y divide-line">{runs.data.items.map((r) => (
            <li key={r.id} className="px-4 py-3 text-sm"><b className="font-medium">{r.rule_name}</b> on {r.entity_type} #{r.entity_id}<div className="text-xs text-rose">{r.last_error}</div></li>
          ))}</ul>
        ) : <Empty title="No failed runs">Every automation finished or is scheduled.</Empty>) : <Loading />}
      </Section>
      <Section title="Integrations" aside={<Link className="btn-quiet" href="/integrations">Details</Link>}>
        {integ.data ? (
          <table className="table"><tbody>{integ.data.providers.map((p) => (
            <tr key={p.provider}><td className="capitalize">{p.provider.replace("_", " ")}</td><td><Tag tone={p.status === "connected" ? "green" : "red"}>{p.status}</Tag></td><td className="text-right figure text-xs">{p.events_24h} events today</td></tr>
          ))}</tbody></table>
        ) : <Loading />}
      </Section>
      <Section title="Deal assistant, last 7 days">
        {ai.data ? (
          <div className="panel px-5 py-4 grid grid-cols-3 gap-4 text-sm">
            <div><div className="text-mute text-xs">Requests</div><div className="figure text-xl">{ai.data.requests}</div></div>
            <div><div className="text-mute text-xs">Fallbacks</div><div className="figure text-xl">{ai.data.fallbacks}</div></div>
            <div><div className="text-mute text-xs">Avg latency</div><div className="figure text-xl">{ai.data.avg_latency_ms} ms</div></div>
            <div className="col-span-3 text-xs text-mute">Mode: {ai.data.enabled ? ai.data.mode : "off"}, prompt {ai.data.prompt_version}, feedback {ai.data.thumbs_up} up / {ai.data.thumbs_down} down</div>
          </div>
        ) : <Loading />}
      </Section>
      <Section title="Recent activity in the audit log" aside={<Link className="btn-quiet" href="/audit">Audit log</Link>}>
        {audit.data ? (
          <ul className="panel divide-y divide-line text-sm">{audit.data.items.map((a) => (
            <li key={a.id} className="px-4 py-2.5 flex justify-between gap-3"><span><b className="font-medium">{a.actor_name ?? "System"}</b> {a.action} {a.entity} #{a.entity_id}</span><span className="text-xs text-mute whitespace-nowrap">{relTime(a.created_at)}</span></li>
          ))}</ul>
        ) : <Loading />}
      </Section>
    </div>
  );
}

const GREETING: Record<string, (u: DemoUser) => string> = {
  rep: () => "Your deals, leads and follow-ups for today.",
  manager: (u) => `How the ${u.team_name ?? "team"} pipeline is moving.`,
  marketing: () => "The lead queue, where leads come from, and recent imports.",
  support: () => "Look up a customer and see their companies and history.",
  admin: () => "System health: automations, integrations, assistant and audit.",
};

export default function Home() {
  const user = useCurrentUser();
  if (!user) return null;
  const hour = new Date().getHours();
  return (
    <div className="page">
      <PageHead title={`Good ${hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}, ${user.name.split(" ")[0]}`} sub={GREETING[user.role](user)} />
      {user.role === "rep" && <RepHome />}
      {user.role === "manager" && <ManagerHome />}
      {user.role === "marketing" && <MarketingHome />}
      {user.role === "support" && <SupportHome />}
      {user.role === "admin" && <AdminHome />}
    </div>
  );
}
