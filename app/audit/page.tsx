"use client";
import { useState } from "react";
import { Empty, ErrorBox, Loading, PageHead, Pager } from "@/components/ui";
import { useApi } from "@/lib/client";
import type { Page } from "@/lib/types";

type Entry = { id: string; actor_name: string | null; action: string; entity: string; entity_id: string | null; detail: Record<string, unknown>; created_at: string };

export default function Audit() {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");
  const { data, error, reload } = useApi<Page<Entry>>(`/api/audit?page=${page}&limit=30${action ? `&action=${encodeURIComponent(action)}` : ""}`);
  return (
    <div className="page">
      <PageHead title="Audit log" sub="Who viewed or changed sensitive records, with the request id of each call." />
      <input aria-label="Filter by action" className="input w-64 mb-4" placeholder="Filter by action, e.g. contact.view" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} />
      {error ? <ErrorBox message={error} retry={reload} /> : !data ? <Loading /> : !data.items.length ? <Empty title="No entries" /> : (
        <>
          <div className="overflow-x-auto">
            <table className="table min-w-[760px]">
              <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Detail</th></tr></thead>
              <tbody>{data.items.map((e) => {
                const { request_id, ...rest } = e.detail ?? {};
                return (
                  <tr key={e.id} className="align-top">
                    <td className="figure text-xs whitespace-nowrap">{new Date(e.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                    <td>{e.actor_name ?? "system"}</td>
                    <td className="figure text-xs">{e.action}</td>
                    <td className="text-sm">{e.entity} {e.entity_id}</td>
                    <td className="text-xs text-mute max-w-[340px] break-words">{Object.keys(rest).length ? JSON.stringify(rest) : ""}{request_id ? <div className="figure">req {String(request_id).slice(0, 8)}</div> : null}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          <Pager page={data.page} pages={data.pages} onPage={setPage} />
        </>
      )}
    </div>
  );
}
