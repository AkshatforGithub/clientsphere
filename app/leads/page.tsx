"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Modal from "@/components/Modal";
import ScoreFactors from "@/components/ScoreFactors";
import { Empty, ErrorBox, Loading, Notice, PageHead, Pager, Score, Tag, statusTone } from "@/components/ui";
import { post, relTime, useApi, useCurrentUser } from "@/lib/client";
import type { Lead, Page } from "@/lib/types";

const STATUSES = ["", "new", "working", "qualified", "disqualified", "converted"];
const SOURCES = ["manual", "web", "import", "referral", "event"];

type Weights = { senior_title: number; business_email: number; has_phone: number; has_company: number; consent: number; source: Record<string, number> };
const WEIGHT_LABELS: [keyof Omit<Weights, "source">, string][] = [
  ["senior_title", "Senior job title"], ["business_email", "Business email domain"], ["has_phone", "Phone number on file"],
  ["has_company", "Company named"], ["consent", "Opted in to email"],
];

function WeightsForm({ onSaved }: { onSaved: (n: number) => void }) {
  const { data } = useApi<{ weights: Weights }>("/api/scoring");
  const [err, setErr] = useState("");
  if (!data) return <Loading />;
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const n = (k: string) => Number(f.get(k));
    try {
      const r = await post<{ rescored: number }>("/api/scoring", {
        ...Object.fromEntries(WEIGHT_LABELS.map(([k]) => [k, n(k)])),
        source: Object.fromEntries(SOURCES.map((s) => [s, n(`source_${s}`)])),
      }, "PUT");
      onSaved(r.rescored);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }
  return (
    <form onSubmit={save} className="grid gap-3">
      <p className="text-sm text-mute">Points each signal adds. Saving rescores every open lead.</p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        {WEIGHT_LABELS.map(([k, label]) => (
          <label key={k} className="field">{label}<input name={k} type="number" min={0} max={100} required className="input figure" defaultValue={data.weights[k]} /></label>
        ))}
      </div>
      <fieldset className="grid grid-cols-3 gap-x-4 gap-y-2"><legend className="text-sm text-mute mb-1">Lead source</legend>
        {SOURCES.map((s) => (
          <label key={s} className="field capitalize">{s}<input name={`source_${s}`} type="number" min={0} max={100} required className="input figure" defaultValue={data.weights.source[s] ?? 0} /></label>
        ))}
      </fieldset>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="flex justify-end"><button className="btn">Save and rescore</button></div>
    </form>
  );
}

function NewLeadForm({ onCreated }: { onCreated: (id: number) => void }) {
  const [err, setErr] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const l = await post<{ id: number }>("/api/leads", {
        first_name: f.get("first_name"), last_name: f.get("last_name"), email: f.get("email") || null, phone: f.get("phone") || null,
        company_name: f.get("company_name") || null, title: f.get("title") || null, source: f.get("source"), consent_email: f.get("consent") === "on",
      });
      onCreated(l.id);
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
        <label className="field">Company<input name="company_name" className="input" /></label>
        <label className="field">Job title<input name="title" className="input" /></label>
      </div>
      <label className="field">Source<select name="source" className="input capitalize">{SOURCES.map((s) => <option key={s}>{s}</option>)}</select></label>
      <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" name="consent" className="accent-navy" />They agreed to receive email</label>
      <p className="text-xs text-mute">Needs an email or phone. A lead whose email is already a lead or contact is refused as a duplicate.</p>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="flex justify-end"><button className="btn">Create lead</button></div>
    </form>
  );
}

