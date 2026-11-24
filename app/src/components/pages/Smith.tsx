"use client";

import Link from "next/link";
import { RowPiece, pieceSlot } from "../RowPiece";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { formatEther, formatUnits } from "viem";
import { isAddress } from "viem";
import { useQuery } from "@tanstack/react-query";
import { useDisconnect } from "wagmi";
import { useWallet } from "@/lib/wallet";
import { vaultAbi } from "@poolsmith/abi";
import { gearOf, Portrait } from "../art";
import { BadgeShelf } from "../Badges";
import { badgeSources, smithBadges } from "@/lib/badges";
import { BacktestNote, Signed, StrategyName, Loading, LoadError, M, Stat, StateBlock } from "../ui";
import { usd } from "@/lib/copy";
import { shortAddress } from "@/lib/format";
import { useBalances, useDeployment, useMarket, usePositions, useRegistry, useReplay, useWorld } from "@/lib/hooks";
import { explorerOf } from "@/lib/chains";
import { num } from "@/lib/copy";
import { ETH_ICON, USDC_ICON } from "../ui";
import { replayFor } from "@/lib/replay-match";
import { backtestSummary, shownChange, shownResult } from "@/lib/results";
import { liveForText, rankedText } from "@/lib/live-words";
import { creatorRows, RANKS, rankedFrom, type CreatorRank } from "@/lib/stats";
import { Tip } from "../Tip";
import { useTx } from "@/lib/tx-provider";
import { usdOf } from "@/lib/position";

