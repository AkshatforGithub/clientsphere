import type { Factor } from "@/lib/types";

/** Why a lead scored what it did: one row per factor, with the points it added. */
export default function ScoreFactors({ factors, score }: { factors: Factor[]; score: number }) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {factors.map((f) => (
          <tr key={f.factor} className="border-b border-dashed border-line last:border-0">
            <td className="py-1.5 pr-3">{f.detail}</td>
            <td className="py-1.5 text-right figure text-emerald">+{f.points}</td>
          </tr>
        ))}
        {!factors.length && <tr><td className="py-1.5 text-mute">No scoring signals yet.</td></tr>}
      </tbody>
      <tfoot><tr><td className="pt-2 font-medium">Score (capped at 100)</td><td className="pt-2 text-right figure font-medium">{score}</td></tr></tfoot>
    </table>
  );
}
