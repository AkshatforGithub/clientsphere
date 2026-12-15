"use client";
import Link from "next/link";
import { useState } from "react";
import Modal from "@/components/Modal";
import { Empty, ErrorBox, Loading, Notice, PageHead, Pager, Tag } from "@/components/ui";
import { post, relTime, useApi, useCurrentUser } from "@/lib/client";
import type { Page } from "@/lib/types";

type Condition = { field: string; op: string; value: unknown };
type Action =
  | { type: "create_task"; subject: string; due_in_days: number }
  | { type: "assign_owner"; strategy: "round_robin"; team_id: string }
  | { type: "set_field"; field: "status"; value: string }
  | { type: "send_email"; to: "record" | "owner"; subject: string; body: string };
type Rule = { id: number; name: string; trigger: string; conditions: Condition[]; actions: Action[]; delay_minutes: number; enabled: boolean; created_by_name: string; succeeded: number; failed: number; pending: number };
type Run = { id: number; rule_id: number; rule_name: string; event: string; entity_type: string; entity_id: number; depth: number; status: string; attempts: number; max_attempts: number; run_at: string; last_error: string | null; result: string[] | null; created_at: string; finished_at: string | null };

const TRIGGER_LABEL: Record<string, string> = {
  "lead.created": "A lead is created",
  "lead.status_changed": "A lead's status changes",
  "opportunity.stage_changed": "A deal moves stage",
  "task.overdue": "A task becomes overdue",
};
const OP_LABEL: Record<string, string> = { eq: "is", neq: "is not", gt: ">", gte: "≥", lt: "<", lte: "≤", in: "is one of", contains: "contains" };
const RUN_TONE: Record<string, "green" | "red" | "amber" | "grey" | "blue"> = { succeeded: "green", failed: "red", pending: "amber", skipped: "grey", running: "blue" };

function describeAction(a: Action) {
  switch (a.type) {
    case "create_task": return `Create task "${a.subject}" due in ${a.due_in_days} day${a.due_in_days === 1 ? "" : "s"}`;
    case "assign_owner": return `Assign to the next ${a.team_id} rep in turn`;
    case "set_field": return `Set status to ${a.value}`;
    case "send_email": return `Email the ${a.to === "record" ? "lead or contact" : "owner"}: "${a.subject}"`;
  }
}
function delayText(m: number) {
  if (!m) return "right away";
  if (m % 1440 === 0) return `after ${m / 1440} day${m === 1440 ? "" : "s"}`;
  if (m % 60 === 0) return `after ${m / 60} h`;
  return `after ${m} min`;
}
function entityHref(r: Run) {
  return r.entity_type === "lead" ? `/leads/${r.entity_id}` : r.entity_type === "opportunity" ? `/deals/${r.entity_id}` : null;
}

