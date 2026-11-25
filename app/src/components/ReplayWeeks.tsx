"use client";

import { M, Signed } from "./ui";
import { weekRanges } from "@/lib/live-words";
import { fallingWeekText, type FallingWeek } from "@/lib/market";
import type { ReplaySummary } from "@/lib/replay-match";

/**
 * A replay run by date range: what ETH did and the result against holding. The weeks when ETH fell and every backtested
 * strategy trailed holding follow the table, each led by its dates so it can be matched to a row.
 */
export function ReplayWeeks({ replay, falling = [] }: { replay: ReplaySummary; falling?: FallingWeek[] }) {
  if (replay.weeks.length === 0) return null;
  const ranges = weekRanges(
    replay.weeks.map((w) => w.start),
    replay.times[replay.times.length - 1],
  );
  const rangeOf = (start: number) => ranges.find((r) => r.start === start)?.text;
  return (
    <>
      <table className="weeks">
        <thead>
          <tr>
            <th>Dates</th>
            <th className="r">ETH</th>
            <th className="r">vs just holding</th>
          </tr>
        </thead>
        <tbody>
          {replay.weeks.map((w, i) => (
            <tr key={w.start}>
              <td><M>{ranges[i].text}</M></td>
              <td className="r"><Signed value={w.ethMovePct} /></td>
              <td className="r"><Signed value={w.resultPct} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {falling.map((f) => {
        const dates = rangeOf(f.start);
        return dates ? <p key={f.start} className="note">{`${dates}: ${fallingWeekText(f)}`}</p> : null;
      })}
    </>
  );
}
