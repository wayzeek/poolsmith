"use client";

import { explorerOf } from "@/lib/chains";
import { usd } from "@/lib/copy";
import { useDeployment, useEthUsd, useMoves, useWorld } from "@/lib/hooks";
import { agoText } from "@/lib/meta";
import { paidText, paidUsd, type Move } from "@/lib/moves";
import { useWallet } from "@/lib/wallet";
import { Tip } from "./Tip";
import { AddressLink, Fold, M, Row } from "./ui";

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
      {moves.isError || world.isError ? (
        <p className="muted" style={gap}>Moves could not be read. They will show on the next refresh.</p>
      ) : !list ? (
        <p className="muted" style={gap}>Loading moves…</p>
      ) : list.length === 0 ? (
        <p className="muted" style={gap}>{`No moves yet. The band moves back once ETH is ${trigger}% from the middle of the band.`}</p>
      ) : (
        <div className="rows" style={gap}>
          {list.map((m) => (
            <MoveRow key={`${m.tx}:${m.logIndex}`} m={m} now={now} />
          ))}
        </div>
      )}
      <Fold summary="Who moves the band">
        Nobody manages this strategy, the creator included. Its rules alone decide when the band may move, and then anyone can move it.
      </Fold>
    </section>
  );
}

function MoveRow({ m, now }: { m: Move; now: number | undefined }) {
  const { chainId } = useDeployment();
  const { address } = useWallet();
  const ethUsd = useEthUsd();
  const base = explorerOf(chainId);
  const when = m.time !== null && now !== undefined ? `${agoText(now - m.time)} ago` : `Block ${m.block}`;
  const you = !!address && address.toLowerCase() === m.caller.toLowerCase();
  return (
    <Row
      k={
        base ? (
          <a className="link" href={`${base}/tx/${m.tx}`} target="_blank" rel="noopener">
            {when}
          </a>
        ) : (
          when
        )
      }
      note={
        <>
          <Tip focusable text={m.inSwap ? IN_SWAP : BY_HAND}>
            <span className="rulename">{m.inSwap ? "Moved during a trade" : "Moved"}</span>
          </Tip>
          {" by "}
          {you ? "you" : <AddressLink address={m.caller} chainId={chainId} />}
          {ethUsd !== null ? `, ${paidText(paidUsd(m, ethUsd))}` : null}
        </>
      }
    >
      <M>{`${usd(m.low)} to ${usd(m.high)}`}</M>
    </Row>
  );
}