function NotFound() {
  return (
    <main id="main">
      <div className="wrap">
        <StateBlock title="Nothing here" art action={<Link className="btn quiet" style={{ marginTop: "var(--s2)" }} href="/leaderboard">Back to leaderboard</Link>} />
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
  const { address } = useWallet();
  const { deployment, client, chainId } = useDeployment();
  const { run, pendingKind } = useTx();
  const [confirm, setConfirm] = useState<{ id: number; name: string } | null>(null);
  const valid = isAddress(addr);
  const positions = usePositions(valid ? (addr as `0x${string}`) : undefined);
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

  if (!valid) return <NotFound />;
  if (world.isError) return <main id="main"><div className="wrap"><LoadError onRetry={() => void world.refetch()} /></div></main>;
  if (!world.data) return <main id="main"><div className="wrap"><Loading what="creator" /></div></main>;
  const now = world.data.now;
  const row = creatorRows(world.data.views, now).find((c) => c.address.toLowerCase() === addr.toLowerCase());
  const slot = pieceSlot(row?.strategies ?? []);
  const bt = backtestSummary((row?.strategies ?? []).map((v) => ({ view: v, replay: replay.data ? replayFor(v.strategy.config, replay.data.data, replay.data.settings) : null })));
  if (!row && !own) return <NotFound />;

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

  const sources = new Map([...badgeSources(row?.strategies ?? [], now)].map(([k, v]) => [k, v.map((s) => ({ id: s.id }))] as const));
  const rank = row ? row.rank : null;
  const mine = own && world.data && positions.data ? world.data.views.filter((v) => positions.data!.has(v.id)) : [];
  const invested = mine.reduce((n, v) => n + positions.data!.get(v.id)!.have, 0);
  return (
    <main id="main">
      <div className="wrap">
        <div className="profhead">
          <Portrait address={addr} size="lg" />
          <div>
            <div className="profaddr">
              <h1 className="nn">{shortAddress(addr)}</h1>
              <AddressTools address={addr as `0x${string}`} />
            </div>
            <p className="muted">{rank ?? (own ? "No rank yet. Forge a strategy to become an Apprentice." : "No rank yet")}</p>
          </div>
          {own ? <DisconnectLink /> : null}
        </div>

        <div className={`strip ${own ? (row ? "" : "strip4") : "strip3"}`} style={{ marginTop: "var(--s4)" }}>
          <Stat label="Earned as creator" big><M>{usd(row?.earned ?? 0, 2)}</M></Stat>
          {own ? <WalletStat /> : null}
          {own ? (
            <Stat label="In strategies">
              <M>{usd(invested)}</M>{" "}
              {mine.length ? <Link className="link note" href="/positions">My positions</Link> : null}
            </Stat>
          ) : null}
          <Stat label="Strategies forged"><M>{String(row?.strategies.length ?? 0)}</M></Stat>
          {!own ? <Stat label="Depositors"><M>{String((row?.strategies ?? []).reduce((n, v) => n + v.depositors, 0))}</M></Stat> : null}
          {own && row ? (
            <Stat label="Ready to withdraw">
              <M>{usd(readyUsd, 2)}</M>{" "}
              <button className="link note" disabled={nothing || pendingKind === "claim"} onClick={() => void claim()}>Withdraw</button>
            </Stat>
          ) : null}
        </div>

        <section className="sec">
          <h2>Rank</h2>
          <RankLadder rank={rank} own={own} address={addr} />
        </section>

        <section className="sec">
          <h2>Badges</h2>
          <BadgeShelf earned={row ? smithBadges(row.strategies, now) : []} sources={sources} />
        </section>

        <section className="sec">
          <h2>Strategies</h2>
          {!row ? (
            <p className="emptyline">
              <span className="muted">{own ? "You haven't forged a strategy yet." : "No strategies yet."}</span>
              {own ? <Link className="btn primary" href="/create">Forge a strategy</Link> : null}
            </p>
          ) : (
          <>
          <table style={{ marginTop: "var(--s3)" }}>
            <thead>
              <tr><th>Strategy</th><th className="r">Return</th><th className="r">vs just holding</th><th className="r">Record</th><th className="r"></th></tr>
            </thead>
            <tbody>
              {row.strategies.map((v) => {
                const rp = replay.data ? replayFor(v.strategy.config, replay.data.data, replay.data.settings) : null;
                const res = shownResult(v, rp);
                const closed = v.status === "retired";
                const from = rankedFrom(v, now);
                return (
                  <tr key={v.id}>
                    <td>
                      <div className="cellflex" style={{ gap: "var(--s1)" }}>
                        <RowPiece view={v} slot={slot} />
                        <div>
                          <StrategyName view={v} link copyLine />
                          {closed ? <span className="sub">Closed</span> : null}
                        </div>
                      </div>
                    </td>
                    <td className="r"><Signed value={shownChange(v, rp)?.pct ?? null} /></td>
                    <td className="r">
                      <Signed value={res?.pct ?? null} />
                      {!bt.all && res?.source === "replay" ? <span className="sub">backtest</span> : null}
                    </td>
                    <td className="r">
                      {liveForText(Math.max(0, now - v.launchedAt))}
                      {from ? <span className="sub">{rankedText(from)}</span> : null}
                    </td>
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
          {bt.any ? <BacktestNote some={!bt.all} weeks={bt.weeks} /> : null}
          </>
          )}
        </section>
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


/** Your balances, as one stat in the strip. */
function WalletStat() {
  const bal = useBalances();
  return (
    <Stat label="Wallet">
      <span className="walletmini">
        <span className="tokpair">{ETH_ICON}<M>{bal.eth !== undefined ? `${Number(formatEther(bal.eth)).toFixed(4)} ETH` : "…"}</M></span>
        <span className="tokpair">{USDC_ICON}<M>{bal.usdc !== undefined ? `${num(Number(formatUnits(bal.usdc, 6)), 2)} USDC` : "…"}</M></span>
      </span>
    </Stat>
  );
}

/** Copy and explorer as small icon buttons beside the address, the way wallets show them. */
function AddressTools({ address }: { address: `0x${string}` }) {
  const { chainId } = useDeployment();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const explorer = explorerOf(chainId);
  return (
    <span className="addrtools">
      <Tip text={copied ? "Copied" : "Copy address"}>
        <button
          className="iconbtn"
          aria-label="Copy address"
          onClick={() => {
            void navigator.clipboard?.writeText(address);
            setCopied(true);
          }}
        >
          {copied ? (
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><rect x="5.5" y="5.5" width="8" height="8" fill="none" stroke="currentColor" /><path d="M10.5 3.5v-1h-8v8h1" fill="none" stroke="currentColor" /></svg>
          )}
        </button>
      </Tip>
      {explorer ? (
        <Tip text="View on explorer">
          <a className="iconbtn" aria-label="View on explorer" href={`${explorer}/address/${address}`} target="_blank" rel="noopener">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M6.5 3.5h-3v9h9v-3M9 3.5h3.5V7M12.5 3.5L7 9" fill="none" stroke="currentColor" /></svg>
          </a>
        </Tip>
      ) : null}
    </span>
  );
}

function DisconnectLink() {
  const { disconnect } = useDisconnect();
  return <button className="link muted profout" onClick={() => disconnect()}>Disconnect</button>;
}


/** The three ranks in order, the one held in ink and the rest faint, each with how to reach it. */
function RankLadder({ rank, own, address }: { rank: CreatorRank | null; own: boolean; address: string }) {
  const at = rank ? RANKS.findIndex((r) => r.name === rank) : -1;
  return (
    <ol className="ladder">
      {RANKS.map((r, i) => (
        <li key={r.name} className={i <= at ? "held" : undefined} aria-current={i === at ? "step" : undefined}>
          <span className="rung"><Portrait address={address} gear={gearOf(r.name)} />{r.name}</span>
          <span className="note">{i <= at ? (i === at ? (own ? "Your rank" : "Current rank") : "Reached") : r.rule}</span>
        </li>
      ))}
    </ol>
  );
}
