"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Empty, ErrorBox, Loading, Notice, PageHead, Tag } from "@/components/ui";
import { post, relTime, useApi } from "@/lib/client";

type Dup = { type: "in_file" | "lead" | "contact" | "possible"; row?: number; id?: number; name?: string; of?: string; match: string };
type Row = { row_num: number; raw: Record<string, string>; normalized: Record<string, unknown> | null; errors: string[]; duplicate: Dup | null; action: "create" | "skip"; lead_id: number | null };
type Job = { id: number; filename: string; status: "previewed" | "committed"; total: number; valid: number; invalid: number; duplicates: number; created_count: number; created_at: string; committed_at: string | null; created_by_name?: string; rows?: Row[]; reused?: boolean };

function dupText(d: Dup) {
  if (d.type === "in_file") return `Same ${d.match} as row ${d.row}`;
  if (d.type === "possible") return <>Maybe the same person as {d.of} <Link className="underline" href={`/${d.of === "contact" ? "contacts" : "leads"}/${d.id}`}>{d.name}</Link> (name and company)</>;
  return <>Already a {d.type}: <Link className="underline" href={`/${d.type === "contact" ? "contacts" : "leads"}/${d.id}`}>{d.name}</Link> ({d.match})</>;
}

function Report({ jobId }: { jobId: number }) {
  const { data: job, error, reload } = useApi<Job>(`/api/imports/${jobId}`);
  const [filter, setFilter] = useState<"all" | "create" | "skip">("all");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  if (error) return <ErrorBox message={error} retry={reload} />;
  if (!job?.rows) return <Loading />;
  const creates = job.rows.filter((r) => r.action === "create").length;
  async function commit() {
    setBusy(true);
    try {
      const r = await post<{ already_committed: boolean; created: number }>(`/api/imports/${jobId}/commit`, {});
      setMsg({ kind: "ok", text: r.already_committed ? `This file was already imported (${r.created} leads). Nothing new was added.` : `Imported ${r.created} leads. Automations for new leads have run.` });
      reload();
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  const rows = job.rows.filter((r) => filter === "all" || r.action === filter);
  const headers = Object.keys(job.rows[0]?.raw ?? {});
  return (
    <div className="space-y-5">
      <dl className="panel grid grid-cols-2 sm:grid-cols-5 divide-x divide-line">
        {[["Rows", job.total], ["Valid", job.valid], ["With errors", job.invalid], ["Duplicates", job.duplicates], [job.status === "committed" ? "Created" : "Will create", job.status === "committed" ? job.created_count : creates]].map(([k, v]) => (
          <div key={k} className="px-4 py-3"><dt className="text-xs text-mute">{k}</dt><dd className="figure text-[22px]">{v}</dd></div>
        ))}
      </dl>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Rows" className="flex border border-line bg-card">
          {(["all", "create", "skip"] as const).map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className={`px-3 h-8 text-sm ${filter === f ? "bg-navy text-white" : "text-mute hover:text-ink"}`}>
              {f === "all" ? "All rows" : f === "create" ? "Will import" : "Skipped"}
            </button>
          ))}
        </div>
        {job.status === "committed" ? (
          <span className="text-sm text-mute">Imported {relTime(job.committed_at)}. <Link className="underline" href="/leads?source=import">See the leads</Link></span>
        ) : (
          <button className="btn" disabled={busy || !creates} onClick={commit}>{busy ? "Importing…" : `Import ${creates} lead${creates === 1 ? "" : "s"}`}</button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="table min-w-[860px]">
          <thead><tr><th className="w-12">Row</th><th>Data as uploaded</th><th>Cleaned up</th><th>Problems</th><th className="w-24">Result</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.row_num} className="align-top">
              <td className="figure text-xs">{r.row_num}</td>
              <td className="text-xs text-mute max-w-[260px]">{headers.filter((h) => r.raw[h]).map((h) => <span key={h} className="block"><span className="text-mute/70">{h}:</span> <span className="text-ink/80">{r.raw[h]}</span></span>)}</td>
              <td className="text-xs">{r.normalized ? <>
                <div className="text-[13px] text-ink">{String(r.normalized.first_name ?? "")} {String(r.normalized.last_name ?? "")}</div>
                {[r.normalized.email, r.normalized.phone, r.normalized.company_name].filter(Boolean).map(String).join(", ")}
              </> : <span className="text-mute">not imported</span>}</td>
              <td className="text-xs">
                {r.errors.map((e) => <div key={e} className="text-rose">{e}</div>)}
                {r.duplicate && <div className={r.duplicate.type === "possible" ? "text-amber" : "text-mute"}>{dupText(r.duplicate)}</div>}
              </td>
              <td>{r.lead_id ? <Link href={`/leads/${r.lead_id}`} className="underline text-sm">lead</Link> : <Tag tone={r.action === "create" ? "green" : "grey"}>{r.action === "create" ? "import" : "skip"}</Tag>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="text-xs text-mute">Rows with errors or exact duplicates (same email or phone as a lead, a contact, or an earlier row) are skipped. Possible duplicates by name and company are imported and flagged for review.</p>
    </div>
  );
}

function Imports() {
  const router = useRouter();
  const job = Number(useSearchParams().get("job")) || null;
  const list = useApi<{ items: Job[] }>("/api/imports");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [reused, setReused] = useState(false);

  async function upload(file: File) {
    setErr("");
    setBusy(true);
    try {
      const csv = await file.text();
      const r = await post<Job>("/api/imports", { filename: file.name, csv });
      setReused(!!r.reused);
      list.reload();
      router.push(`/imports?job=${r.id}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function sample() {
    const csv = await (await fetch("/sample-leads.csv")).text();
    upload(new File([csv], "sample-leads.csv", { type: "text/csv" }));
  }

  return (
    <div className="page">
      <PageHead title="Import leads" sub="Upload a CSV, review what will happen to each row, then import." />
      {job ? (
        <>
          <p className="mb-4 text-sm"><Link href="/imports" className="underline">All imports</Link></p>
          {reused && <div className="mb-4"><Notice kind="ok">You uploaded this file before, so here is its earlier report instead of a second copy.</Notice></div>}
          <Report key={job} jobId={job} />
        </>
      ) : (
        <div className="grid lg:grid-cols-[1fr_340px] gap-8">
          <div>
            <label className={`flex flex-col items-center justify-center gap-2 border-2 border-dashed border-line bg-card px-6 py-12 text-center cursor-pointer hover:border-navy ${busy ? "opacity-60" : ""}`}>
              <span className="font-serif text-xl">{busy ? "Checking the file…" : "Choose a CSV file"}</span>
              <span className="text-sm text-mute">Columns like First name, Last name, Email, Phone, Company, Job title, Source, Opt in. Up to 2,000 rows.</span>
              <input type="file" accept=".csv,text/csv" className="sr-only" disabled={busy} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            </label>
            <p className="text-sm mt-3">No file handy? <button className="underline" onClick={sample} disabled={busy}>Try the sample file</button> (10 rows, some with problems).</p>
            {err && <div className="mt-3"><Notice kind="error">{err}</Notice></div>}
          </div>
          <section>
            <h2 className="text-[17px] mb-2">Earlier imports</h2>
            {list.error ? <ErrorBox message={list.error} /> : !list.data ? <Loading /> : !list.data.items.length ? <Empty title="No imports yet" /> : (
              <ul className="panel divide-y divide-line text-sm">
                {list.data.items.map((j) => (
                  <li key={j.id} className="px-4 py-2.5">
                    <Link href={`/imports?job=${j.id}`} className="hover:underline">{j.filename}</Link> <Tag tone={j.status === "committed" ? "green" : "amber"}>{j.status === "committed" ? "imported" : "not imported yet"}</Tag>
                    <div className="text-xs text-mute">{j.total} rows, {j.status === "committed" ? `${j.created_count} created` : `${j.valid} valid`}, {relTime(j.created_at)}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export default function ImportsPage() {
  return <Suspense fallback={<div className="page"><Loading /></div>}><Imports /></Suspense>;
}
