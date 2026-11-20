"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { isAddress } from "viem";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { vaultAbi } from "@poolsmith/abi";
import { Hallmark, Portrait } from "../art";
import { Crumb, StrategyName, Loading, LoadError, M, Row, Stat, StateBlock } from "../ui";
import { HALLMARK_GLOSS, sgn, usd } from "@/lib/copy";
import { shortAddress } from "@/lib/format";
import { useDeployment, useMarket, useRegistry, useReplay, useWorld } from "@/lib/hooks";
import { replayFor } from "@/lib/replay-match";
import { shownResult } from "@/lib/results";
import { creatorRows, MIN_RECORD_WEEKS } from "@/lib/stats";
import { useTx } from "@/lib/tx-provider";
import { usdOf } from "@/lib/position";

function NotFound({ text }: { text: string }) {
  return (
    <main id="main">
      <div className="wrap">
        <Crumb href="/rankings">← Rankings</Crumb>
        <StateBlock title="Nothing at this address" art action={<Link className="btn quiet" style={{ marginTop: "var(--s2)" }} href="/rankings">Back to rankings</Link>}>
          {text}
        </StateBlock>
      </div>
    </main>
  );
}

export function SmithPage() {
  const params = useParams<{ address: string }>();
  const addr = params.address;
  const world = useWorld();
  const reg = useRegistry();
  const replay = useReplay();
  const market = useMarket();
  const { address } = useAccount();
  const { deployment, client, chainId } = useDeployment();
  const { run, pendingKind } = useTx();
  const [confirm, setConfirm] = useState<{ id: number; name: string } | null>(null);
  const valid = isAddress(addr);
  const own = valid && !!address && address.toLowerCase() === addr.toLowerCase();

  const ready = useQuery({
    queryKey: ["royalties", chainId, addr],
    enabled: own && !!client && !!deployment,
    refetchInterval: 15_000,
    queryFn: async () => {
      const [r0, r1] = await client!.readContract({ address: deployment!.vault, abi: vaultAbi, functionName: "royaltiesOf", args: [address!] });
      return { r0, r1 };
    },
  });

  if (!valid) return <NotFound text="This creator has not made a strategy, or the link is wrong." />;
  if (world.isError) return <main id="main"><div className="wrap"><Crumb href="/rankings">← Rankings</Crumb><LoadError onRetry={() => void world.refetch()} /></div></main>;
  if (!world.data) return <main id="main"><div className="wrap"><Crumb href="/rankings">← Rankings</Crumb><Loading what="creator" /></div></main>;
  const row = creatorRows(world.data.views).find((c) => c.address.toLowerCase() === addr.toLowerCase());
  if (!row) return <NotFound text="This creator has not made a strategy, or the link is wrong." />;

  const readyUsd = ready.data && market.data ? usdOf(Number(ready.data.r0) * market.data.price + Number(ready.data.r1)) : 0;
  const nothing = !ready.data || (ready.data.r0 === 0n && ready.data.r1 === 0n);

  const claim = () =>
    deployment &&
    run({
      kind: "claim",
      chainId,
      calls: [{ address: deployment.vault, abi: vaultAbi, functionName: "claimRoyalties", args: [addr as `0x${string}`] }],
      pending: "Withdrawing your earnings.",
      ok: "Your earnings are in your wallet.",
      fail: "The withdrawal failed. Nothing moved; you paid only the network fee.",
    });
  const retire = (id: number, name: string) =>
    deployment &&
    run({
      kind: "retire",
      chainId,
      calls: [{ address: deployment.vault, abi: vaultAbi, functionName: "retire", args: [BigInt(id)] }],
      pending: "Closing the strategy to new deposits.",
      ok: `${name} is closed to new deposits.`,
      fail: "The transaction failed. Nothing changed; you paid only the network fee.",
    });

  const next = row.rank === "Apprentice" ? `Next: Journeyman, which needs a strategy with ${MIN_RECORD_WEEKS} weeks of record; the best here has ${row.bestWeeks}.` : row.rank === "Journeyman" ? "Next: Master, which needs such a strategy to be ahead of holding after the creator's cut." : "The highest rank.";

  return (
    <main id="main">
      <div className="wrap">
        <Crumb href="/rankings">← Rankings</Crumb>
        <div className="cellflex" style={{ gap: "var(--s3)", alignItems: "flex-end" }}>
          <Portrait address={addr} size="lg" />
          <h1 className="nn">{shortAddress(addr)}</h1>
        </div>
        <p className="muted" style={{ marginTop: "var(--s1)" }}>Creator, also called a smith. Rank: {row.rank}. {next}</p>
        <div className="strip strip3" style={{ marginTop: "var(--s4)" }}>
          <Stat label="Earned as creator's cut" big><M>{usd(row.earned, 2)}</M></Stat>
          {own ? <Stat label="Ready to withdraw"><M>{usd(readyUsd, 2)}</M></Stat> : null}
        </div>
        {own ? (
          <p className="note" style={{ marginTop: "var(--s2)", maxWidth: 560 }}>
            {ready.data && nothing ? "Nothing to withdraw yet: the cut is only taken from a depositor's gain over holding. " : ""}
            <button className="btn quiet sm" style={{ marginLeft: "var(--s2)" }} disabled={nothing || pendingKind === "claim"} onClick={() => void claim()}>Withdraw earnings</button>
          </p>
        ) : (
          <p className="note" style={{ marginTop: "var(--s2)", maxWidth: 560 }}>The cut is only taken from a depositor&apos;s gain over holding, so a strategy that trails holding pays its creator nothing.</p>
        )}
        <section className="sec">
          <h2>Strategies</h2>
          <table style={{ marginTop: "var(--s3)" }}>
            <thead>
              <tr><th>Strategy</th><th className="r">Result vs holding, %</th><th className="r">Record, weeks</th><th className="r"></th></tr>
            </thead>
            <tbody>
              {row.strategies.map((v) => {
                const res = shownResult(v, replay.data ? replayFor(v.strategy.config, replay.data.data, replay.data.settings) : null);
                const closed = v.status === "retired";
                return (
                  <tr key={v.id}>
                    <td>
                      <div className="cellflex">
                        <Hallmark seed={v.hallmark} size={32} />
                        <div>
                          <StrategyName view={v} link copyLine />
                          <span className="sub">{closed ? "Closed to new deposits" : "Open for deposits"}</span>
                        </div>
                      </div>
                    </td>
                    <td className="r">
                      {res ? <M>{sgn(res.pct)}</M> : "—"}
                      {res?.source === "replay" ? <span className="sub">replayed week</span> : null}
                    </td>
                    <td className="r"><M>{`${v.weeks} of ${MIN_RECORD_WEEKS}`}</M></td>
                    <td className="r">
                      {own ? (
                        <span style={{ display: "inline-flex", gap: "var(--s3)", alignItems: "center" }}>
                          <Link className="link" href={`/create?from=${v.id}`}>New version</Link>
                          <button className="btn quiet sm" disabled={closed || pendingKind === "retire"} onClick={() => setConfirm({ id: v.id, name: reg.label(v) })}>Stop new deposits</button>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="note" style={{ marginTop: "var(--s2)" }}>The stamp beside each name is its hallmark. {HALLMARK_GLOSS}</p>
          {own ? (
            <div className="rows" style={{ marginTop: "var(--s4)" }}>
              <Row k="New version">A new strategy with changed rules, linked to this one. The old one keeps running; the new one starts with an empty record.</Row>
              <Row k="Stop new deposits">Closes a strategy to new deposits for good. This cannot be undone. Depositors can always withdraw.</Row>
            </div>
          ) : (
            <p className="note" style={{ marginTop: "var(--s2)" }}>Only the creator&apos;s own wallet can stop new deposits, make a new version or withdraw earnings here.</p>
          )}
        </section>
      </div>
      {confirm ? (
        <div className="scrim" onClick={() => setConfirm(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mt" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && setConfirm(null)}>
            <h3 id="mt">Stop new deposits to {confirm.name}</h3>
            <p className="muted">This closes {confirm.name} to new deposits for good. Depositors can still withdraw at any time. This can&apos;t be undone.</p>
            <div className="acts">
              <button className="btn quiet" onClick={() => setConfirm(null)} autoFocus>Cancel</button>
              <button className="btn primary" onClick={() => { void retire(confirm.id, confirm.name); setConfirm(null); }}>Stop new deposits</button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