function RuleForm({ onSaved }: { onSaved: () => void }) {
  const [trigger, setTrigger] = useState("lead.created");
  const [actionType, setActionType] = useState<Action["type"]>("create_task");
  const [err, setErr] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const s = (k: string) => String(f.get(k) ?? "").trim();
    const conditions: Condition[] = [];
    if (s("c_field") && s("c_value")) {
      const raw = s("c_value");
      conditions.push({ field: s("c_field"), op: s("c_op"), value: /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw });
    }
    const action: Action =
      actionType === "create_task" ? { type: "create_task", subject: s("a_subject"), due_in_days: Number(s("a_days") || 1) }
      : actionType === "assign_owner" ? { type: "assign_owner", strategy: "round_robin", team_id: s("a_team") }
      : actionType === "set_field" ? { type: "set_field", field: "status", value: s("a_status") }
      : { type: "send_email", to: s("a_to") as "record" | "owner", subject: s("a_subject"), body: s("a_body") };
    try {
      await post("/api/automations", { name: s("name"), trigger, conditions, actions: [action], delay_minutes: Number(s("delay") || 0) * Number(s("unit")) });
      onSaved();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }
  const fields = trigger.startsWith("lead") ? ["source", "score", "status", "title", "company_name"] : trigger === "opportunity.stage_changed" ? ["stage_name", "amount", "probability", "company_name"] : ["subject"];
  return (
    <form onSubmit={submit} className="grid gap-4">
      <label className="field">Rule name<input name="name" className="input" required maxLength={120} placeholder="e.g. Nudge on big proposals" /></label>
      <fieldset className="grid gap-2"><legend className="text-sm font-medium mb-1">When</legend>
        <select className="input" value={trigger} onChange={(e) => setTrigger(e.target.value)} aria-label="Trigger">
          {Object.entries(TRIGGER_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </fieldset>
      <fieldset className="grid gap-2"><legend className="text-sm font-medium mb-1">Only if (optional)</legend>
        <div className="grid grid-cols-[1fr_auto_1fr] gap-2">
          <select name="c_field" className="input" aria-label="Field"><option value="">Any record</option>{fields.map((x) => <option key={x}>{x}</option>)}</select>
          <select name="c_op" className="input w-auto" aria-label="Comparison">{Object.entries(OP_LABEL).filter(([k]) => k !== "in").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <input name="c_value" className="input" aria-label="Value" placeholder="value" />
        </div>
      </fieldset>
      <fieldset className="grid gap-2"><legend className="text-sm font-medium mb-1">Then</legend>
        <select className="input" value={actionType} onChange={(e) => setActionType(e.target.value as Action["type"])} aria-label="Action">
          <option value="create_task">Create a task for the owner</option>
          <option value="send_email">Send an email</option>
          <option value="assign_owner">Assign an owner in turn</option>
          <option value="set_field">Change the lead's status</option>
        </select>
        {actionType === "create_task" && <div className="grid grid-cols-[1fr_120px] gap-2"><input name="a_subject" required className="input" placeholder="Task, e.g. Call {{first_name}}" aria-label="Task" /><input name="a_days" type="number" min={0} max={90} defaultValue={1} className="input" aria-label="Due in days" /></div>}
        {actionType === "send_email" && <>
          <select name="a_to" className="input" aria-label="Recipient"><option value="record">To the lead or contact (needs their consent)</option><option value="owner">To the record's owner</option></select>
          <input name="a_subject" required className="input" placeholder="Subject" aria-label="Subject" />
          <textarea name="a_body" rows={3} className="textarea" placeholder="Message. {{first_name}} and other fields are filled in." aria-label="Message" />
        </>}
        {actionType === "assign_owner" && <select name="a_team" className="input" aria-label="Team"><option value="enterprise">Enterprise team</option><option value="midmarket">Mid-market team</option></select>}
        {actionType === "set_field" && <select name="a_status" className="input" aria-label="Status">{["working", "qualified", "disqualified"].map((x) => <option key={x}>{x}</option>)}</select>}
      </fieldset>
      <fieldset className="grid gap-2"><legend className="text-sm font-medium mb-1">Wait before running</legend>
        <div className="grid grid-cols-2 gap-2">
          <input name="delay" type="number" min={0} defaultValue={0} className="input" aria-label="Delay" />
          <select name="unit" className="input" aria-label="Unit"><option value="1">minutes</option><option value="60">hours</option><option value="1440">days</option></select>
        </div>
      </fieldset>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="flex justify-end"><button className="btn">Create rule</button></div>
    </form>
  );
}

export default function Automations() {
  const me = useCurrentUser();
  const canManage = !!me && ["admin", "manager", "marketing"].includes(me.role);
  const rules = useApi<{ items: Rule[] }>("/api/automations");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const runs = useApi<Page<Run>>(`/api/automations/runs?page=${page}&limit=20${status ? `&status=${status}` : ""}`);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setNotice({ kind: "ok", text: ok });
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    }
    rules.reload();
    runs.reload();
  };

  return (
    <div className="page">
      <PageHead title="Automations" sub="Rules that follow up for you. Each run is logged below, retried on failure, and stops if rules start triggering each other in a loop."
        actions={<>
          <button className="btn-ghost" onClick={() => act(() => post("/api/automations/run-due", {}), "Ran everything that was due.")}>Run due now</button>
          {canManage && <button className="btn" onClick={() => setCreating(true)}>New rule</button>}
        </>} />
      {notice && <div className="mb-4"><Notice kind={notice.kind}>{notice.text}</Notice></div>}

      <h2 className="text-[17px] mb-2">Rules</h2>
      {rules.error ? <ErrorBox message={rules.error} retry={rules.reload} /> : !rules.data ? <Loading /> : (
        <ul className="grid md:grid-cols-2 gap-3 mb-10">
          {rules.data.items.map((r) => (
            <li key={r.id} className={`panel px-5 py-4 ${r.enabled ? "" : "opacity-60"}`}>
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-[16px] leading-snug">{r.name}</h3>
                {canManage ? (
                  <label className="inline-flex items-center gap-2 text-xs text-mute shrink-0 cursor-pointer">
                    <input type="checkbox" role="switch" className="accent-navy" checked={r.enabled}
                      onChange={() => act(() => post(`/api/automations/${r.id}`, { enabled: !r.enabled }, "PATCH"), `${r.name} ${r.enabled ? "paused" : "turned on"}.`)} />
                    {r.enabled ? "On" : "Paused"}
                  </label>
                ) : <Tag tone={r.enabled ? "green" : "grey"}>{r.enabled ? "on" : "paused"}</Tag>}
              </div>
              <dl className="text-sm mt-2 space-y-1">
                <div className="flex gap-2"><dt className="text-mute w-12 shrink-0">When</dt><dd>{TRIGGER_LABEL[r.trigger]}{r.conditions.map((c, i) => <span key={i}>, {c.field} {OP_LABEL[c.op]} {Array.isArray(c.value) ? c.value.join(" or ") : String(c.value)}</span>)}</dd></div>
                <div className="flex gap-2"><dt className="text-mute w-12 shrink-0">Then</dt><dd>{r.actions.map(describeAction).join("; ")}, {delayText(r.delay_minutes)}</dd></div>
              </dl>
              <p className="text-xs text-mute mt-2 figure">{r.succeeded} done, {r.failed} failed, {r.pending} waiting</p>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
        <h2 className="text-[17px]">Run history</h2>
        <select aria-label="Filter runs" className="input w-auto h-8" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All runs</option><option value="pending">Waiting</option><option value="succeeded">Done</option><option value="failed">Failed</option><option value="skipped">Skipped</option>
        </select>
      </div>
      {runs.error ? <ErrorBox message={runs.error} retry={runs.reload} /> : !runs.data ? <Loading /> : !runs.data.items.length ? <Empty title="No runs yet">Runs appear here when a rule's trigger happens.</Empty> : (
        <>
          <div className="overflow-x-auto">
            <table className="table min-w-[820px]">
              <thead><tr><th>Rule</th><th>Record</th><th>Status</th><th>When</th><th>Outcome</th><th></th></tr></thead>
              <tbody>{runs.data.items.map((r) => {
                const href = entityHref(r);
                return (
                  <tr key={r.id} className="align-top">
                    <td>{r.rule_name}<div className="text-xs text-mute">{TRIGGER_LABEL[r.event] ?? r.event}{r.depth ? `, chained ${r.depth}` : ""}</div></td>
                    <td className="text-sm">{href ? <Link className="underline" href={href}>{r.entity_type} {r.entity_id}</Link> : `${r.entity_type} ${r.entity_id}`}</td>
                    <td><Tag tone={RUN_TONE[r.status] ?? "grey"}>{r.status === "pending" && new Date(r.run_at) > new Date() ? "scheduled" : r.status}</Tag><div className="text-xs text-mute figure mt-1">try {r.attempts}/{r.max_attempts}</div></td>
                    <td className="text-xs text-mute whitespace-nowrap">{r.status === "pending" ? `runs ${relTime(r.run_at)}` : relTime(r.finished_at ?? r.created_at)}</td>
                    <td className="text-xs max-w-[280px]">{r.last_error && <div className="text-rose">{r.last_error}</div>}{r.result?.map((x) => <div key={x}>{x}</div>)}</td>
                    <td className="text-right">{canManage && (r.status === "failed" || r.status === "pending") && <button className="btn-quiet text-sm" onClick={() => act(() => post(`/api/automations/runs/${r.id}/retry`, {}), `Run ${r.id} sent again.`)}>{r.status === "failed" ? "Retry" : "Run now"}</button>}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          <Pager page={runs.data.page} pages={runs.data.pages} onPage={setPage} />
        </>
      )}
      <Modal open={creating} title="New automation rule" onClose={() => setCreating(false)} wide>
        <RuleForm onSaved={() => { setCreating(false); setNotice({ kind: "ok", text: "Rule created." }); rules.reload(); }} />
      </Modal>
    </div>
  );
}
