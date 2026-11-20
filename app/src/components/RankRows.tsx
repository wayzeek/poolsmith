"use client";

import { gearOf, Portrait } from "./art";
import { RANKS } from "@/lib/stats";

/** Any address works: the rows only borrow one face to show each rank's gear on. */
const EXAMPLE_SMITH = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";

/** The three ranks with the gear each wears and how to reach it, for the leaderboard and How it works. */
export function RankRows() {
  return (
    <div className="rows rankrows">
      {RANKS.map((r) => (
        <div key={r.name} className="row">
          <div className="k">
            <Portrait address={EXAMPLE_SMITH} gear={gearOf(r.name)} />
            {r.name}
          </div>
          <div className="v">
            {r.rule} <span className="note">Wears {r.gear}.</span>
          </div>
        </div>
      ))}
    </div>
  );
}
