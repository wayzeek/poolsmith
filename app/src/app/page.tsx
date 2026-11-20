import Link from "next/link";
import { Flagship } from "@/components/Flagship";
import { StrategyList } from "@/components/StrategyList";

export default function Home() {
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <h1>Forge an LP strategy once. It runs itself.</h1>
          <p>
            A smith sets the rules for providing liquidity to the ETH and USDC pool, and those rules can never change. Anyone can
            deposit, and anyone can trigger a rebalance when the rules allow it.
          </p>
          <p className="plain">
            The smith earns a royalty only on a depositor&rsquo;s realised gain over simply holding, so a strategy that trails
            holding pays nothing. Each strategy carries a hallmark struck from its full rules, and a copy is always labelled as one.
          </p>
          <div className="hero-actions">
            <Link href="/forge" className="btn btn-link">
              Forge strategy
            </Link>
            <Link href="/replay" className="btn btn-link quiet">
              See a replayed week
            </Link>
          </div>
        </div>
        <Flagship />
      </section>
      <div className="section-head">
        <h2>Strategies</h2>
        <p className="hint">Held value is priced at the oracle, not at a quote you can trade.</p>
      </div>
      <StrategyList />
    </>
  );
}
