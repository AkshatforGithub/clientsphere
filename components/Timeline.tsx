"use client";
import { useState } from "react";
import { Empty, Notice, Tag } from "@/components/ui";
import { isOverdue, post, relTime } from "@/lib/client";
import type { Activity } from "@/lib/types";

const KIND_LABEL: Record<string, string> = { call: "Call", email: "Email", meeting: "Meeting", note: "Note", task: "Task" };

type Links = { opportunity_id?: number; contact_id?: number; company_id?: number; lead_id?: number };

export function LogActivity({ links, kinds, onSaved }: { links: Links; kinds: Activity["kind"][]; onSaved: () => void }) {
  const [kind, setKind] = useState<Activity["kind"]>(kinds[0]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setBusy(true);
    setError("");
    try {
      const due = f.get("due_at") ? new Date(String(f.get("due_at"))).toISOString() : null;
      await post("/api/activities", { kind, subject: f.get("subject"), body: f.get("body") || "", due_at: due, ...links });
      form.reset();
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="panel px-4 py-3 grid gap-2 mb-3">
      <div role="radiogroup" aria-label="Type" className="flex flex-wrap gap-1">
        {kinds.map((k) => (
          <button type="button" role="radio" aria-checked={kind === k} key={k} onClick={() => setKind(k)}
            className={`px-2.5 h-7 text-xs border rounded-[3px] ${kind === k ? "bg-navy text-white border-navy" : "border-line text-mute hover:text-ink"}`}>{KIND_LABEL[k]}</button>
        ))}
      </div>
      <input name="subject" required maxLength={300} className="input" placeholder={kind === "task" ? "What needs doing?" : `${KIND_LABEL[kind]} summary`} aria-label="Subject" />
      <textarea name="body" rows={2} maxLength={5000} className="textarea" placeholder="Details (optional)" aria-label="Details" />
      <div className="flex flex-wrap items-center gap-2 justify-between">
        {kind === "task" ? <label className="field flex-row items-center gap-2 text-xs">Due<input name="due_at" type="datetime-local" required className="input w-auto h-8" /></label> : <span />}
        <button className="btn h-8" disabled={busy}>{busy ? "Saving…" : kind === "task" ? "Add task" : `Log ${KIND_LABEL[kind].toLowerCase()}`}</button>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </form>
  );
}

export default function Timeline({ items, onChange, canTick = true }: { items: Activity[]; onChange: () => void; canTick?: boolean }) {
  const [err, setErr] = useState("");
  if (!items.length) return <Empty title="Nothing logged yet">Calls, emails, meetings, notes and tasks show up here.</Empty>;
  async function tick(a: Activity) {
    setErr("");
    try {
      await post(`/api/activities/${a.id}`, { done: !a.done_at }, "PATCH");
      onChange();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  return (
    <>
      {err && <div className="mb-2"><Notice kind="error">{err}</Notice></div>}
      <ol className="relative border-l border-line ml-2">
        {items.map((a) => {
          const overdue = a.kind === "task" && isOverdue(a.due_at, a.done_at);
          return (
            <li key={a.id} id={`activity-${a.id}`} className="ml-5 pb-4 relative">
              <span aria-hidden className={`absolute -left-[26px] top-1.5 w-2.5 h-2.5 rounded-full border-2 border-paper ${a.kind === "task" ? (a.done_at ? "bg-emerald" : overdue ? "bg-rose" : "bg-amber") : "bg-navy"}`} />
              <div className="flex flex-wrap items-baseline gap-x-2">
                {a.kind === "task" && canTick ? (
                  <label className="inline-flex items-baseline gap-2 cursor-pointer">
                    <input type="checkbox" className="accent-navy translate-y-0.5" checked={!!a.done_at} onChange={() => tick(a)} />
                    <span className={a.done_at ? "line-through text-mute" : ""}>{a.subject}</span>
                  </label>
                ) : <span className="font-medium">{a.subject}</span>}
                <span className="text-xs text-mute">{KIND_LABEL[a.kind]}{a.owner_name ? `, ${a.owner_name}` : ""}</span>
                {a.source !== "user" && <Tag tone="blue">{a.source}</Tag>}
                {overdue && <Tag tone="red">overdue</Tag>}
              </div>
              {a.body && <p className="text-sm text-ink/80 mt-0.5 max-w-[70ch]">{a.body}</p>}
              <div className="text-xs text-mute mt-0.5">
                {a.kind === "task" ? (a.done_at ? `Done ${relTime(a.done_at)}` : `Due ${relTime(a.due_at)}`) : relTime(a.done_at ?? a.due_at ?? a.created_at)}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
