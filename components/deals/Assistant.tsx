"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { getUserId, post } from "@/lib/client";

type Source = { tag: string; type: string; id: number; label: string; href: string };
type Proposal = { id: number; subject: string; due_in_days: number; reason: string; status?: string };
type Brief = {
  request_id: string | null;
  mode: string;
  prompt_version: string;
  text: string;
  sources: Source[];
  proposals: Proposal[];
  status: "streaming" | "done" | "stopped" | "error";
  error?: string;
  feedback?: "up" | "down";
};

/** Renders the brief as plain text; [S#] tags become links to the record they cite. */
function Cited({ text, sources }: { text: string; sources: Source[] }) {
  const parts = text.split(/(\[S\d+\])/g);
  return (
    <p className="whitespace-pre-wrap leading-relaxed text-[14px]">
      {parts.map((p, i) => {
        const s = sources.find((x) => `[${x.tag}]` === p);
        return s ? <Link key={i} href={s.href} title={s.label} className="figure text-[11px] text-sky align-super hover:underline">{s.tag}</Link> : <span key={i}>{p}</span>;
      })}
    </p>
  );
}

export default function Assistant({ dealId, canAct, onTaskCreated }: { dealId: number; canAct: boolean; onTaskCreated: () => void }) {
  const [briefs, setBriefs] = useState<Brief[]>([]);
  const [correction, setCorrection] = useState("");
  const abort = useRef<AbortController | null>(null);
  const current = briefs[0];
  const busy = current?.status === "streaming";

  const update = (fn: (b: Brief) => Brief) => setBriefs((bs) => (bs.length ? [fn(bs[0]), ...bs.slice(1)] : bs));

  async function run() {
    abort.current = new AbortController();
    setBriefs((bs) => [{ request_id: null, mode: "", prompt_version: "", text: "", sources: [], proposals: [], status: "streaming" } as Brief, ...bs].slice(0, 5));
    try {
      const res = await fetch(`/api/assistant/opportunities/${dealId}`, { method: "POST", headers: { "x-demo-user": getUserId() }, signal: abort.current.signal });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message ?? "The assistant is unavailable right now");
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.type === "meta") update((b) => ({ ...b, request_id: ev.request_id, mode: ev.mode, prompt_version: ev.prompt_version, sources: ev.sources }));
          if (ev.type === "proposals") update((b) => ({ ...b, proposals: ev.items }));
          if (ev.type === "text") update((b) => ({ ...b, text: b.text + ev.delta }));
          if (ev.type === "done") update((b) => ({ ...b, status: "done" }));
        }
      }
      update((b) => (b.status === "streaming" ? { ...b, status: "done" } : b));
    } catch (e) {
      if ((e as Error).name === "AbortError") update((b) => ({ ...b, status: "stopped" }));
      else update((b) => ({ ...b, status: "error", error: (e as Error).message }));
    }
  }

  async function decide(p: Proposal, decision: "approve" | "reject") {
    try {
      const r = await post<{ status: string }>(`/api/assistant/proposals/${p.id}`, { decision });
      update((b) => ({ ...b, proposals: b.proposals.map((x) => (x.id === p.id ? { ...x, status: r.status } : x)) }));
      if (decision === "approve") onTaskCreated();
    } catch (e) {
      update((b) => ({ ...b, proposals: b.proposals.map((x) => (x.id === p.id ? { ...x, status: `error: ${(e as Error).message}` } : x)) }));
    }
  }

  async function feedback(rating: "up" | "down") {
    if (!current?.request_id) return;
    await post("/api/assistant/feedback", { request_id: current.request_id, rating, correction: correction || undefined }).catch(() => null);
    update((b) => ({ ...b, feedback: rating }));
    setCorrection("");
  }

  return (
    <section className="panel" aria-labelledby="assistant-title">
      <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-line">
        <h2 id="assistant-title" className="text-[17px]">Deal brief</h2>
        {busy ? (
          <button className="btn-ghost h-8" onClick={() => abort.current?.abort()}>Stop</button>
        ) : (
          <button className="btn h-8" onClick={run}>{current ? "Write a new brief" : "Write a brief"}</button>
        )}
      </div>
      <div className="px-5 py-4 space-y-4" aria-live="polite">
        {!current && <p className="text-sm text-mute">Summarizes where this deal stands from its records, and suggests next steps you can approve as tasks. Everything else on this page works without it.</p>}
        {current && (
          <>
            {current.status === "error" && <p role="alert" className="text-sm text-rose">{current.error}</p>}
            {current.text ? <Cited text={current.text} sources={current.sources} /> : current.status === "streaming" && <p className="text-sm text-mute animate-pulse">Reading the deal's records…</p>}
            {current.status === "stopped" && <p className="text-xs text-mute">Stopped.</p>}
            {current.mode && (
              <p className="text-xs text-mute">
                {current.mode === "ai" ? "Written by the AI model" : "Written from a template (no AI model configured)"} from the sources below, prompt {current.prompt_version}. Check facts against the records.
              </p>
            )}
            {current.sources.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-navy">Sources ({current.sources.length})</summary>
                <ul className="mt-2 space-y-1">
                  {current.sources.map((s) => <li key={s.tag}><span className="figure text-xs text-mute mr-2">{s.tag}</span><Link href={s.href} className="hover:underline">{s.label}</Link></li>)}
                </ul>
              </details>
            )}
            {current.proposals.length > 0 && (
              <div>
                <h3 className="text-[15px] mb-2">Suggested next steps</h3>
                <ul className="space-y-2">
                  {current.proposals.map((p) => (
                    <li key={p.id} className="border border-dashed border-line px-3 py-2">
                      <div className="text-[14px]">{p.subject} <span className="text-xs text-mute">due in {p.due_in_days} day{p.due_in_days === 1 ? "" : "s"}</span></div>
                      <div className="text-xs text-mute"><Cited text={p.reason} sources={current.sources} /></div>
                      {p.status ? (
                        <p className={`text-xs mt-1 ${p.status.startsWith("error") ? "text-rose" : "text-emerald"}`}>{p.status === "approved" ? "Added as a task" : p.status === "rejected" ? "Dismissed" : p.status}</p>
                      ) : canAct ? (
                        <div className="flex gap-3 mt-1.5">
                          <button className="btn-quiet text-emerald" onClick={() => decide(p, "approve")}>Add as task</button>
                          <button className="btn-quiet text-mute" onClick={() => decide(p, "reject")}>Dismiss</button>
                        </div>
                      ) : <p className="text-xs text-mute mt-1">Only people on this deal can add these.</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {current.status === "done" && current.request_id && (
              <div className="border-t border-line pt-3">
                {current.feedback ? (
                  <p className="text-xs text-mute">Thanks, feedback saved.</p>
                ) : (
                  <div className="space-y-2">
                    <label className="field text-xs">Anything wrong? Add a correction (optional)
                      <input className="input" value={correction} onChange={(e) => setCorrection(e.target.value)} maxLength={1000} placeholder="e.g. The close date moved to March" />
                    </label>
                    <div className="flex gap-2 text-sm">
                      <button className="btn-ghost h-8" onClick={() => feedback("up")}>Helpful</button>
                      <button className="btn-ghost h-8" onClick={() => feedback("down")}>Not helpful</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
        {briefs.length > 1 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-mute">Earlier briefs this session ({briefs.length - 1})</summary>
            <div className="mt-2 space-y-3">
              {briefs.slice(1).map((b, i) => <div key={i} className="border-l-2 border-line pl-3 text-mute"><Cited text={b.text || "(empty)"} sources={b.sources} /></div>)}
            </div>
          </details>
        )}
      </div>
    </section>
  );
}
