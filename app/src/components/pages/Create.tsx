"use client";
import { displayName } from "@/lib/stats";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useWidth } from "@/lib/use-width";
import { erc20Abi, formatEther, formatUnits, parseEventLogs } from "viem";
import { useConfig, useConnect, useSwitchChain } from "wagmi";
import { readContract } from "wagmi/actions";
import { useHydrated, useWallet } from "@/lib/wallet";
import { vaultAbi, zapperAbi } from "@poolsmith/abi";
import { Hallmark, PieceSprite, StageCanvas } from "../art";
import { RangePicker } from "../RangePicker";
import { M } from "../ui";
import { replayWeekLabel, useStale } from "../Shell";
import { chainById, defaultChainId } from "@/lib/chains";
import { fmtPct } from "@/lib/format";
import { configTuple, hallmarkOf } from "@/lib/hallmark";
import { useRegistry, useBalances, useCanBatch, useDeployment, useEthUsd, useFirstWithHallmark, useMarket, useReplay, useUsdcAllowance, useWorld, useZapPools, useZapperAllowance } from "@/lib/hooks";
import { pieceRulesFor } from "@/lib/art/pieces";
import { inputAmount, parseEth, parseUsdc } from "@/lib/amounts";
import { ZERO_ADDRESS } from "@/lib/zap-auth";
import { editForm, formFromConfig, parseForm, PRESETS, type PresetKey, type RuleKey } from "@/lib/rules-form";
import { GAS_RESERVE_WEI } from "@/lib/position";
import { num, trim, usd } from "@/lib/copy";
import type { Rules } from "@/lib/rules";
import { bandLabel } from "@/lib/range";
import { STEPS, floorToStep, frequencyToStep, setBandTicks, setFloorStep, setFrequencyStep } from "@/lib/plain-controls";
import { useTx, type Plan, type TxResult } from "@/lib/tx-provider";
import { signPermit } from "@/lib/sign-permit";
import { forgeSteps, payRoute, promptsNote, stepLine, swapSteps, type Step } from "@/lib/signing";
import { splitSeed } from "@/lib/forge-seed";
import { useSlippage } from "@/lib/slippage-setting";
import { SlippageSettings, TokenBox, type PayToken } from "./panel-parts";
import { EXPLAIN } from "@/lib/explain";

/**
 * The first deposit the form suggests: the prototype's starting amount, small enough for a test wallet. A suggestion, not
 * a rule. The creator pays in one token; part of it is swapped first so the strategy starts with ETH and USDC of equal value.
 */

const FIELDS: { items: { k: RuleKey; label: string; unit: string }[] }[] = [
  {
    items: [
      { k: "t", label: "Moves back when", unit: "% from the middle" },
      { k: "wait", label: "Wait between moves", unit: "minutes" },
      { k: "keeper", label: "Gas budget", unit: "% of fees" },
    ],
  },
];

function PlainSlider({ id, label, left, right, step, valueText, onStep, exact, help, error }: { id: string; label: string; left: string; right: string; step: number; valueText: string; onStep: (v: number) => void; exact: { value: string; unit: string; label: string; onChange: (v: string) => void }; help?: string; error?: string }) {
  return (
    <div className="plain">
      <div className="top">
        <label htmlFor={id}>{label}</label>
        <span className="exact">
          <input aria-label={exact.label} inputMode="decimal" autoComplete="off" value={exact.value} onChange={(e) => exact.onChange(e.target.value)} aria-invalid={error ? true : undefined} />
          {exact.unit}
        </span>
      </div>
      <input id={id} type="range" min={0} max={STEPS} step={1} value={step} aria-valuetext={valueText} aria-describedby={describedBy(id, help, error)} onChange={(e) => onStep(Number(e.target.value))} />
      <div className="ends"><span>{left}</span><span>{right}</span></div>
      {help ? <p className="help" id={`${id}-help`}>{help}</p> : null}
      {error ? <p className="msg" id={`${id}-msg`} aria-live="polite">{error}</p> : null}
    </div>
  );
}

/** Links a control to its help line and its message, so a screen reader reads both. */
function describedBy(id: string, help?: string, msg?: string): string | undefined {
  return [help ? `${id}-help` : null, msg ? `${id}-msg` : null].filter(Boolean).join(" ") || undefined;
}

