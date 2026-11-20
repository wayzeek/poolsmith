"use client";

import { M, Signed } from "./ui";
import { fmtDay } from "@/lib/format";
import type { ReplaySummary } from "@/lib/replay-match";

/** A replay run, week by week and in total: what ETH did, what the money did, and the result against holding. */
export function ReplayWeeks({ replay }: { replay: ReplaySummary }) {
  if (replay.weeks.length === 0) return null;
  const eth = (replay.endPrice / replay.startPrice - 1) * 100;
  return (
    <table className="weeks">
      <thead>
        <tr>
          <th>Week</th>
          <th className="r">ETH</th>
          <th className="r">Your money</th>
          <th className="r">vs just holding</th>
        </tr>
      </thead>
      <tbody>
        {replay.weeks.map((w) => (
          <tr key={w.start}>
            <td><M>{fmtDay(w.start)}</M></td>
            <td className="r"><Signed value={w.ethMovePct} /></td>
            <td className="r"><Signed value={w.changePct} /></td>
            <td className="r"><Signed value={w.resultPct} /></td>
          </tr>
        ))}
        <tr className="total">
          <td>Total</td>
          <td className="r"><Signed value={eth} /></td>
          <td className="r"><Signed value={replay.changePct} /></td>
          <td className="r"><Signed value={replay.resultPct} /></td>
        </tr>
      </tbody>
    </table>
  );
}
