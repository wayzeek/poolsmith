"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConnect } from "wagmi";
import { useWallet } from "@/lib/wallet";
import { Hallmark } from "../art";
import { Armoury } from "../Armoury";
import { CreatorCell, Signed, StrategyName, Loading, LoadError, M, Stat, StateBlock } from "../ui";
import { usd } from "@/lib/copy";
import { useDeployment, usePositions, useWorld } from "@/lib/hooks";

export function Positions() {
  const { address, isConnected } = useWallet();
  const { connect, connectors } = useConnect();
  const router = useRouter();
  const world = useWorld();
  const positions = usePositions(address);
  const { wrongChain } = useDeployment();

  if (!isConnected)
    return (
      <main id="main">
        <div className="wrap">
          <h1>My positions</h1>
          <StateBlock
            title="Connect your wallet"
            action={<button className="btn primary" style={{ marginTop: "var(--s2)" }} onClick={() => connect({ connector: connectors[0] })}>Connect wallet</button>}
          />
        </div>
      </main>
    );

  let body;
  if (world.isError || positions.isError) body = <LoadError onRetry={() => { void world.refetch(); void positions.refetch(); }} />;
  else if (!world.data || positions.isLoading || !positions.data) body = <Loading what="your deposits" />;
  else {
    const mine = world.data.views.filter((v) => positions.data.has(v.id));
    if (mine.length === 0)
      body = (
        <StateBlock
          title="No deposits yet"
          art
          action={<Link className="btn primary" style={{ marginTop: "var(--s2)" }} href="/">Choose a strategy</Link>}
        >
          {wrongChain ? "Your wallet is on another network. Switch to see your deposits." : null}
        </StateBlock>
      );
    else {
      const all = mine.map((v) => positions.data.get(v.id)!);
      const put = all.reduce((n, p) => n + p.putIn, 0);
      const now = all.reduce((n, p) => n + p.have, 0);
      // Net of the creator's cut, from the same figures as the rows, so the totals agree with the table.
      const kept = all.reduce((n, p) => n + p.have - p.cutNow, 0);
      const known = all.every((p) => p.putInKnown);
      const hold = all.reduce((n, p) => n + p.hold, 0);
      body = (
        <>
          <div className="strip strip4" style={{ marginTop: "var(--s4)" }}>
            <Stat label="Value" big><M>{usd(now)}</M></Stat>
            <Stat label="Put in"><M>{known ? usd(put) : "—"}</M></Stat>
            <Stat label="Your money"><Signed value={known && put > 0 ? (kept / put - 1) * 100 : null} /></Stat>
            <Stat label="vs just holding"><Signed value={hold > 0 ? (kept / hold - 1) * 100 : null} /></Stat>
          </div>
          <Armoury views={mine} label="The pieces you hold" />
          <table style={{ marginTop: "var(--s4)" }}>
            <thead>
              <tr>
                <th>Strategy</th>
                <th>Creator</th>
                <th className="r">Put in</th>
                <th className="r">Value</th>
                <th className="r">Your money</th>
                <th className="r">vs just holding</th>
                <th className="r"></th>
              </tr>
            </thead>
            <tbody>
              {mine.map((v) => {
                const p = positions.data.get(v.id)!;
                return (
                  <tr key={v.id} className="row2" onClick={(e) => !(e.target as HTMLElement).closest("a") && router.push(`/strategy/${v.id}`)}>
                    <td><div className="cellflex" style={{ gap: "var(--s1)" }}><Hallmark seed={v.hallmark} size={24} /><div><StrategyName view={v} link copyLine /></div></div></td>
                    <td><CreatorCell address={v.smith} /></td>
                    <td className="r"><M>{p.putInKnown ? usd(p.putIn) : "—"}</M></td>
                    <td className="r"><M>{usd(p.have)}</M></td>
                    <td className="r"><Signed value={p.changePct} /></td>
                    <td className="r"><Signed value={p.resultPct} /></td>
                    <td className="r"><Link className="link" href={`/strategy/${v.id}?tab=withdraw`}>Manage</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      );
    }
  }
  const isCreator = world.data?.views.some((v) => address && v.smith.toLowerCase() === address.toLowerCase());
  return (
    <main id="main">
      <div className="wrap">
        <h1>My positions</h1>
        {body}
        {isCreator ? <p style={{ marginTop: "var(--s4)" }}><Link className="link" href={`/smith/${address}`}>Your creator page</Link></p> : null}
      </div>
    </main>
  );
}
