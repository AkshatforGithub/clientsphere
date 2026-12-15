"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import Modal from "@/components/Modal";
import NewDealForm from "@/components/deals/NewDealForm";
import { Avatar, Empty, ErrorBox, Loading, Notice, PageHead, StageDot, Tag } from "@/components/ui";
import { money, post, shortDate, useApi, useCurrentUser } from "@/lib/client";
import type { Deal, Page, Stage } from "@/lib/types";

type Pipelines = { items: { id: number; name: string; stages: Stage[] }[] };
type Forecast = { pipeline: { weighted: number; open_amount: number }; months: { month: string; won: number; weighted: number; best_case: number }[] };

function DealCard({ d, draggable, onDragStart }: { d: Deal; draggable: boolean; onDragStart: () => void }) {
  return (
    <Link href={`/deals/${d.id}`} draggable={draggable} onDragStart={(e) => { e.dataTransfer.setData("text/plain", String(d.id)); onDragStart(); }}
      className="block bg-card border border-line px-3 py-2.5 hover:border-navy/40 focus-visible:border-navy cursor-pointer">
      <div className="font-medium leading-snug">{d.name}</div>
      <div className="text-xs text-mute">{d.company_name}</div>
      <div className="flex items-center justify-between mt-2 gap-2">
        <span className="figure text-[13px]">{d.amount_hidden ? "hidden" : money(d.amount)}</span>
        <span className="flex -space-x-1.5">{d.members.slice(0, 3).map((m) => <Avatar key={m.id} name={m.name} />)}</span>
      </div>
      {(d.overdue_tasks > 0 || d.visibility === "private" || d.close_date) && (
        <div className="flex flex-wrap gap-1 mt-2">
          {d.overdue_tasks > 0 && <Tag tone="red">{d.overdue_tasks} overdue</Tag>}
          {d.visibility === "private" && <Tag tone="navy">private</Tag>}
          {d.stage_kind === "open" && d.close_date && <Tag>closes {shortDate(d.close_date)}</Tag>}
          {d.stage_kind !== "open" && d.closed_at && <Tag>closed {shortDate(d.closed_at)}</Tag>}
        </div>
      )}
    </Link>
  );
}