function Field({ id, label, value, onChange, onBlur, unit, help, err, warn, text, placeholder }: { id: string; label: string; value: string; onChange: (v: string) => void; onBlur?: () => void; unit: string; help?: string; err?: string; warn?: string; text?: boolean; placeholder?: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className={`inp ${err ? "err" : ""} ${text ? "txt" : ""}`}>
        <input id={id} inputMode={text ? "text" : "decimal"} autoComplete="off" value={value} placeholder={placeholder} aria-invalid={err ? true : undefined} aria-describedby={describedBy(id, help, err ?? warn)} onBlur={onBlur} onChange={(e) => onChange(e.target.value)} />
        <span className="u">{unit}</span>
      </div>
      {help ? <p className="help" id={`${id}-help`}>{help}</p> : null}
      {err || warn ? <p className="msg" id={`${id}-msg`} aria-live="polite">{err ?? warn}</p> : null}
    </div>
  );
}

export function CreatePage() {
  return (
    <Suspense fallback={null}>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const search = useSearchParams();
  const router = useRouter();
  const { address, isConnected } = useWallet();
  const { connect, connectors } = useConnect();
  const { switchChain } = useSwitchChain();
  const { deployment, chainId, wrongChain } = useDeployment();
  const world = useWorld();
  const reg = useRegistry();
  const replay = useReplay();
  const ethUsd = useEthUsd() ?? 0;
  // The picker renders only after hydration: a fresh visit to this page threw a hydration mismatch here on Unichain
  // Sepolia, and the placeholder below keeps the server and first client render identical.
  const hydrated = useHydrated();
  const stale = useStale();
  const bal = useBalances();
  const allowance = useUsdcAllowance();
  const zapperAllowance = useZapperAllowance();
  const pools = useZapPools();
  const market = useMarket();
  const { run, pendingKind, canBatch } = useTx();
  const config = useConfig();
  const batch = useCanBatch();

  const fromId = Number(search.get("from"));
  const parent = world.data?.views.find((v) => v.id === fromId && address && v.smith.toLowerCase() === address.toLowerCase());
  const [form, setForm] = useState(() => formFromConfig(PRESETS.balanced.config));
  const [seededFrom, setSeededFrom] = useState<number | null>(null);
  // After "Forge another" the old ?from may linger for a moment; a version that was dismissed is never seeded again.
  const dismissedFrom = useRef<number | null>(null);
  const [advOpen, setAdvOpen] = useState(false);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [token, setToken] = useState<PayToken>("USDC");
  const [seedText, setSeedText] = useState("");
  const leftRef = useRef<HTMLFieldSetElement>(null);
  const leftW = useWidth(leftRef);
  const sl = useSlippage();
  const slip = sl.text;
  // What the swap returned, once it has happened: the two amounts the forge will take.
  const [swapped, setSwapped] = useState<{ eth: bigint; usdc: bigint } | null>(null);
  const [swapNote, setSwapNote] = useState<string | null>(null);
  // The swapped tokens sit in one wallet on one chain; another account or network cannot forge with them.
  useEffect(() => {
    setSwapped(null);
    setSwapNote(null);
  }, [address, chainId]);
  const [created, setCreated] = useState<{ id: number | null; name: string; hallmark: string; piece: ReturnType<typeof pieceRulesFor> } | null>(null);

  // A new version starts from the old strategy's rules, once, and is forged with that strategy as its parent.
  useEffect(() => {
    if (parent && seededFrom !== parent.id && dismissedFrom.current !== parent.id && !created) {
      setSeededFrom(parent.id);
      setForm(formFromConfig(parent.strategy.config));
    }
  }, [parent, seededFrom, created]);

  const parsed = useMemo(() => parseForm(form), [form]);
  // The picker keeps working while another box is invalid, so it uses the last rules that were valid.
  const lastRules = useRef<Required<Rules> | null>(null);
  if (parsed.rules) lastRules.current = parsed.rules;
  const prices = useMemo(() => replay.data?.data.oracle.map((v) => v / 1e8) ?? [], [replay.data]);
  const hallmark = parsed.rules ? hallmarkOf(parsed.rules) : null;
  const first = useFirstWithHallmark(hallmark ?? undefined);
  const dup = first.data && first.data > 0n ? world.data?.views.find((v) => v.id === Number(first.data)) : undefined;
  const piece = parsed.rules && hallmark ? pieceRulesFor(hallmark, parsed.rules) : null;
  const maxCut = Math.max(0, ...(world.data?.views ?? []).map((v) => v.strategy.config.royaltyE6 / 10_000));
  const feeWarn = !!parsed.rules && parsed.typed.fee > maxCut && maxCut > 0;
  const feeWarnTxt = `Higher than any strategy so far (${fmtPct(maxCut)}%). Depositors may pick a cheaper one.`;
  const advErrors = (["t", "wait", "keeper"] as RuleKey[]).filter((k) => parsed.errors[k]);
  useEffect(() => {
    if (advErrors.length) setAdvOpen(true);
  }, [advErrors.length]);
  const busy = pendingKind !== null;
  const forging = pendingKind === "create" || pendingKind === "seed-swap";
  const locked = created !== null;

  const isUsdc = token === "USDC";
  const amountIn = isUsdc ? parseUsdc(seedText) : parseEth(seedText);
  const amountOk = amountIn !== null && amountIn > 0n;
  const balance = isUsdc ? bal.usdc : bal.eth;
  const tooMuch = isConnected && amountOk && balance !== undefined && amountIn! > balance;
  const bps = sl.bps;
  const split = useMemo(
    () => (amountOk && market.data ? splitSeed({ mode: isUsdc ? "usdc" : "eth", amountIn: amountIn!, price: market.data.price, outside: pools.data?.outside ?? null, slipBps: bps }) : null),
    [amountOk, amountIn, isUsdc, market.data, pools.data, bps],
  );
  const nameOk = name.trim().length > 0;
  const total = amountOk ? (isUsdc ? Number(formatUnits(amountIn!, 6)) : Number(formatEther(amountIn!)) * ethUsd) : 0;
  // An ETH amount needs the price, which only exists in the browser, so the server and the first client render show a dash.
  const totalText = !amountOk ? usd(0, 2) : isUsdc || (hydrated && ethUsd > 0) ? usd(total, 2) : "Reading the price";
  const fieldNames: Record<RuleKey, string> = { w: "band", t: "moves back when", wait: "wait between moves", max: "moves per day", floor: "safety share", keeper: "gas budget", fee: "creator's cut" };
  const badRules = (Object.keys(parsed.errors) as RuleKey[]).map((k) => fieldNames[k]);
  // Once the swap has happened its tokens are in the wallet, so the typed amount no longer has to fit the balance.
  const reason = !parsed.rules ? `Fix ${badRules.join(", ")}.` : !nameOk ? "Name your strategy." : swapped ? null : !amountOk ? `Enter ${isUsdc ? "a USDC" : "an ETH"} amount.` : tooMuch ? "Lower the deposit to what your wallet holds." : !split ? (pools.isFetched ? "The pool can't swap that much at a fair price." : "Reading the pool.") : null;
  // The vault refuses a forge while the pool sits too far from the market price; nobody signs one that would revert.
  const waiting = market.data?.forgeOpen === false;
  const gap = market.data?.poolGap ?? null;
  const swapNeedsApprove = isUsdc && !!split && (zapperAllowance.data ?? 0n) < split.swapIn;
  // The USDC the forge will take: known exactly after the swap, estimated from the swap's minimum before it.
  const usdcForForge = swapped ? swapped.usdc : split ? (isUsdc ? amountIn! - split.swapIn : split.minOut) : null;
  const forgeNeedsApprove = usdcForForge !== null && (allowance.data ?? 0n) < usdcForForge;
  const swapRoute = payRoute({ isUsdc, allowanceEnough: !swapNeedsApprove, canBatch: batch });
  const swapSpend = split ? `${num(Number(formatUnits(split.swapIn, 6)), 2)} USDC` : "";
  // Every prompt this click will raise, so the toast and the line under the button count the same steps.
  const plannedSteps: Step[] | null = swapped
    ? forgeSteps(forgeNeedsApprove, !!batch)
    : split && swapRoute
      ? [...swapSteps(swapRoute, swapSpend), ...forgeSteps(forgeNeedsApprove, !!batch)]
      : null;
  // Whether the wallet batches only matters once something needs approving.
  const planReady = !!plannedSteps && (!forgeNeedsApprove || batch !== undefined);

  /** The forge, with its approval when the vault cannot yet pull the USDC. Read fresh, since the swap changes balances. */
  const forgePlan = async (have: { eth: bigint; usdc: bigint }, before: Step[]): Promise<Plan | null> => {
    if (!deployment || !address || !parsed.rules || !hallmark || !piece) return null;
    const { vault, usdc } = deployment;
    const nm = name.trim();
    const [allowed, batched] = await Promise.all([
      readContract(config, { address: usdc, abi: erc20Abi, functionName: "allowance", args: [address, vault], chainId } as never) as Promise<bigint>,
      canBatch(chainId),
    ]);
    const needApprove = allowed < have.usdc;
    const steps = [...before, ...forgeSteps(needApprove, batched)];
    const at = before.length;
    const forgeCall = {
      address: vault,
      abi: vaultAbi,
      functionName: "forge",
      args: [configTuple(parsed.rules), have.usdc, BigInt(parent?.id ?? 0), nm],
      value: have.eth,
      step: stepLine(steps, steps.length - 1),
    };
    const approveVault = { address: usdc, abi: erc20Abi, functionName: "approve", args: [vault, have.usdc], step: stepLine(steps, at) };
    return {
      kind: "create",
      chainId,
      calls: needApprove ? [approveVault, forgeCall] : [forgeCall],
      batchStep: stepLine(steps, at),
      pending: needApprove && batched ? "Approving USDC and forging." : "Forging.",
      ok: `${displayName(nm)} is live.`,
      fail: "Forging failed.",
      next: (result) => {
        // The id is in the StrategyForged event of this very transaction, so a strategy someone else forges meanwhile cannot be mistaken for ours.
        const forged = parseEventLogs({ abi: vaultAbi, eventName: "StrategyForged", logs: result.logs as never })
          .filter((l) => l.address.toLowerCase() === vault.toLowerCase() && l.args.smith.toLowerCase() === address.toLowerCase())
          .pop();
        setCreated({ id: forged ? Number(forged.args.strategyId) : null, name: nm, hallmark, piece });
      },
    };
  };

  /** The swap that turns the typed amount into the seed, which carries straight on to the forge in the same click. */
  const swapPlan = (): Plan | null => {
    if (!deployment || !address || !split || amountIn === null || !swapRoute || !plannedSteps) return null;
    const { zapper, usdc } = deployment;
    const before = swapSteps(swapRoute, swapSpend);
    const swapArgs = [split.swapIn, split.minOut] as const;
    const base = {
      kind: "seed-swap",
      chainId,
      batchStep: stepLine(plannedSteps, 0),
      pending: swapRoute === "batch" ? "Approving USDC and swapping." : "Swapping.",
      ok: "Swapped.",
      fail: "The swap failed, likely because the price moved past your max slippage.",
      next: async (result: TxResult) => {
        // What the swap really returned and used is in this transaction's own event.
        const done = parseEventLogs({ abi: zapperAbi, eventName: "Swapped", logs: result.logs as never })
          .filter((l) => l.address.toLowerCase() === zapper.toLowerCase() && l.args.account.toLowerCase() === address.toLowerCase())
          .pop();
        if (!done) {
          setSwapNote("The swap went through, but its result could not be read. Reload the page: the tokens are in your wallet.");
          return;
        }
        setSwapNote(null);
        const kept = amountIn - done.args.amountIn;
        const have = isUsdc ? { eth: done.args.amountOut, usdc: kept } : { eth: kept, usdc: done.args.amountOut };
        setSwapped(have);
        return (await forgePlan(have, before)) ?? undefined;
      },
    };
    if (swapRoute === "permit") {
      return {
        ...base,
        calls: async (say) => {
          say(stepLine(plannedSteps, 0));
          const permit = await signPermit(config, { token: usdc, owner: address, spender: zapper, value: split.swapIn, chainId });
          say(stepLine(plannedSteps, 1));
          return [{ address: zapper, abi: zapperAbi, functionName: "swapExactInWithPermit", args: [...swapArgs, permit] }];
        },
      };
    }
    const swapCall = {
      address: zapper,
      abi: zapperAbi,
      functionName: "swapExactIn",
      args: [isUsdc ? usdc : ZERO_ADDRESS, ...swapArgs],
      value: isUsdc ? undefined : split.swapIn,
      step: stepLine(plannedSteps, 0),
    };
    const approveZapper = { address: usdc, abi: erc20Abi, functionName: "approve", args: [zapper, split.swapIn] };
    return { ...base, calls: swapRoute === "batch" ? [approveZapper, swapCall] : [swapCall] };
  };

  // One click: swap, then forge. A swap that went through but whose forge failed or was refused leaves `swapped` set,
  // so the next click picks up at the forge and never swaps twice.
  const doForge = async () => {
    if (!parsed.rules || !nameOk || waiting || !planReady) return;
    const plan = swapped ? await forgePlan(swapped, []) : swapPlan();
    if (plan) await run(plan);
  };

  const reset = () => {
    dismissedFrom.current = parent?.id ?? null;
    setCreated(null);
    setSeededFrom(null);
    setAdvOpen(false);
    setName("");
    setNameTouched(false);
    setToken("USDC");
    setSeedText("");
    setSwapped(null);
    setForm(formFromConfig(PRESETS.balanced.config));
    router.replace("/forge");
  };

  // A share of the balance; in ETH, the gas reserve stays behind so the forge can still be paid for.
  const pctAmount = (pct: number) => {
    if (balance === undefined) return;
    const spendable = isUsdc ? balance : balance > GAS_RESERVE_WEI ? balance - GAS_RESERVE_WEI : 0n;
    const part = (spendable * BigInt(pct)) / 100n;
    setSeedText(inputAmount(part, isUsdc ? 6 : 18));
  };

  const pickToken = (t: PayToken) => {
    setToken(t);
    setSeedText("");
  };

  // Once forged, the new strategy's label carries its id, and a copy says so.
  const createdView = created && created.id !== null ? world.data?.views.find((v) => v.id === created.id) : undefined;
  const createdLabel = createdView ? reg.label(createdView) : created ? displayName(created.name) : undefined;
  const createdOriginal = createdView ? reg.original(createdView) : undefined;

  const picks = (Object.keys(PRESETS) as PresetKey[]).map((k) => ({ label: PRESETS[k].label, halfWidth: PRESETS[k].config.halfWidth, key: k }));
  const t = parsed.typed;
  const helpFor: Partial<Record<RuleKey, string>> = { t: EXPLAIN.trigger(t.t), wait: EXPLAIN.wait(t.wait), keeper: EXPLAIN.gas(t.keeper) };
  const week = replay.data ? replayWeekLabel(replay.data.data.times) : "";
  const rulesForPicker = lastRules.current ?? PRESETS.balanced.config;

  let cta;
  if (stale) cta = <button className="btn primary block" disabled>Forging is paused</button>;
  else if (!isConnected) cta = <button className="btn primary block" onClick={() => connect({ connector: connectors[0] })}>Connect wallet</button>;
  else if (wrongChain) cta = <button className="btn primary block" onClick={() => switchChain({ chainId: defaultChainId })}>Switch to {chainById(defaultChainId)?.name}</button>;
  else if (busy) cta = <button className="btn primary block" disabled>Confirming…</button>;
  else if (!swapped && !amountOk) cta = <button className="btn primary block" disabled>Enter an amount</button>;
  else if (!swapped && tooMuch) cta = <button className="btn primary block" disabled>{`Insufficient ${token} balance`}</button>;
  else cta = <button className="btn primary block" disabled={!!reason || waiting || !planReady} onClick={() => void doForge()}>{parent ? "Forge new version" : "Forge"}</button>;

  const summary = parsed.rules
    ? [
        `Band ${bandLabel(parsed.rules.halfWidth)}`,
        `Moves ${t.max} ${t.max === 1 ? "time" : "times"} a day at most`,
        `Creator's cut ${fmtPct(t.fee)}%`,
      ]
    : [];

  return (
    <main id="main" className={created ? undefined : "hasbar"}>
      <div className="wrap">
        <h1>Forge a strategy</h1>
        {/* On a phone the preview sits far below the controls, so a compact copy stays at the top while you adjust. */}
        {!created && piece && hallmark ? (
          <div className="forgepeek m-only" aria-hidden="true">
            <Hallmark seed={hallmark} size={30} />
            <PieceSprite piece={piece} />
            <div className="pk">
              <div>{summary[0]}</div>
              <div className="muted">{summary.slice(1).join(" · ")}</div>
            </div>
          </div>
        ) : null}
        <div className="build forge" style={{ marginTop: "var(--s4)" }}>
          <fieldset ref={leftRef} className={`forgeleft${locked ? " locked" : ""}`} disabled={locked}>
            {hydrated && replay.data && ethUsd > 0 ? (
              <RangePicker
                width={leftW ? Math.min(628, leftW) : 628}
                prices={prices}
                times={replay.data.data.times}
                today={ethUsd}
                rules={rulesForPicker}
                presets={picks}
                week={week}
                onHalfWidth={(h) => setForm((f) => setBandTicks(f, h))}
              />
            ) : (
              <Field id="f-w" label="Band" value={form.values.w} unit="% each side" err={parsed.errors.w} onChange={(v) => setForm((f) => editForm(f, "w", v))} />
            )}
            <p className="help bandhelp">{EXPLAIN.band()}</p>
            <div style={{ marginTop: "var(--s4)" }}>
              <PlainSlider
                id="often"
                label="Moves per day"
                left="Rarely"
                right="Often"
                step={frequencyToStep(t.max)}
                valueText={`at most ${t.max} a day`}
                onStep={(v) => setForm((f) => setFrequencyStep(f, v))}
                exact={{ value: form.values.max, unit: "a day, at most", label: "Most moves in a day", onChange: (v) => setForm((f) => editForm(f, "max", v)) }}
                help={EXPLAIN.moves(t.max)}
                error={parsed.errors.max}
              />
              <PlainSlider
                id="spread"
                label="Safety share"
                left="None"
                right="Lots"
                step={floorToStep(t.floor)}
                valueText={`${fmtPct(t.floor)}%`}
                onStep={(v) => setForm((f) => setFloorStep(f, v))}
                exact={{ value: form.values.floor, unit: "% kept at every price", label: "Safety share, percent", onChange: (v) => setForm((f) => editForm(f, "floor", v)) }}
                help={EXPLAIN.safety(t.floor)}
                error={parsed.errors.floor}
              />
              <Field id="f-fee" label="Creator's cut" value={form.values.fee} unit="% of gain over holding" help={EXPLAIN.cut(t.fee, true)} err={parsed.errors.fee} warn={feeWarn ? feeWarnTxt : undefined} onChange={(v) => setForm((f) => editForm(f, "fee", v))} />
              <details className="adv" open={advOpen} onToggle={(e) => setAdvOpen((e.currentTarget as HTMLDetailsElement).open)}>
                <summary>Advanced</summary>
                <div className="inner">
                  {FIELDS.flatMap((g) => g.items).map((f) => (
                    <Field key={f.k} id={`f-${f.k}`} label={f.label} value={form.values[f.k]} unit={f.unit} help={helpFor[f.k]} err={parsed.errors[f.k]} onChange={(v) => setForm((s) => editForm(s, f.k, v))} />
                  ))}
                </div>
              </details>
            </div>
          </fieldset>
          <aside className="preview" aria-label="Forge">
            {created ? (
              <div role="status">
                <StageCanvas kind="bench" piece={created.piece} finishId={String(created.id ?? created.hallmark)} scale={2} />
                <div className="cellflex" style={{ gap: "var(--s2)", margin: "var(--s3) 0" }}>
                  <Hallmark seed={created.hallmark} size={40} />
                  <div>
                    <h2>{createdLabel} is live</h2>
                    {createdOriginal ? <p className="muted">A copy of {createdOriginal.label}</p> : null}
                  </div>
                </div>
                <p style={{ display: "flex", gap: "var(--s3)", alignItems: "center" }}>
                  {created.id !== null ? <Link className="btn primary" href={`/strategies/${created.id}`}>View strategy</Link> : <Link className="btn primary" href="/">See strategies</Link>}
                  <button className="link" onClick={reset}>Forge another</button>
                </p>
              </div>
            ) : (
              <>
                <StageCanvas kind="bench" piece={piece} hammering={forging} stale={stale} scale={2} />
                <div style={{ marginTop: "var(--s3)" }}>
                  <Field id="nm" label="Name" value={name} onChange={(v) => { setName(v); }} onBlur={() => setNameTouched(true)} unit="" text placeholder="For example Tight ETH" err={nameTouched && !nameOk ? "Name your strategy." : undefined} />
                </div>
                <div style={{ marginTop: "var(--s2)" }}>
                  <SlippageSettings />
                </div>
                <TokenBox
                  id="seed"
                  label="You put in"
                  token={token}
                  onToken={pickToken}
                  value={seedText}
                  onChange={setSeedText}
                  bad={tooMuch}
                  describedBy={tooMuch ? "seed-msg" : undefined}
                  usd={amountOk && (isUsdc || (hydrated && ethUsd > 0)) ? usd(total, 2) : null}
                  balance={isConnected ? (balance === undefined ? "…" : `${isUsdc ? num(Number(formatUnits(balance, 6)), 2) : Number(formatEther(balance)).toFixed(4)} ${token}`) : null}
                  onPct={isConnected && balance !== undefined && !swapped ? pctAmount : undefined}
                  locked={!!swapped}
                />
                {swapNote ? <p className="msg" role="alert" style={{ marginTop: "var(--s1)" }}>{swapNote}</p> : null}
                {tooMuch ? <p className="msg" id="seed-msg" aria-live="polite" style={{ marginTop: "var(--s1)" }}>More {token} than your wallet holds.</p> : null}
                {amountOk || swapped ? <div className="sumrows">
                  {swapped ? (
                    <div className="sumrow"><span>You forge with</span><span><M>{`${trim(Number(formatEther(swapped.eth)))} ETH + ${num(Number(formatUnits(swapped.usdc, 6)), 2)} USDC`}</M></span></div>
                  ) : hydrated && split ? (
                    <div className="sumrow"><span>You forge with about</span><span><M>{`${trim(split.eth / 1e18)} ETH + ${num(split.usdc / 1e6, 2)} USDC`}</M></span></div>
                  ) : null}
                  <div className="sumrow total"><span>Total you put in</span><span><M>{totalText}</M></span></div>
                </div> : null}
                <ul className="forgesum">
                  {summary.map((x) => <li key={x}>{x}</li>)}
                  <li className="hm">
                    {hallmark ? <Hallmark seed={hallmark} size={24} /> : null}
                    <span>{dup ? `Same rules as ${reg.label(dup)}. Yours will be marked a copy.` : parent ? `New version of ${reg.label(parent)}.` : "First to register these rules."}</span>
                  </li>
                </ul>
                <p style={{ margin: "var(--s2) 0 var(--s1)" }}>Can&apos;t be changed after forging.</p>
                {isConnected && !wrongChain && !stale && !reason && planReady ? <p className="note" style={{ marginBottom: "var(--s1)" }}>{promptsNote(plannedSteps!)}</p> : null}
                {waiting && isConnected && !wrongChain && !stale ? (
                  <p className="msg" role="status" style={{ marginBottom: "var(--s1)" }}>
                    Forging waits until Poolsmith&apos;s pool catches up with the market price from Chainlink. On testnet nobody else trades this pool, so it moves once Poolsmith&apos;s keeper or anyone else trades it back in line.
                  </p>
                ) : null}
                {cta}
                {reason && !waiting && !swapped && isConnected && !wrongChain && !stale ? <p className="note" style={{ marginTop: "var(--s1)" }}>{reason}</p> : null}
              </>
            )}
          </aside>
        </div>
        {!created ? (
          <div className="phonebar m-only">
            <a className="btn primary" href="#nm" onClick={(e) => { e.preventDefault(); document.getElementById("nm")?.scrollIntoView({ behavior: "smooth", block: "center" }); document.getElementById("nm")?.focus({ preventScroll: true }); }}>Name and forge</a>
          </div>
        ) : null}
      </div>
    </main>
  );
}
