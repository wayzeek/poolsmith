"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAccount, useConnect } from "wagmi";
import { Hallmark } from "../art";
import { CreatorCell, StrategyName, Loading, LoadError, M, Stat, StateBlock } from "../ui";
import { CUT_SHORT, num, sgn, usd } from "@/lib/copy";
import { useDeployment, usePositions, useWorld } from "@/lib/hooks";

export function Money() {
  const { address, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const router = useRouter();
  const world = useWorld();
  const positions = usePositions(address);
  const { wrongChain } = useDeployment();

  if (!isConnected)
    return (
      <main id="main">
        <div className="wrap">
          <h1>Your money</h1>
          <StateBlock
            title="Connect your wallet to see your deposits"
            action={<button className="btn primary" style={{ marginTop: "var(--s2)" }} onClick={() => connect({ connector: connectors[0] })}>Connect wallet</button>}
          >
            This page lists what you have in each strategy and how it compares with holding.
          </StateBlock>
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
          title="You have no money in any strategy"
          art
          action={<Link className="btn primary" style={{ marginTop: "var(--s2)" }} href="/">Choose a strategy</Link>}
        >
          {wrongChain ? "Your wallet is on a different network from Poolsmith. Switch network to see your deposits." : "Choose a strategy, read its rules, and deposit when you are ready."}
        </StateBlock>
      );
    else {
      const all = mine.map((v) => positions.data.get(v.id)!);
      const put = all.reduce((n, p) => n + p.putIn, 0);
      const now = all.reduce((n, p) => n + p.have, 0);
      const hold = all.reduce((n, p) => n + p.hold, 0);
      body = (
        <>
          <div className="strip strip3" style={{ marginTop: "var(--s4)" }}>
            <Stat label="Value now" big><M>{usd(now)}</M></Stat>
            <Stat label="You deposited"><M>{usd(put)}</M></Stat>
            <Stat label="Your result vs holding"><M>{hold > 0 ? `${sgn((now / hold - 1) * 100)}%` : "—"}</M></Stat>
          </div>
          <table style={{ marginTop: "var(--s4)" }}>
            <thead>
              <tr>
                <th>Strategy</th>
                <th>Creator</th>
                <th className="r">Your deposit, $</th>
                <th className="r">Value now, $</th>
                <th className="r">Result vs holding, %</th>
                <th className="r"></th>
              </tr>
            </thead>
            <tbody>
              {mine.map((v) => {
                const p = positions.data.get(v.id)!;
                return (
                  <tr key={v.id} className="row2" onClick={(e) => !(e.target as HTMLElement).closest("a") && router.push(`/strategy/${v.id}`)}>
                    <td><div className="cellflex"><Hallmark seed={v.hallmark} size={32} /><div><StrategyName view={v} link copyLine /></div></div></td>
                    <td><CreatorCell address={v.smith} /></td>
                    <td className="r"><M>{num(p.putIn)}</M></td>
                    <td className="r"><M>{num(p.have)}</M></td>
                    <td className="r"><M>{p.resultPct === null ? "—" : sgn(p.resultPct)}</M></td>
                    <td className="r"><Link className="link" href={`/strategy/${v.id}?tab=withdraw`}>Manage</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="note" style={{ marginTop: "var(--s2)" }}>Creator&apos;s cut is {CUT_SHORT}</p>
        </>
      );
    }
  }
  const isCreator = world.data?.views.some((v) => address && v.smith.toLowerCase() === address.toLowerCase());
  return (
    <main id="main">
      <div className="wrap">
        <h1>Your money</h1>
        {body}
        {isCreator ? <p style={{ marginTop: "var(--s4)" }}><Link className="link" href={`/smith/${address}`}>Your creator page</Link></p> : null}
      </div>
    </main>
  );
}
