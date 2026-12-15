"use client";
import { useState } from "react";
import { ErrorBox, Loading, PageHead, Section } from "@/components/ui";
import { money, useApi, useCurrentUser } from "@/lib/client";

type Month = { month: string; commit: number; best_case: number; weighted: number; won: number; past_due: number };
type Forecast = {
  pipeline: { open_count: number; open_amount: number; weighted: number };
  win_rate: { won: number; lost: number; rate: number | null };
  avg_cycle_days: number | null;
  velocity: { per_day: number | null };
  conversion: { stage: string; reached: number; advanced: number; to: string; conversion: number | null }[];
  months: Month[];
  by_owner: { owner_id: string; owner_name: string; open_count: number; open_amount: number; weighted: number; won: number }[];
  deal_count: number;
  assumptions: string[];
};

const HATCH = "repeating-linear-gradient(45deg, var(--color-amber) 0 5px, #d9a45c 5px 7px)";
const monthName = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" });

function MonthChart({ months }: { months: Month[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...months.map((m) => m.won + m.best_case));
  return (
    <figure>
      <div className="flex gap-4 text-xs text-mute mb-3" aria-hidden>
        <span className="inline-flex items-center gap-1.5"><i className="w-3 h-3 rounded-[2px] bg-emerald" />Won</span>
        <span className="inline-flex items-center gap-1.5"><i className="w-3 h-3 rounded-[2px]" style={{ background: HATCH }} />Weighted open</span>
        <span className="inline-flex items-center gap-1.5"><i className="w-3 h-3 rounded-[2px] border border-dashed border-mute" />Best case</span>
      </div>
      <div className="relative flex items-end gap-6 h-56 mt-6 border-b border-line px-2" role="img" aria-label="Forecast by month; numbers in the table below">
        {[0.5, 1].map((t) => <div key={t} aria-hidden className="absolute left-0 right-0 border-t border-line-soft" style={{ bottom: `${t * 100}%` }}><span className="figure text-[10px] text-mute bg-paper pr-1 -translate-y-1/2 inline-block">{money(max * t, { compact: true })}</span></div>)}
        {months.map((m) => {
          const pct = (v: number) => `${(v / max) * 100}%`;
          return (
            <div key={m.month} className="relative flex-1 h-full flex items-end justify-center" onMouseEnter={() => setHover(m.month)} onMouseLeave={() => setHover(null)}>
              <div className="relative w-full max-w-24 h-full flex flex-col justify-end">
                <div className="absolute bottom-0 left-0 right-0 border border-dashed border-mute rounded-t-[4px]" style={{ height: pct(m.won + m.best_case) }} />
                <div className="relative rounded-t-[4px] mx-1.5" style={{ height: pct(m.weighted), background: HATCH }} />
                <div className="relative bg-emerald mx-1.5 border-t-2 border-card" style={{ height: pct(m.won) }} />
              </div>
              {hover === m.month && (
                <div role="tooltip" className="absolute z-10 bottom-full mb-2 bg-navy text-white text-xs px-3 py-2 rounded-[4px] whitespace-nowrap figure">
                  <div className="font-sans font-medium mb-1">{monthName(m.month)}</div>
                  <div>won {money(m.won)}</div><div>weighted {money(m.weighted)}</div><div>best case {money(m.won + m.best_case)}</div>
                  {m.past_due > 0 && <div>incl. past due {money(m.past_due)}</div>}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex gap-6 px-2 mt-1.5">{months.map((m) => <div key={m.month} className="flex-1 text-center text-xs text-mute">{monthName(m.month)}</div>)}</div>
    </figure>
  );
}

export default function ForecastPage() {
  const me = useCurrentUser();
  const [scope, setScope] = useState("");
  const { data: f, error, reload } = useApi<Forecast>(`/api/analytics/forecast${scope ? `?scope=${scope}` : ""}`);
  const pct = (n: number | null) => (n == null ? "n/a" : `${Math.round(n * 100)}%`);
  return (
    <div className="page">
      <PageHead title="Forecast" sub={me?.role === "rep" ? "Deals you own or share, and your team's shared deals." : "Every deal you can see, open or closed in the last 180 days."}
        actions={<select aria-label="Deals" className="input w-auto" value={scope} onChange={(e) => setScope(e.target.value)}><option value="">All deals I can see</option><option value="mine">Only deals I’m on</option></select>} />
      {error ? <ErrorBox message={error} retry={reload} /> : !f ? <Loading /> : (
        <div className="space-y-10">
          <dl className="panel grid grid-cols-2 lg:grid-cols-5 divide-x divide-line">
            {[["Open pipeline", money(f.pipeline.open_amount), `${f.pipeline.open_count} deals`], ["Weighted", money(f.pipeline.weighted), "amount × stage probability"],
              ["Win rate", pct(f.win_rate.rate), `${f.win_rate.won} won, ${f.win_rate.lost} lost`], ["Sales cycle", f.avg_cycle_days == null ? "n/a" : `${Math.round(f.avg_cycle_days)} days`, "created to won"],
              ["Velocity", f.velocity.per_day == null ? "n/a" : `${money(f.velocity.per_day)}/day`, "expected revenue per day"]].map(([k, v, s]) => (
              <div key={k} className="px-4 py-3 border-b lg:border-b-0 border-line"><dt className="text-xs text-mute">{k}</dt><dd className="figure text-[22px]">{v}</dd><dd className="text-xs text-mute">{s}</dd></div>
            ))}
          </dl>

          <Section title="Next three months">
            <div className="grid xl:grid-cols-[1fr_400px] gap-8">
              <MonthChart months={f.months} />
              <table className="table h-fit">
                <thead><tr><th>Month</th><th className="text-right">Won</th><th className="text-right">Commit</th><th className="text-right">Weighted</th><th className="text-right whitespace-nowrap">Best case</th></tr></thead>
                <tbody>{f.months.map((m) => (
                  <tr key={m.month}><td className="whitespace-nowrap">{monthName(m.month)}</td>{[m.won, m.commit, m.weighted, m.won + m.best_case].map((v, i) => <td key={i} className="text-right figure text-[13px] whitespace-nowrap">{money(v, { compact: true })}</td>)}</tr>
                ))}</tbody>
              </table>
            </div>
          </Section>

          <div className="grid lg:grid-cols-2 gap-10">
            <Section title="Stage conversion">
              <ul className="space-y-3">
                {f.conversion.map((c) => (
                  <li key={c.stage}>
                    <div className="flex justify-between text-sm"><span>{c.stage} to {c.to}</span><span className="figure">{pct(c.conversion)} <span className="text-mute text-xs">({c.advanced} of {c.reached})</span></span></div>
                    <div className="h-2 bg-line-soft mt-1 rounded-r-[4px]" aria-hidden><div className="h-full bg-navy rounded-r-[4px]" style={{ width: `${(c.conversion ?? 0) * 100}%` }} /></div>
                  </li>
                ))}
              </ul>
            </Section>
            <Section title="By owner">
              <table className="table">
                <thead><tr><th>Owner</th><th className="text-right">Open</th><th className="text-right">Weighted</th><th className="text-right">Won</th></tr></thead>
                <tbody>{f.by_owner.map((o) => (
                  <tr key={o.owner_id}><td>{o.owner_name}<div className="text-xs text-mute">{o.open_count} open</div></td><td className="text-right figure">{money(o.open_amount)}</td><td className="text-right figure">{money(o.weighted)}</td><td className="text-right figure">{o.won}</td></tr>
                ))}</tbody>
              </table>
            </Section>
          </div>

          <Section title="How these numbers are worked out">
            <ul className="text-sm space-y-1.5 max-w-[75ch] list-disc pl-5 text-ink/85">{f.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
            <p className="text-xs text-mute mt-3">Based on {f.deal_count} deals.</p>
          </Section>
        </div>
      )}
    </div>
  );
}
