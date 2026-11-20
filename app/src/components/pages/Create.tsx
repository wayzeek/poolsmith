"use client";
import { displayName } from "@/lib/stats";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { erc20Abi, formatEther, formatUnits, parseEventLogs } from "viem";
import { useConnect, useSwitchChain } from "wagmi";
import { useHydrated, useWallet } from "@/lib/wallet";
import { vaultAbi } from "@poolsmith/abi";
import { Hallmark, StageCanvas } from "../art";
import { RangePicker } from "../RangePicker";
import { ETH_ICON, M, USDC_ICON } from "../ui";
import { replayWeekLabel, useStale } from "../Shell";
import { chainById, defaultChainId } from "@/lib/chains";
import { fmtPct } from "@/lib/format";
import { configTuple, hallmarkOf } from "@/lib/hallmark";
import { useRegistry, useBalances, useCanBatch, useDeployment, useEthUsd, useFirstWithHallmark, useReplay, useUsdcAllowance, useWorld } from "@/lib/hooks";
import { pieceRulesFor } from "@/lib/art/pieces";
import { parseEth, parseUsdc } from "@/lib/amounts";
import { editForm, formFromConfig, parseForm, PRESETS, type PresetKey, type RuleKey } from "@/lib/rules-form";
import { GAS_RESERVE_WEI } from "@/lib/position";
import { num, usd } from "@/lib/copy";
import type { Rules } from "@/lib/rules";
import { bandLabel } from "@/lib/range";
import { STEPS, floorToStep, frequencyToStep, setBandTicks, setFloorStep, setFrequencyStep } from "@/lib/plain-controls";
import { useTx } from "@/lib/tx-provider";

/**
 * The first deposit the form suggests: the prototype's starting amount, small enough for a test wallet. A suggestion, not
 * a rule. The USDC box follows the ETH box at equal value until the creator types in it.
 */
const SUGGESTED_SEED_ETH = "0.05";

