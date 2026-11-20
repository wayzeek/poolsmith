"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { erc20Abi, parseEther, parseUnits } from "viem";
import { useAccount } from "wagmi";
import { vaultAbi } from "@poolsmith/abi";
import { Charter } from "@/components/Charter";
import { Hallmark } from "@/components/Hallmark";
import { RangeDiagram } from "@/components/RangeDiagram";
import { TxStatus } from "@/components/TxStatus";
import { configTuple, hallmarkOf } from "@/lib/hallmark";
import { shortHash } from "@/lib/format";
import { useDeployment, useFirstWithHallmark, useMarket, useStrategies } from "@/lib/hooks";
import { pctToE6, pctToTicks, ticksToPct, validate, type Rules } from "@/lib/rules";
import { tickOfPrice } from "@/lib/record";
import { useSend } from "@/lib/tx";
import { fmtPct } from "@/lib/format";

type Form = {
  width: string;
  trigger: string;
  cooldownMin: string;
  max: string;
  floor: string;
  keeper: string;
  royalty: string;
  seedEth: string;
  seedUsdc: string;
  parent: string;
};

const defaults: Form = {
  width: "2.7",
  trigger: "2.7",
  cooldownMin: "43",
  max: "1",
  floor: "10",
  keeper: "5",
  royalty: "20",
  seedEth: "0.05",
  seedUsdc: "100",
  parent: "0",
};

const RULE_IDS = new Set(["width", "trigger", "cooldown", "max", "floor", "keeper", "royalty"]);

/** The seed amounts, the parent and the button are not rules, so they do not heat the hallmark. */
function isRuleInput(el: EventTarget | null): boolean {
  return el instanceof HTMLInputElement && RULE_IDS.has(el.id);
}

function num(s: string): number {
  const n = Number(s);
  return s.trim() === "" || !Number.isFinite(n) ? NaN : n;
}

function safe(fn: () => bigint): bigint | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