export default function Leads() {
  const me = useCurrentUser();
  const router = useRouter();
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [q, setQ] = useState("");
  const [scope, setScope] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const [modal, setModal] = useState<"new" | "weights" | null>(null);
  const [notice, setNotice] = useState("");
  const qs = new URLSearchParams({ page: String(page), limit: "25", ...(status && { status }), ...(source && { source }), ...(q && { q }), ...(scope && { [scope]: "1" }) });
  const { data, error, reload } = useApi<Page<Lead>>(`/api/leads?${qs}`);
  const canWeights = me && ["marketing", "manager", "admin"].includes(me.role);

  return (
    <div className="page">
      <PageHead title="Leads" sub="Ranked by score. Open a lead to see why it scored that way."
        actions={<>
          {canWeights && <button className="btn-ghost" onClick={() => setModal("weights")}>Scoring weights</button>}
          {me && ["marketing", "manager", "admin"].includes(me.role) && <Link className="btn-ghost" href="/imports">Import CSV</Link>}
          <button className="btn" onClick={() => setModal("new")}>New lead</button>
        </>} />
      {notice && <div className="mb-4"><Notice kind="ok">{notice}</Notice></div>}
      <div className="flex flex-wrap gap-2 mb-4 items-center">
        <div role="tablist" aria-label="Status" className="flex flex-wrap border border-line bg-card">
          {STATUSES.map((s) => (
            <button key={s} role="tab" aria-selected={status === s} onClick={() => { setStatus(s); setPage(1); }}
              className={`px-3 h-8 text-sm capitalize ${status === s ? "bg-navy text-white" : "text-mute hover:text-ink"}`}>{s || "Open"}</button>
          ))}
        </div>
        <select aria-label="Source" className="input w-auto h-8" value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }}>
          <option value="">Any source</option>{SOURCES.map((s) => <option key={s} value={s} className="capitalize">{s}</option>)}
        </select>
        <select aria-label="Owner" className="input w-auto h-8" value={scope} onChange={(e) => { setScope(e.target.value); setPage(1); }}>
          <option value="">Any owner</option><option value="mine">Mine</option><option value="unassigned">Unassigned</option>
        </select>
        <input aria-label="Search leads" className="input w-56 h-8" placeholder="Search name, email, company" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
      </div>
      {error ? <ErrorBox message={error} retry={reload} /> : !data ? <Loading /> : data.items.length === 0 ? (
        <Empty title="No leads match">Clear the filters or add a lead.</Empty>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="table min-w-[720px]">
              <thead><tr><th>Lead</th><th>Source</th><th>Status</th><th>Owner</th><th>Added</th><th className="text-right">Score</th></tr></thead>
              <tbody>
                {data.items.map((l) => (
                  <FragmentRow key={l.id} l={l} open={open === l.id} toggle={() => setOpen(open === l.id ? null : l.id)} />
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} pages={data.pages} onPage={setPage} />
        </>
      )}
      <Modal open={modal === "new"} title="New lead" onClose={() => setModal(null)} wide>
        <NewLeadForm onCreated={(id) => router.push(`/leads/${id}`)} />
      </Modal>
      <Modal open={modal === "weights"} title="Lead scoring weights" onClose={() => setModal(null)} wide>
        <WeightsForm onSaved={(n) => { setModal(null); setNotice(`Saved. ${n} leads rescored.`); reload(); }} />
      </Modal>
    </div>
  );
}

function FragmentRow({ l, open, toggle }: { l: Lead; open: boolean; toggle: () => void }) {
  return (
    <>
      <tr>
        <td><Link href={`/leads/${l.id}`} className="hover:underline font-medium">{l.first_name} {l.last_name}</Link><div className="text-xs text-mute">{[l.title, l.company_name].filter(Boolean).join(", ")}</div></td>
        <td className="capitalize">{l.source}</td>
        <td><Tag tone={statusTone[l.status]}>{l.status}</Tag></td>
        <td className="text-mute">{l.owner_name ?? "Unassigned"}</td>
        <td className="text-mute text-xs whitespace-nowrap">{relTime(l.created_at)}</td>
        <td className="text-right">
          <button onClick={toggle} aria-expanded={open} className="inline-flex items-center gap-1.5 hover:underline" aria-label={`Score ${l.score}, show factors`}>
            <Score value={l.score} /><span className="text-xs text-mute">{open ? "hide" : "why"}</span>
          </button>
        </td>
      </tr>
      {open && <tr><td colSpan={6} className="bg-paper"><div className="max-w-md ml-auto"><ScoreFactors factors={l.score_factors} score={l.score} /></div></td></tr>}
    </>
  );
}