export default function Pipeline() {
  const user = useCurrentUser();
  const router = useRouter();
  const [scope, setScope] = useState("");
  const [view, setView] = useState<"board" | "list">("board");
  const [creating, setCreating] = useState(false);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [losing, setLosing] = useState<{ deal: Deal; stage: Stage } | null>(null);
  const pipes = useApi<Pipelines>("/api/pipelines");
  const deals = useApi<Page<Deal>>(`/api/opportunities?limit=100${scope ? `&scope=${scope}` : ""}`);
  const forecast = useApi<Forecast>(user && user.role !== "support" ? "/api/analytics/forecast" : null);
  const stages = pipes.data?.items[0]?.stages ?? [];
  const canWrite = !!user && user.role !== "support";

  const byStage = useMemo(() => {
    const m = new Map<number, Deal[]>();
    for (const d of deals.data?.items ?? []) m.set(d.stage_id, [...(m.get(d.stage_id) ?? []), d]);
    return m;
  }, [deals.data]);

  async function move(deal: Deal, stage: Stage, lost_reason?: string) {
    if (deal.stage_id === stage.id) return;
    if (stage.kind === "lost" && !lost_reason) return setLosing({ deal, stage });
    setNotice(null);
    try {
      await post(`/api/opportunities/${deal.id}/stage`, { stage_id: stage.id, version: deal.version, lost_reason });
      setNotice({ kind: "ok", text: `Moved ${deal.name} to ${stage.name}.` });
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    }
    deals.reload();
    forecast.reload();
  }

  const sum = (ds: Deal[]) => ds.reduce((n, d) => n + (d.amount ?? 0), 0);
  const thisMonth = forecast.data?.months[0];

  return (
    <div className="page max-w-none">
      <PageHead
        title="Pipeline"
        sub={deals.data ? `${deals.data.items.filter((d) => d.stage_kind === "open").length} open deals you can see` : " "}
        actions={<>
          <select aria-label="Show" className="input w-auto" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">All deals I can see</option>
            <option value="mine">Deals I'm on</option>
            <option value="closing">Closing this month</option>
          </select>
          <div role="group" aria-label="View" className="inline-flex border border-navy rounded-[4px] overflow-hidden">
            {(["board", "list"] as const).map((v) => (
              <button key={v} aria-pressed={view === v} onClick={() => setView(v)} className={`px-3 h-9 text-sm capitalize ${view === v ? "bg-navy text-white" : "text-navy"}`}>{v}</button>
            ))}
          </div>
          {canWrite && <button className="btn" onClick={() => setCreating(true)}>New deal</button>}
        </>}
      />
      {notice && <div className="mb-4"><Notice kind={notice.kind}>{notice.text}</Notice></div>}
      {(deals.error || pipes.error) && <ErrorBox message={deals.error ?? pipes.error!} retry={deals.reload} />}
      {!deals.data || !stages.length ? <Loading /> : deals.data.items.length === 0 ? (
        <Empty title="No deals here">Change the filter, or create a deal.</Empty>
      ) : view === "board" ? (
        <>
          {canWrite && <p className="text-xs text-mute mb-3">Drag a card to another stage to move it. Open a deal to move it with the keyboard.</p>}
          <div className="flex gap-3 overflow-x-auto pb-4 snap-x">
            {stages.map((s) => {
              const ds = byStage.get(s.id) ?? [];
              return (
                <section key={s.id} aria-label={s.name}
                  onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(s.id); } }}
                  onDragLeave={() => setOver(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setOver(null);
                    const d = deals.data!.items.find((x) => x.id === Number(e.dataTransfer.getData("text/plain")));
                    setDragging(null);
                    if (d) move(d, s);
                  }}
                  className={`snap-start shrink-0 w-[78vw] sm:w-[250px] xl:flex-1 xl:basis-0 xl:min-w-[150px] p-2 border ${over === s.id ? "border-navy bg-[#ebe4d6]" : "border-transparent bg-line-soft"}`}>
                  <header className="px-1 pb-2">
                    <h2 className="text-[16px] flex items-center gap-2"><StageDot name={s.name} />{s.name}</h2>
                    <div className="figure text-xs text-mute mt-0.5">{ds.length} {ds.length === 1 ? "deal" : "deals"}{user?.role === "support" ? "" : `, ${money(sum(ds), { compact: true })}`}{s.kind === "open" ? `, ${s.probability}% likely` : ""}</div>
                  </header>
                  <div className="space-y-2 min-h-16">
                    {ds.map((d) => <DealCard key={d.id} d={d} draggable={canWrite} onDragStart={() => setDragging(d.id)} />)}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      ) : (
        <div className="grid xl:grid-cols-[1fr_300px] gap-6">
          <div className="space-y-6">
            {stages.map((s) => {
              const ds = byStage.get(s.id) ?? [];
              if (!ds.length) return null;
              return (
                <section key={s.id}>
                  <h2 className="text-[17px] flex items-center gap-2.5 mb-2"><StageDot name={s.name} />{s.name}
                    <span className="ml-auto figure text-[13px] font-normal text-mute">{user?.role === "support" ? "" : money(sum(ds))}{s.kind === "open" ? `, ${s.probability}% likely` : ""}</span>
                  </h2>
                  <table className="table">
                    <tbody>{ds.map((d) => (
                      <tr key={d.id} className="cursor-pointer" onClick={() => router.push(`/deals/${d.id}`)}>
                        <td><Link href={`/deals/${d.id}`} className="hover:underline">{d.name}</Link><div className="text-xs text-mute">{d.company_name}, {d.members.map((m) => m.name.split(" ")[0]).join(", ")}</div></td>
                        <td className="text-right figure font-medium">{d.amount_hidden ? "hidden" : `${money(d.amount)}.00`}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </section>
              );
            })}
          </div>
          {forecast.data && thisMonth && (
            <aside className="panel p-5 h-fit">
              <h2 className="text-[17px] mb-3">This month</h2>
              <div className="figure text-[28px]">{money(thisMonth.weighted)}</div>
              <div className="figure text-xs text-mute">weighted of {money(thisMonth.best_case)} expected to close</div>
              <div className="h-2 bg-line flex my-3" aria-hidden>
                <i className="block h-full bg-emerald" style={{ width: `${Math.min(100, (thisMonth.won / Math.max(1, thisMonth.best_case + thisMonth.won)) * 100)}%` }} />
                <i className="block h-full bg-amber" style={{ width: `${Math.min(100, (thisMonth.weighted / Math.max(1, thisMonth.best_case + thisMonth.won)) * 100)}%` }} />
              </div>
              <div className="figure text-xs text-mute">won {money(thisMonth.won)}, weighted {money(thisMonth.weighted)}</div>
            </aside>
          )}
        </div>
      )}

      <Modal open={creating} title="New deal" onClose={() => setCreating(false)} wide>
        <NewDealForm onCreated={(id) => router.push(`/deals/${id}`)} />
      </Modal>
      <Modal open={!!losing} title="Mark deal as lost" onClose={() => setLosing(null)}>
        <form onSubmit={(e) => {
          e.preventDefault();
          const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
          if (losing && reason) move(losing.deal, losing.stage, reason);
          setLosing(null);
        }} className="grid gap-3">
          <p className="text-sm">Why was <b className="font-medium">{losing?.deal.name}</b> lost?</p>
          <input name="reason" className="input" required maxLength={300} placeholder="e.g. Chose a competitor" autoFocus />
          <div className="flex justify-end"><button className="btn">Mark as lost</button></div>
        </form>
      </Modal>
    </div>
  );
}