function Field({
  id,
  label,
  hint,
  unit,
  value,
  onChange,
  step,
  error,
}: {
  id: string;
  label: string;
  hint?: string;
  unit?: string;
  value: string;
  onChange: (v: string) => void;
  step?: string;
  error?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="input-unit">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min="0"
          step={step ?? "any"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={`${id}-hint`}
        />
        {unit && <span>{unit}</span>}
      </div>
      <p id={`${id}-hint`} className={error ? "error" : "hint"}>
        {error ?? hint}
      </p>
    </div>
  );
}

export default function ForgePage() {
  const [f, setF] = useState<Form>(defaults);
  /** True while a rule input has focus: the metal is hot only while the rules are being set. */
  const [editing, setEditing] = useState(false);
  /** The strike that just landed. Editing a rule afterwards starts a new, hot piece of metal. */
  const [struck, setStruck] = useState<{ hash: string; isCopy: boolean } | null>(null);
  const set = (k: keyof Form) => (v: string) => {
    setStruck(null);
    setF((p) => ({ ...p, [k]: v }));
  };
  const { address } = useAccount();
  const { deployment, client } = useDeployment();
  const strategies = useStrategies();
  const { state, run } = useSend();
  const market = useMarket();

  const rules: Required<Rules> = useMemo(
    () => ({
      halfWidth: pctToTicks(num(f.width)),
      trigger: pctToTicks(num(f.trigger)),
      cooldown: Math.round(num(f.cooldownMin) * 60),
      maxRebalancesPerDay: Math.round(num(f.max)),
      floorShareE6: pctToE6(num(f.floor)),
      keeperShareE6: pctToE6(num(f.keeper)),
      royaltyE6: pctToE6(num(f.royalty)),
    }),
    [f],
  );

  const raw = [f.width, f.trigger, f.cooldownMin, f.max, f.floor, f.keeper, f.royalty].map(num);
  const incomplete = raw.some(Number.isNaN);
  const problems = incomplete ? [] : validate(rules);
  const problemFor = (field: string) => problems.find((p) => p.field === field)?.message;
  const valid = !incomplete && problems.length === 0;

  const hash = valid ? hallmarkOf(rules) : undefined;
  const existing = useFirstWithHallmark(hash);
  const isCopy = !!existing.data && existing.data > 0n;
  /** The diagram is centred on the oracle price only; a pool price must not be labelled as one. */
  const centerTick = market.data?.hasOracle ? tickOfPrice(market.data.price) : null;
  const mine = (strategies.data ?? []).filter((s) => address && s.smith.toLowerCase() === address.toLowerCase());

  const seedEthNum = num(f.seedEth);
  const seedUsdcNum = num(f.seedUsdc);
  const seedWei = safe(() => parseEther(f.seedEth));
  const seedRaw = safe(() => parseUnits(f.seedUsdc, 6));
  const seedOk = seedEthNum > 0 && seedUsdcNum > 0 && !!seedWei && !!seedRaw;
  const widthTicks = rules.halfWidth;
  const triggerTicks = rules.trigger;

  async function submit() {
    setEditing(false);
    if (!valid || !seedOk || !deployment || !client || !hash || !seedRaw || !seedWei) return;
    const seed1 = seedRaw;
    const calls = [];
    if (address) {
      const allowance = await client.readContract({
        address: deployment.usdc,
        abi: erc20Abi,
        functionName: "allowance",
        args: [address, deployment.vault],
      });
      if (allowance < seed1)
        calls.push({
          step: "Approve USDC for the vault.",
          address: deployment.usdc,
          abi: erc20Abi,
          functionName: "approve",
          args: [deployment.vault, seed1],
        });
    }
    calls.push({
      step: "Forge the strategy.",
      address: deployment.vault,
      abi: vaultAbi,
      functionName: "forge",
      args: [configTuple(rules), seed1, BigInt(f.parent)],
      value: seedWei,
    });
    const ok = await run(calls, isCopy ? "Forged. It is labelled a copy of an earlier strategy." : "Forged. Your strategy is the first to register this configuration.");
    if (ok) setStruck({ hash, isCopy });
  }

  const shownHash = struck?.hash ?? hash;
  const shownCopy = struck ? struck.isCopy : isCopy;
  const heat = state.status === "working" ? "pending" : struck ? "struck" : hash && editing ? "hot" : undefined;
  const struckId = struck
    ? Math.max(
        0,
        ...(strategies.data ?? [])
          .filter((s) => s.hallmark.toLowerCase() === struck.hash.toLowerCase() && address && s.smith.toLowerCase() === address.toLowerCase())
          .map((s) => s.id),
      )
    : 0;

  return (
    <>
      <div className="page-head">
        <h1>Forge a strategy</h1>
        <p>
          Set the rules and seed the first deposit. Once forged, none of these numbers can be changed, by you or anyone else.
        </p>
      </div>
      <div className="forge-grid">
        <form
          className="fields forge-form"
          onFocus={(e) => setEditing(isRuleInput(e.target))}
          onBlur={(e) => setEditing(isRuleInput(e.relatedTarget))}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="field-row">
            <Field
              id="width"
              label="Range width"
              unit="%"
              value={f.width}
              onChange={set("width")}
              error={problemFor("width")}
              hint={
                incomplete || !valid
                  ? "How far either side of the oracle price liquidity sits."
                  : `Rounds to ±${fmtPct(ticksToPct(widthTicks))}% (${widthTicks} ticks).`
              }
            />
            <Field
              id="trigger"
              label="Re-centre trigger"
              unit="%"
              value={f.trigger}
              onChange={set("trigger")}
              error={problemFor("trigger")}
              hint={
                !valid
                  ? "How far the oracle price may drift from the centre before a rebalance is allowed."
                  : `Rounds to ±${fmtPct(ticksToPct(triggerTicks))}% (${triggerTicks} ticks).`
              }
            />
          </div>
          <div className="field-row">
            <Field
              id="cooldown"
              label="Cooldown"
              unit="min"
              value={f.cooldownMin}
              onChange={set("cooldownMin")}
              error={problemFor("cooldown")}
              hint="Least time between two rebalances."
            />
            <Field
              id="max"
              label="Rebalances per 24 hours"
              value={f.max}
              step="1"
              onChange={set("max")}
              error={problemFor("max")}
              hint="Most rebalances in any rolling day."
            />
          </div>
          <div className="field-row">
            <Field
              id="floor"
              label="Floor share"
              unit="%"
              value={f.floor}
              onChange={set("floor")}
              error={problemFor("floor")}
              hint="Kept full-range, so the pool is never empty."
            />
            <Field
              id="keeper"
              label="Keeper share"
              unit="%"
              value={f.keeper}
              onChange={set("keeper")}
              error={problemFor("keeper")}
              hint="Share of fees set aside to pay whoever rebalances. Under 100%."
            />
          </div>
          <Field
            id="royalty"
            label="Royalty rate"
            unit="%"
            value={f.royalty}
            onChange={set("royalty")}
            error={problemFor("royalty")}
            hint="Share of a depositor's realised gain over holding that you earn."
          />
          <div className="field-row">
            <Field id="seedEth" label="Seed ETH" unit="ETH" value={f.seedEth} onChange={set("seedEth")} hint="Both seeds are needed to place the floor." />
            <Field id="seedUsdc" label="Seed USDC" unit="USDC" value={f.seedUsdc} onChange={set("seedUsdc")} hint="Approved to the vault first." />
          </div>
          {mine.length > 0 && (
            <div className="field">
              <label htmlFor="parent">Reforge from</label>
              <select id="parent" value={f.parent} onChange={(e) => set("parent")(e.target.value)}>
                <option value="0">Nothing, a new strategy</option>
                {mine.map((s) => (
                  <option key={s.id} value={s.id}>
                    Strategy {s.id}
                  </option>
                ))}
              </select>
              <p className="hint">Links this strategy to one you forged. The old one keeps running.</p>
            </div>
          )}
          <div className="field">
            <button className="btn" type="submit" disabled={!valid || !seedOk || state.status === "working" || !deployment}>
              Forge strategy
            </button>
            {!address && <p className="hint">Connect a wallet to forge. You can still explore the rules and the hallmark.</p>}
            {valid && !seedOk && <p className="error">Enter an ETH seed with at most 18 decimals and a USDC seed with at most 6, both above zero. Write them as plain decimals such as 0.05.</p>}
            <TxStatus state={state} />
          </div>
        </form>

        <aside className="preview" aria-live="polite">
          {shownHash ? (
            <Hallmark hash={shownHash} isCopy={shownCopy} size="lg" heat={heat} />
          ) : (
            <Hallmark hash={"0x" + "00".repeat(32)} size="lg" label="No hallmark yet, the rules are incomplete" />
          )}
          {shownHash ? (
            <>
              <p className="code">{shownHash}</p>
              {struck ? (
                <div className="struck-note">
                  <p className="status-line">
                    {struckId > 0 ? `Struck as strategy ${struckId}` : "Struck"}
                    {struck.isCopy ? ", labelled a copy" : ", first registered"}
                  </p>
                  {struckId > 0 && (
                    <p>
                      <Link href={`/strategy/${struckId}`}>Open strategy {struckId}</Link>
                    </p>
                  )}
                </div>
              ) : (
                <>
                  <p className="status-line">
                    {isCopy ? (
                      <>
                        A copy of <Link href={`/strategy/${existing.data}`}>strategy {existing.data?.toString()}</Link>
                      </>
                    ) : (
                      "First registration of this configuration"
                    )}
                  </p>
                  <p className="hint">
                    {isCopy
                      ? `Strategy ${existing.data?.toString()} registered ${shortHash(shownHash)} first. Yours would start with an empty record and carry the copy mark.`
                      : "A pending forge can be copied from the mempool, so first registration is not proof of authorship."}
                  </p>
                </>
              )}
            </>
          ) : (
            <p className="hint">Fill in every rule and the hallmark is struck here.</p>
          )}
          {valid ? (
            <>
              <h2 className="head" style={{ fontSize: "var(--step-1)" }}>
                Where the liquidity sits
              </h2>
              <RangeDiagram
                half={widthTicks}
                trigger={triggerTicks}
                centerTick={centerTick}
                oracleTick={centerTick}
                label={`The floor spans every price. The base position runs ${fmtPct(ticksToPct(widthTicks))}% either side of the oracle price, and a rebalance is allowed once the price drifts ${fmtPct(ticksToPct(triggerTicks))}% from the centre.`}
              />
              <h2 className="head" style={{ fontSize: "var(--step-1)" }}>
                The rules
              </h2>
              <Charter rules={{ ...rules }} small />
            </>
          ) : (
            <p className="hint">The range and the rules appear here once each number is valid.</p>
          )}
        </aside>
      </div>
    </>
  );
}
