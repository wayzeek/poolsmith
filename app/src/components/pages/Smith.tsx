"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { formatEther, formatUnits } from "viem";
import { isAddress } from "viem";
import { useQuery } from "@tanstack/react-query";
import { useAccount, useDisconnect } from "wagmi";
import { vaultAbi } from "@poolsmith/abi";
import { Hallmark, Portrait } from "../art";
import { BadgeShelf } from "../Badges";
import { badgeSources, smithBadges } from "@/lib/badges";
import { Crumb, Signed, StrategyName, Loading, LoadError, M, Stat, StateBlock } from "../ui";
import { usd } from "@/lib/copy";
import { shortAddress } from "@/lib/format";
import { useBalances, useDeployment, useMarket, useRegistry, useReplay, useWorld } from "@/lib/hooks";
import { explorerOf } from "@/lib/chains";
import { num } from "@/lib/copy";
import { ETH_ICON, USDC_ICON } from "../ui";
import { replayFor } from "@/lib/replay-match";
import { shownChange, shownResult } from "@/lib/results";
import { creatorRows, MIN_RECORD_WEEKS } from "@/lib/stats";
import { useTx } from "@/lib/tx-provider";
import { usdOf } from "@/lib/position";

function NotFound({ text }: { text: string }) {
  return (
    <main id="main">
      <div className="wrap">
        <Crumb href="/leaderboard">← Leaderboard</Crumb>
        <StateBlock title="Nothing here" art action={<Link className="btn quiet" style={{ marginTop: "var(--s2)" }} href="/leaderboard">Back to leaderboard</Link>}>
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

  if (!valid) return <NotFound text="No strategies from this address." />;
  if (world.isError) return <main id="main"><div className="wrap"><Crumb href="/leaderboard">← Leaderboard</Crumb><LoadError onRetry={() => void world.refetch()} /></div></main>;
  if (!world.data) return <main id="main"><div className="wrap"><Crumb href="/leaderboard">← Leaderboard</Crumb><Loading what="creator" /></div></main>;
  const row = creatorRows(world.data.views).find((c) => c.address.toLowerCase() === addr.toLowerCase());
  if (!row && !own) return <NotFound text="No strategies from this address." />;

  const readyUsd = ready.data && market.data ? usdOf(Number(ready.data.r0) * market.data.price + Number(ready.data.r1)) : 0;
  const nothing = !ready.data || (ready.data.r0 === 0n && ready.data.r1 === 0n);

  const claim = () =>
    deployment &&
    run({
      kind: "claim",
      chainId,
      calls: [{ address: deployment.vault, abi: vaultAbi, functionName: "claimRoyalties", args: [addr as `0x${string}`] }],
      pending: "Withdrawing earnings.",
      ok: "Earnings withdrawn.",
      fail: "Withdrawal failed.",
    });
  const retire = (id: number, name: string) =>
    deployment &&
    run({
      kind: "retire",
      chainId,
      calls: [{ address: deployment.vault, abi: vaultAbi, functionName: "retire", args: [BigInt(id)] }],
      pending: "Closing to new deposits.",
      ok: `${name} is closed.`,
      fail: "Failed.",
    });

  const sources = new Map([...badgeSources(row?.strategies ?? [])].map(([k, v]) => [k, v.map((s) => ({ id: s.id }))] as const));
  const next = !row ? "" : row.rank === "Apprentice" ? `Next rank: a strategy with ${MIN_RECORD_WEEKS} weeks of record (best: ${row.bestWeeks}).` : row.rank === "Journeyman" ? "Next rank: beat holding after the cut." : "Top rank.";

  return (
    <main id="main">
      <div className="wrap">
        <Crumb href="/leaderboard">← Leaderboard</Crumb>
        <div className="cellflex" style={{ gap: "var(--s3)", alignItems: "flex-end" }}>
          <Portrait address={addr} size="lg" />
          <h1 className="nn">{shortAddress(addr)}</h1>
        </div>
        {own ? <YourWallet address={addr as `0x${string}`} /> : null}
        {!row ? (
          <StateBlock title="No strategies yet" action={<Link className="btn primary" style={{ marginTop: "var(--s2)" }} href="/create">Forge a strategy</Link>}>
            Strategies you forge show up here.
          </StateBlock>
        ) : (
        <>
        <p className="muted" style={{ marginTop: "var(--s1)" }}>{row.rank}. {next}</p>
        <div className="strip strip3" style={{ marginTop: "var(--s4)" }}>
          <Stat label="Earned" big><M>{usd(row.earned, 2)}</M></Stat>
          {own ? <Stat label="Ready"><M>{usd(readyUsd, 2)}</M></Stat> : null}
        </div>
        {own ? (
          <p style={{ marginTop: "var(--s2)" }}>
            <button className="btn quiet sm" disabled={nothing || pendingKind === "claim"} onClick={() => void claim()}>Withdraw earnings</button>
          </p>
        ) : null}
        <section className="sec">
          <BadgeShelf earned={smithBadges(row.strategies)} sources={sources} />
        </section>
        <section className="sec">
          <table>
            <thead>
              <tr><th>Strategy</th><th className="r">Change</th><th className="r">vs holding</th><th className="r">Record</th><th className="r"></th></tr>
            </thead>
            <tbody>
              {row.strategies.map((v) => {
                const rp = replay.data ? replayFor(v.strategy.config, replay.data.data, replay.data.settings) : null;
                const res = shownResult(v, rp);
                const closed = v.status === "retired";
                return (
                  <tr key={v.id}>
                    <td>
                      <div className="cellflex" style={{ gap: "var(--s1)" }}>
                        <Hallmark seed={v.hallmark} size={24} />
                        <div>
                          <StrategyName view={v} link copyLine />
                          {closed ? <span className="sub">Closed</span> : null}
                        </div>
                      </div>
                    </td>
                    <td className="r"><Signed value={shownChange(v, rp)?.pct ?? null} /></td>
                    <td className="r">
                      <Signed value={res?.pct ?? null} />
                      {res?.source === "replay" ? <span className="inl">replay</span> : null}
                    </td>
                    <td className="r"><M>{`${v.weeks} of ${MIN_RECORD_WEEKS} weeks`}</M></td>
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
        </section>
        </>
        )}
      </div>
      {confirm ? (
        <div className="scrim" onClick={() => setConfirm(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mt" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && setConfirm(null)}>
            <h3 id="mt">Stop new deposits to {confirm.name}?</h3>
            <p className="muted">This can&apos;t be undone. Depositors can still withdraw.</p>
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

/** Your wallet, on your own page: balances, copy, explorer, disconnect. */
function YourWallet({ address }: { address: `0x${string}` }) {
  const { disconnect } = useDisconnect();
  const { chainId } = useDeployment();
  const bal = useBalances();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const explorer = explorerOf(chainId);
  return (
    <section className="sec" aria-label="Your wallet" style={{ marginTop: "var(--s4)" }}>
      <h2>Your wallet</h2>
      <div className="walletrows">
        <div className="bal"><span className="tokpair">{ETH_ICON}ETH</span><span className="nn">{bal.eth !== undefined ? `${Number(formatEther(bal.eth)).toFixed(4)} ETH` : "…"}</span></div>
        <div className="bal"><span className="tokpair">{USDC_ICON}USDC</span><span className="nn">{bal.usdc !== undefined ? `${num(Number(formatUnits(bal.usdc, 6)), 2)} USDC` : "…"}</span></div>
      </div>
      <p className="walletacts">
        <button
          className="link"
          onClick={() => {
            void navigator.clipboard?.writeText(address);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy address"}
        </button>
        {explorer ? (
          <a className="link" href={`${explorer}/address/${address}`} target="_blank" rel="noopener">
            View on explorer ↗
          </a>
        ) : null}
        <button className="link" onClick={() => disconnect()}>Disconnect</button>
      </p>
    </section>
  );
}
