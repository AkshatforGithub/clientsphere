// Pure sales math. Inputs are plain rows, so every number can be reproduced by hand.

export type OppRow = {
  id: number;
  amount: number;
  probability: number; // stage probability, 0-100
  kind: "open" | "won" | "lost";
  close_date: string | null; // YYYY-MM-DD
  created_at: string;
  closed_at: string | null;
};

export type StageRow = { id: number; name: string; position: number; kind: "open" | "won" | "lost" };
export type HistoryRow = { opportunity_id: number; to_stage_id: number };

const DAY = 86_400_000;
const round = (n: number, d = 0) => Math.round(n * 10 ** d) / 10 ** d;

/** Sum of amount × stage probability over open deals. */
export function weightedPipeline(opps: OppRow[]) {
  const open = opps.filter((o) => o.kind === "open");
  return {
    open_count: open.length,
    open_amount: round(open.reduce((n, o) => n + o.amount, 0), 2),
    weighted: round(open.reduce((n, o) => n + (o.amount * o.probability) / 100, 0), 2),
  };
}

/** Won ÷ (won + lost), over deals closed in the window. */
export function winRate(opps: OppRow[]) {
  const won = opps.filter((o) => o.kind === "won").length;
  const lost = opps.filter((o) => o.kind === "lost").length;
  return { won, lost, rate: won + lost ? round(won / (won + lost), 4) : 0 };
}

/** Average days from creation to close for won deals. */
export function avgCycleDays(opps: OppRow[]) {
  const won = opps.filter((o) => o.kind === "won" && o.closed_at);
  if (!won.length) return 0;
  return round(won.reduce((n, o) => n + (Date.parse(o.closed_at!) - Date.parse(o.created_at)) / DAY, 0) / won.length, 1);
}

/**
 * Sales velocity (revenue per day) = open deals × average won deal size × win rate ÷ average cycle days.
 */
export function salesVelocity(opps: OppRow[]) {
  const { open_count } = weightedPipeline(opps);
  const won = opps.filter((o) => o.kind === "won");
  const avgWon = won.length ? won.reduce((n, o) => n + o.amount, 0) / won.length : 0;
  const { rate } = winRate(opps);
  const cycle = avgCycleDays(opps);
  return {
    open_count,
    avg_won_amount: round(avgWon, 2),
    win_rate: rate,
    avg_cycle_days: cycle,
    per_day: cycle ? round((open_count * avgWon * rate) / cycle, 2) : 0,
  };
}

/**
 * Stage-to-stage conversion. A deal "reached" a stage if its history shows that stage or any
 * later open stage, or it was won. Lost deals count up to the furthest open stage they reached.
 */
export function stageConversion(stages: StageRow[], history: HistoryRow[]) {
  const open = stages.filter((s) => s.kind === "open").sort((a, b) => a.position - b.position);
  const pos = new Map(stages.map((s) => [s.id, s]));
  const furthest = new Map<number, number>(); // opp -> furthest open position (won = beyond last)
  const top = open.length + 1;
  for (const h of history) {
    const s = pos.get(h.to_stage_id);
    if (!s) continue;
    const p = s.kind === "won" ? top : s.kind === "lost" ? 0 : open.findIndex((o) => o.id === s.id) + 1;
    furthest.set(h.opportunity_id, Math.max(furthest.get(h.opportunity_id) ?? 0, p));
  }
  const reached = (i: number) => [...furthest.values()].filter((p) => p >= i).length;
  return open.map((s, i) => {
    const here = reached(i + 1);
    const next = reached(i + 2);
    return {
      stage: s.name,
      reached: here,
      advanced: next,
      to: i + 1 < open.length ? open[i + 1].name : "Won",
      conversion: here ? round(next / here, 4) : 0,
    };
  });
}

function monthKey(d: Date) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Forecast by close month for this month and the next `months - 1`.
 * - commit: open deals at 80%+ probability
 * - best_case: all open deals
 * - weighted: amount × probability
 * - won: deals already won that month
 * Open deals whose close date has passed are counted in the current month and flagged.
 */
export function monthlyForecast(opps: OppRow[], now = new Date(), months = 3) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const buckets = Array.from({ length: months }, (_, i) => {
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
    return { month: monthKey(d), commit: 0, best_case: 0, weighted: 0, won: 0, past_due: 0 };
  });
  const byKey = new Map(buckets.map((b) => [b.month, b]));
  for (const o of opps) {
    if (o.kind === "open" && o.close_date) {
      const close = new Date(`${o.close_date}T00:00:00Z`);
      const pastDue = close < start;
      const b = byKey.get(pastDue ? buckets[0].month : monthKey(close));
      if (!b) continue;
      b.best_case += o.amount;
      b.weighted += (o.amount * o.probability) / 100;
      if (o.probability >= 80) b.commit += o.amount;
      if (pastDue) b.past_due += 1;
    } else if (o.kind === "won" && o.closed_at) {
      const b = byKey.get(monthKey(new Date(o.closed_at)));
      if (b) b.won += o.amount;
    }
  }
  return buckets.map((b) => ({ ...b, weighted: round(b.weighted, 2) }));
}

export const ASSUMPTIONS = [
  "Weighted pipeline = Σ amount × stage probability over open deals.",
  "Win rate = won ÷ (won + lost) for deals closed in the last 180 days.",
  "Sales cycle = average days from creation to close for won deals in that window.",
  "Sales velocity = open deals × average won deal × win rate ÷ average cycle days.",
  "Stage conversion counts a deal as reaching a stage if it got there or any later stage; won deals passed every stage.",
  "Forecast months use the expected close date; past-due open deals roll into the current month.",
  "Commit = open deals at 80% probability or higher.",
];
