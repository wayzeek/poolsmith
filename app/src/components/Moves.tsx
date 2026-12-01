"use client";

import { addressName, explorerOf } from "@/lib/chains";
import { usd } from "@/lib/copy";
import { useDeployment, useEthUsd, useMoves, useWorld } from "@/lib/hooks";
import { agoText } from "@/lib/meta";
import { paidText, paidUsd, type Move } from "@/lib/moves";
import { useWallet } from "@/lib/wallet";
import { Tip } from "./Tip";
import { AddressLink, M } from "./ui";

const IN_SWAP =
  "A trade through the pool asked to move the band on its way through. The rules allowed it, so the band moved. The strategy pays for the gas from its own budget while that budget lasts.";
const BY_HAND = "Anyone can move the band once the rules allow it. The strategy pays them for the gas from its own budget while that budget lasts.";

/** The strategy's latest rebalances: proof that nobody runs it, only its rules. */
export function Moves({ id, trigger }: { id: number; trigger: string }) {
  const moves = useMoves(id);
  const world = useWorld();
  const now = world.data?.now;
  const list = moves.data;
  const gap = { marginTop: "var(--s3)" };
  return (
    <section className="sec">
      <h2>Moves</h2>
      <p className="say">Nobody manages this strategy, the creator included. Its rules alone decide when the band may move, and then anyone can move it.</p>
      {moves.isError || world.isError ? (
        <p className="muted" style={gap}>Moves could not be read. They will show on the next refresh.</p>
      ) : !list ? (
        <p className="muted" style={gap}>Loading moves…</p>
      ) : list.length === 0 ? (
        <p className="muted" style={gap}>{`No moves yet. The band moves back once ETH is ${trigger}% from the middle of the band.`}</p>
      ) : (
        <ol className="sequence latest">
          {list.map((m, i) => (
            <MoveItem key={`${m.tx}:${m.logIndex}`} m={m} before={list[i + 1]} now={now} />
          ))}
        </ol>
      )}
    </section>
  );
}

function MoveItem({ m, before, now }: { m: Move; before: Move | undefined; now: number | undefined }) {
  const { chainId, deployment } = useDeployment();
  const { address } = useWallet();
  const ethUsd = useEthUsd();
  const base = explorerOf(chainId);
  const when = m.time !== null && now !== undefined ? `${agoText(now - m.time)} ago` : `Block ${m.block}`;
  const you = !!address && address.toLowerCase() === m.caller.toLowerCase();
  // Direction from the band it replaced; the oldest move listed has nothing shown before it.
  const dir = before ? (m.low + m.high > before.low + before.high ? "up" : "down") : null;
  return (
    <li>
      <h3>
        {base ? (
          <a className="link" href={`${base}/tx/${m.tx}`} target="_blank" rel="noopener">{when}</a>
        ) : (
          when
        )}
      </h3>
      <p>
        {dir ? `Moved ${dir}. ` : ""}
        {"New band "}
        <M>{`${usd(m.low)} to ${usd(m.high)}`}</M>
        {". "}
        <Tip focusable text={m.inSwap ? IN_SWAP : BY_HAND}>
          <span className="rulename">{m.inSwap ? "During a trade" : "By hand"}</span>
        </Tip>
        {" by "}
        {you ? "you" : <AddressLink address={m.caller} chainId={chainId} name={addressName(deployment, m.caller)} />}
        {ethUsd !== null ? `, ${paidText(paidUsd(m, ethUsd))}.` : "."}
      </p>
    </li>
  );
}
