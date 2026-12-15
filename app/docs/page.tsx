"use client";
import { useEffect, useState } from "react";
import { ErrorBox, Loading, PageHead, Tag } from "@/components/ui";

type Op = { summary?: string; description?: string; tags?: string[]; parameters?: { name: string; in: string; required?: boolean }[]; requestBody?: unknown; security?: unknown[] };
type Spec = { info: { title: string; version: string; description?: string }; paths: Record<string, Record<string, Op>> };
const TONE: Record<string, "green" | "blue" | "amber" | "red" | "grey"> = { get: "blue", post: "green", patch: "amber", put: "amber", delete: "red" };

export default function Docs() {
  const [spec, setSpec] = useState<Spec | null>(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    fetch("/openapi.json").then((r) => r.json()).then(setSpec).catch(() => setErr("Could not load the API description"));
  }, []);
  if (err) return <div className="page"><ErrorBox message={err} /></div>;
  if (!spec) return <div className="page"><Loading /></div>;
  const groups = new Map<string, { path: string; method: string; op: Op }[]>();
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(methods)) {
      if (q && !`${path} ${op.summary ?? ""}`.toLowerCase().includes(q.toLowerCase())) continue;
      const tag = op.tags?.[0] ?? "Other";
      groups.set(tag, [...(groups.get(tag) ?? []), { path, method, op }]);
    }
  }
  return (
    <div className="page">
      <PageHead title="API reference" sub={<>Every endpoint the app uses. Send the demo user id in the <code className="figure">x-demo-user</code> header. Errors look like <code className="figure">{`{ error: { code, message, request_id } }`}</code>.</>}
        actions={<a className="btn-ghost" href="/openapi.json" download>Download openapi.json</a>} />
      <input aria-label="Filter endpoints" className="input w-72 mb-6" placeholder="Filter endpoints" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="space-y-8">
        {[...groups.entries()].map(([tag, ops]) => (
          <section key={tag}>
            <h2 className="text-[18px] mb-2">{tag}</h2>
            <ul className="panel divide-y divide-line">
              {ops.map(({ path, method, op }) => (
                <li key={method + path} className="px-4 py-2.5 grid sm:grid-cols-[70px_minmax(0,320px)_1fr] gap-x-4 gap-y-1 items-baseline">
                  <span><Tag tone={TONE[method] ?? "grey"}>{method.toUpperCase()}</Tag></span>
                  <code className="figure text-[13px] break-all">{path}</code>
                  <span className="text-sm">{op.summary}{op.security && op.security.length === 0 && <span className="text-xs text-mute"> (no user needed)</span>}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