const FIELDS: { items: { k: RuleKey; label: string; unit: string; help?: string }[] }[] = [
  {
    items: [
      { k: "t", label: "Move back at", unit: "% off centre" },
      { k: "wait", label: "Wait", unit: "minutes" },
      { k: "keeper", label: "Gas share", unit: "% of fees" },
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
      <input id={id} type="range" min={0} max={STEPS} step={1} value={step} aria-valuetext={valueText} aria-describedby={error ? `${id}-msg` : undefined} onChange={(e) => onStep(Number(e.target.value))} />
      <div className="ends"><span>{left}</span><span>{right}</span></div>
      {help ? <p className="help">{help}</p> : null}
      {error ? <p className="msg" id={`${id}-msg`} aria-live="polite">{error}</p> : null}
    </div>
  );
}

function Field({ id, label, value, onChange, onBlur, unit, help, err, warn, text, placeholder }: { id: string; label: string; value: string; onChange: (v: string) => void; onBlur?: () => void; unit: string; help?: string; err?: string; warn?: string; text?: boolean; placeholder?: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className={`inp ${err ? "err" : ""} ${text ? "txt" : ""}`}>
        <input id={id} inputMode={text ? "text" : "decimal"} autoComplete="off" value={value} placeholder={placeholder} aria-invalid={err ? true : undefined} aria-describedby={err || warn ? `${id}-msg` : undefined} onBlur={onBlur} onChange={(e) => onChange(e.target.value)} />
        <span className="u">{unit}</span>
      </div>
      {help ? <p className="help">{help}</p> : null}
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
  const batch = useCanBatch();
  const { run, pendingKind } = useTx();

  const fromId = Number(search.get("from"));
  const parent = world.data?.views.find((v) => v.id === fromId && address && v.smith.toLowerCase() === address.toLowerCase());
  const [form, setForm] = useState(() => formFromConfig(PRESETS.balanced.config));
  const [seededFrom, setSeededFrom] = useState<number | null>(null);
  // After "Forge another" the old ?from may linger for a moment; a version that was dismissed is never seeded again.
  const dismissedFrom = useRef<number | null>(null);
  const [advOpen, setAdvOpen] = useState(false);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [seedEth, setSeedEth] = useState(SUGGESTED_SEED_ETH);
  const [seedUsdc, setSeedUsdc] = useState<string | null>(null);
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
  const forging = pendingKind === "create" || pendingKind === "approve-create";
  const locked = created !== null;

  const seedWei = parseEth(seedEth);
  // Until the creator types a USDC amount, it is the ETH amount at the oracle price, so the first deposit is two-sided.
  const seedUsdcText = seedUsdc ?? (seedWei !== null && ethUsd > 0 ? String(Math.round(Number(formatEther(seedWei)) * ethUsd * 100) / 100) : "");
  const seedRaw = parseUsdc(seedUsdcText);
  const seedOk = seedWei !== null && seedWei > 0n && seedRaw !== null && seedRaw > 0n;
  const nameOk = name.trim().length > 0;
  const ethInvalid = seedEth.trim() !== "" && (seedWei === null || seedWei <= 0n);
  const usdcInvalid = seedUsdcText.trim() !== "" && (seedRaw === null || seedRaw <= 0n);
  const ethBad = isConnected && seedOk && bal.eth !== undefined && seedWei! > bal.eth;
  const usdcBad = isConnected && seedOk && bal.usdc !== undefined && seedRaw! > bal.usdc;
  const total = seedOk ? Number(formatEther(seedWei!)) * ethUsd + Number(formatUnits(seedRaw!, 6)) : 0;
  const fieldNames: Record<RuleKey, string> = { w: "band", t: "move back at", wait: "wait", max: "moves per day", floor: "safety share", keeper: "gas share", fee: "creator's cut" };
  const badRules = (Object.keys(parsed.errors) as RuleKey[]).map((k) => fieldNames[k]);
  const reason = !parsed.rules ? `Fix ${badRules.join(", ")}.` : !nameOk ? "Name your strategy." : !seedOk ? (ethInvalid || seedEth.trim() === "" ? "Enter an ETH amount." : "Enter a USDC amount.") : ethBad || usdcBad ? "Lower the deposit to what your wallet holds." : null;
  const needApprove = seedOk && (allowance.data ?? 0n) < seedRaw!;
  const batchKnown = batch !== undefined;
  const needApproveStep = needApprove && batch === false;

  const approveCall = deployment ? { address: deployment.usdc, abi: erc20Abi, functionName: "approve", args: [deployment.vault, seedRaw ?? 0n] } : null;

  const doApprove = () =>
    approveCall &&
    run({ kind: "approve-create", chainId, calls: [approveCall], pending: "Approving USDC.", ok: "USDC approved. Now forge.", fail: "Approval failed." });

  const doCreate = async () => {
    if (!deployment || !parsed.rules || !hallmark || !piece || !seedOk) return;
    const forgeCall = {
      address: deployment.vault,
      abi: vaultAbi,
      functionName: "forge",
      args: [configTuple(parsed.rules), seedRaw!, BigInt(parent?.id ?? 0), name.trim()],
      value: seedWei!,
    };
    const both = needApprove && batch === true && approveCall;
    const nm = name.trim();
    const result = await run({
      kind: "create",
      chainId,
      calls: both ? [approveCall, forgeCall] : [forgeCall],
      pending: both ? "Approving and forging." : "Forging.",
      ok: `${displayName(nm)} is live.`,
      fail: "Forging failed.",
    });
    if (!result) return;
    // The id is in the StrategyForged event of this very transaction, so a strategy someone else forges meanwhile cannot be mistaken for ours.
    const forged = parseEventLogs({ abi: vaultAbi, eventName: "StrategyForged", logs: result.logs as never })
      .filter((l) => l.address.toLowerCase() === deployment.vault.toLowerCase() && l.args.smith.toLowerCase() === address?.toLowerCase())
      .pop();
    setCreated({ id: forged ? Number(forged.args.strategyId) : null, name: nm, hallmark, piece });
  };

  const reset = () => {
    dismissedFrom.current = parent?.id ?? null;
    setCreated(null);
    setSeededFrom(null);
    setAdvOpen(false);
    setName("");
    setNameTouched(false);
    setSeedEth(SUGGESTED_SEED_ETH);
    setSeedUsdc(null);
    setForm(formFromConfig(PRESETS.balanced.config));
    router.replace("/create");
  };

  const maxEth = () => {
    if (bal.eth === undefined || bal.usdc === undefined || !(ethUsd > 0)) return;
    const byEth = Number(formatEther(bal.eth > GAS_RESERVE_WEI ? bal.eth - GAS_RESERVE_WEI : 0n));
    const byUsdc = Number(formatUnits(bal.usdc, 6)) / ethUsd;
    setSeedEth(String(Math.floor(Math.min(byEth, byUsdc) * 10_000) / 10_000));
    setSeedUsdc(null);
  };

  // Once forged, the new strategy's label carries its id, and a copy says so.
  const createdView = created && created.id !== null ? world.data?.views.find((v) => v.id === created.id) : undefined;
  const createdLabel = createdView ? reg.label(createdView) : created ? displayName(created.name) : undefined;
  const createdOriginal = createdView ? reg.original(createdView) : undefined;

  const picks = (Object.keys(PRESETS) as PresetKey[]).map((k) => ({ label: PRESETS[k].label, halfWidth: PRESETS[k].config.halfWidth, key: k }));
  const t = parsed.typed;
  const week = replay.data ? replayWeekLabel(replay.data.data.times) : "";
  const rulesForPicker = lastRules.current ?? PRESETS.balanced.config;

  let cta;
  if (stale) cta = <button className="btn primary block" disabled>Forging is paused</button>;
  else if (!isConnected) cta = <button className="btn primary block" onClick={() => connect({ connector: connectors[0] })}>Connect wallet</button>;
  else if (wrongChain) cta = <button className="btn primary block" onClick={() => switchChain({ chainId: defaultChainId })}>Switch to {chainById(defaultChainId)?.name}</button>;
  else if (busy) cta = <button className="btn primary block" disabled>Confirming…</button>;
  else if (needApprove && !batchKnown) cta = <button className="btn primary block" disabled>Forge</button>;
  else if (needApproveStep) cta = <button className="btn primary block" disabled={!!reason} onClick={() => void doApprove()}>Approve USDC</button>;
  else cta = <button className="btn primary block" disabled={!!reason} onClick={() => void doCreate()}>{parent ? "Forge new version" : "Forge"}</button>;

  const summary = parsed.rules
    ? [
        `Band ${bandLabel(parsed.rules.halfWidth)}`,
        `Moves ${t.max} ${t.max === 1 ? "time" : "times"} a day at most`,
        `Creator's cut ${fmtPct(t.fee)}%`,
      ]
    : [];

  return (
    <main id="main">
      <div className="wrap">
        <h1>Forge a strategy</h1>
        <div className="build forge" style={{ marginTop: "var(--s4)" }}>
          <fieldset className={`forgeleft${locked ? " locked" : ""}`} disabled={locked}>
            {hydrated && replay.data && ethUsd > 0 ? (
              <RangePicker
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
                error={parsed.errors.floor}
              />
              <Field id="f-fee" label="Creator's cut" value={form.values.fee} unit="% of gains" err={parsed.errors.fee} warn={feeWarn ? feeWarnTxt : undefined} onChange={(v) => setForm((f) => editForm(f, "fee", v))} />
              <details className="adv" open={advOpen} onToggle={(e) => setAdvOpen((e.currentTarget as HTMLDetailsElement).open)}>
                <summary>Advanced</summary>
                <div className="inner">
                  {FIELDS.flatMap((g) => g.items).map((f) => (
                    <Field key={f.k} id={`f-${f.k}`} label={f.label} value={form.values[f.k]} unit={f.unit} help={f.help} err={parsed.errors[f.k]} onChange={(v) => setForm((s) => editForm(s, f.k, v))} />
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
                  {created.id !== null ? <Link className="btn primary" href={`/strategy/${created.id}`}>View strategy</Link> : <Link className="btn primary" href="/">See strategies</Link>}
                  <button className="link" onClick={reset}>Forge another</button>
                </p>
              </div>
            ) : (
              <>
                <StageCanvas kind="bench" piece={piece} hammering={forging} stale={stale} scale={2} />
                <div style={{ marginTop: "var(--s3)" }}>
                  <Field id="nm" label="Name" value={name} onChange={(v) => { setName(v); }} onBlur={() => setNameTouched(true)} unit="" text placeholder="For example Tight ETH" err={nameTouched && !nameOk ? "Name your strategy." : undefined} />
                </div>
                <div className={`tokin${ethBad || ethInvalid ? " bad" : ""}`} style={{ marginTop: "var(--s2)" }}>
                  <div className="tr">
                    <input aria-label="ETH to deposit" aria-describedby={ethBad || ethInvalid ? "eth-msg" : undefined} inputMode="decimal" autoComplete="off" value={seedEth} onChange={(e) => { setSeedEth(e.target.value); }} />
                    <span className="chip">{ETH_ICON}ETH</span>
                  </div>
                  <div className="br">
                    <span className="note">{seedWei !== null && ethUsd > 0 ? usd(Number(formatEther(seedWei)) * ethUsd) : "$0"}</span>
                    {isConnected ? (
                      <span className="note">
                        Balance <span className="nn">{bal.eth !== undefined ? Number(formatEther(bal.eth)).toFixed(4) : "…"}</span>{" "}
                        <button className="link note" onClick={maxEth}>Max</button>
                      </span>
                    ) : null}
                  </div>
                </div>
                {ethBad || ethInvalid ? <p className="msg" id="eth-msg" aria-live="polite" style={{ marginTop: "var(--s1)" }}>{ethInvalid ? "Enter an ETH amount." : "More ETH than your wallet holds."}</p> : null}
                <div className="plus" aria-hidden="true">+</div>
                <div className={`tokin${usdcBad || usdcInvalid ? " bad" : ""}`}>
                  <div className="tr">
                    <input aria-label="USDC to deposit" aria-describedby={usdcBad || usdcInvalid ? "usdc-msg" : undefined} inputMode="decimal" autoComplete="off" value={seedUsdcText} onChange={(e) => setSeedUsdc(e.target.value)} />
                    <span className="chip">{USDC_ICON}USDC</span>
                  </div>
                  <div className="br">
                    <span className="note">{seedRaw !== null ? usd(Number(formatUnits(seedRaw, 6))) : "$0"}</span>
                    {isConnected ? <span className="note">Balance <span className="nn">{bal.usdc !== undefined ? num(Number(formatUnits(bal.usdc, 6)), 2) : "…"}</span></span> : null}
                  </div>
                </div>
                {usdcBad || usdcInvalid ? <p className="msg" id="usdc-msg" aria-live="polite" style={{ marginTop: "var(--s1)" }}>{usdcInvalid ? "Enter a USDC amount." : "More USDC than your wallet holds."}</p> : null}
                <div className="sumrows">
                  <div className="sumrow total"><span>Total you put in</span><span><M>{usd(total)}</M></span></div>
                </div>
                <ul className="forgesum">
                  {summary.map((x) => <li key={x}>{x}</li>)}
                  <li className="hm">
                    {hallmark ? <Hallmark seed={hallmark} size={24} /> : null}
                    <span>{dup ? `Same rules as ${reg.label(dup)}. Yours will be marked a copy.` : parent ? `New version of ${reg.label(parent)}.` : "First to register these rules."}</span>
                  </li>
                </ul>
                <p className="note" style={{ margin: "var(--s2) 0 var(--s1)" }}>Can&apos;t be changed after forging.</p>
                {isConnected && !wrongChain && !stale && batchKnown && needApprove ? (
                  batch ? <p className="note" style={{ marginBottom: "var(--s1)" }}>One confirmation: approve and forge.</p> : <p className="steps2"><span aria-current={needApproveStep ? "step" : undefined}>1. Approve USDC</span><span aria-current={needApproveStep ? undefined : "step"}>2. Forge</span></p>
                ) : null}
                {cta}
                {reason && isConnected && !wrongChain && !stale ? <p className="note" style={{ marginTop: "var(--s1)" }}>{reason}</p> : null}
              </>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
}
