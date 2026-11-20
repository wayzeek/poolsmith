"use client";
import { displayName } from "@/lib/stats";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { erc20Abi, formatEther, formatUnits, parseEventLogs } from "viem";
import { useAccount, useConnect, useSwitchChain } from "wagmi";
import { vaultAbi } from "@poolsmith/abi";
import { Hallmark, StageCanvas } from "../art";
import { WeekPreview } from "../WeekPreview";
import { replayWeekLabel, useStale } from "../Shell";
import { HALLMARK_GLOSS, num, sgn, summarySentences, usd } from "@/lib/copy";
import { chainById, defaultChainId } from "@/lib/chains";
import { fmtPct } from "@/lib/format";
import { configTuple, hallmarkOf } from "@/lib/hallmark";
import { useRegistry, useBalances, useCanBatch, useDeployment, useEthUsd, useFirstWithHallmark, useReplay, useUsdcAllowance, useWorld } from "@/lib/hooks";
import { pieceRulesFor } from "@/lib/art/pieces";
import { parseEth, parseUsdc } from "@/lib/amounts";
import { editForm, formFromConfig, parseForm, PRESETS, type PresetKey, type RuleKey } from "@/lib/rules-form";
import { ticksToPct } from "@/lib/rules";
import { STEPS, bandToStep, floorToStep, frequencyToStep, setBandStep, setFloorStep, setFrequencyStep } from "@/lib/plain-controls";
import { useTx } from "@/lib/tx-provider";

/**
 * The first deposit the form suggests: the prototype's starting amount, small enough for a test wallet. A suggestion, not
 * a rule. The USDC box follows the ETH box at equal value until the creator types in it.
 */
const SUGGESTED_SEED_ETH = "0.05";

const FIELDS: { g: string; advanced: boolean; items: { k: RuleKey; label: string; unit: string; help: string }[] }[] = [
  {
    g: "Advanced",
    advanced: true,
    items: [
      { k: "t", label: "Move back to the price when ETH is", unit: "% off centre", help: "How far ETH drifts from the middle of the band before the strategy re-centres on the current price." },
      { k: "wait", label: "Wait between moves", unit: "minutes", help: "The shortest gap after one move before the next." },
      { k: "keeper", label: "Share of fees for gas", unit: "% of fees", help: "Pays back whoever triggers a move. Active ETH uses 0.0006%, Steady ETH 0.0005%: what their moves cost." },
    ],
  },
];

function PlainSlider({ id, label, left, right, step, valueText, onStep, exact, help, error }: { id: string; label: string; left: string; right: string; step: number; valueText: string; onStep: (v: number) => void; exact: { value: string; unit: string; label: string; onChange: (v: string) => void }; help: string; error?: string }) {
  return (
    <div className="plain">
      <div className="top">
        <label htmlFor={id}>{label}</label>
        <span className="exact">
          <input aria-label={exact.label} inputMode="decimal" autoComplete="off" value={exact.value} onChange={(e) => exact.onChange(e.target.value)} aria-invalid={error ? true : undefined} />
          {exact.unit}
        </span>
      </div>
      <input id={id} type="range" min={0} max={STEPS} step={1} value={step} aria-valuetext={valueText} onChange={(e) => onStep(Number(e.target.value))} />
      <div className="ends"><span>{left}</span><span>{right}</span></div>
      <p className="help">{help}</p>
      {error ? <p className="msg">{error}</p> : null}
    </div>
  );
}

function Field({ id, label, value, onChange, unit, help, err, warn, text, placeholder }: { id: string; label: string; value: string; onChange: (v: string) => void; unit: string; help?: string; err?: string; warn?: string; text?: boolean; placeholder?: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className={`inp ${err ? "err" : ""} ${text ? "txt" : ""}`}>
        <input id={id} inputMode={text ? "text" : "decimal"} autoComplete="off" value={value} placeholder={placeholder} aria-invalid={err ? true : undefined} onChange={(e) => onChange(e.target.value)} />
        <span className="u">{unit}</span>
      </div>
      {help ? <p className="help">{help}</p> : null}
      {err ? <p className="msg">{err}</p> : null}
      {warn ? <p className="msg">{warn}</p> : null}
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
  const { address, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { switchChain } = useSwitchChain();
  const { deployment, chainId, client, wrongChain } = useDeployment();
  const world = useWorld();
  const reg = useRegistry();
  const replay = useReplay();
  const ethUsd = useEthUsd() ?? 0;
  const stale = useStale();
  const bal = useBalances();
  const allowance = useUsdcAllowance();
  const batch = useCanBatch();
  const { run, pendingKind } = useTx();

  const fromId = Number(search.get("from"));
  const parent = world.data?.views.find((v) => v.id === fromId && address && v.smith.toLowerCase() === address.toLowerCase());
  const [step, setStep] = useState(1);
  const [preset, setPreset] = useState<PresetKey>("balanced");
  const [form, setForm] = useState(() => formFromConfig(PRESETS.balanced.config));
  const [seededFrom, setSeededFrom] = useState<number | null>(null);
  const [ack, setAck] = useState(false);
  const [name, setName] = useState("");
  const [seedEth, setSeedEth] = useState(SUGGESTED_SEED_ETH);
  const [seedUsdc, setSeedUsdc] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: number | null; name: string; hallmark: string; piece: ReturnType<typeof pieceRulesFor> } | null>(null);

  // A new version starts from the old strategy's rules, once.
  useEffect(() => {
    if (parent && seededFrom !== parent.id) {
      setSeededFrom(parent.id);
      setForm(formFromConfig(parent.strategy.config));
      setStep(2);
    }
  }, [parent, seededFrom]);

  const parsed = useMemo(() => parseForm(form), [form]);
  const prices = useMemo(() => replay.data?.data.oracle.map((v) => v / 1e8) ?? [], [replay.data]);
  const ok = parsed.rules !== null;
  const hallmark = parsed.rules ? hallmarkOf(parsed.rules) : null;
  const first = useFirstWithHallmark(hallmark ?? undefined);
  const dup = first.data && first.data > 0n ? world.data?.views.find((v) => v.id === Number(first.data)) : undefined;
  const piece = parsed.rules && hallmark ? pieceRulesFor(hallmark, parsed.rules) : null;
  const sentences = ok ? summarySentences(parsed.typed, ethUsd) : null;
  const maxCut = Math.max(0, ...(world.data?.views ?? []).map((v) => v.strategy.config.royaltyE6 / 10_000));
  const feeWarn = ok && parsed.typed.fee > maxCut && maxCut > 0;
  const feeWarnTxt = `Higher than any strategy so far (the highest is ${fmtPct(maxCut)}%). Depositors keep less of any gain and may pick a cheaper one. You can still create it.`;
  const busy = pendingKind !== null;
  const forging = pendingKind === "create" || pendingKind === "approve-create";

  const seedWei = parseEth(seedEth);
  // Until the creator types a USDC amount, it is the ETH amount at the oracle price, so the first deposit is two-sided.
  const seedUsdcText = seedUsdc ?? (seedWei !== null && ethUsd > 0 ? String(Math.round(Number(formatEther(seedWei)) * ethUsd * 100) / 100) : "");
  const seedRaw = parseUsdc(seedUsdcText);
  const seedOk = seedWei !== null && seedWei > 0n && seedRaw !== null && seedRaw > 0n;
  const nameOk = name.trim().length > 0;
  const over = isConnected && seedOk && bal.eth !== undefined && bal.usdc !== undefined && (seedWei! > bal.eth || seedRaw! > bal.usdc);
  const missing: string[] = [];
  if (!nameOk) missing.push("give it a name");
  if (!seedOk) missing.push("enter both first-deposit amounts");
  else if (over) missing.push("lower the first deposit to what this wallet holds");
  if (!ack) missing.push("tick the box that you understand the rules can't change");
  const need = missing.length > 1 ? missing.slice(0, -1).join(", ") + " and " + missing[missing.length - 1] : missing[0];
  const needApprove = seedOk && (allowance.data ?? 0n) < seedRaw!;
  const batchKnown = batch !== undefined;
  const needApproveStep = needApprove && batch === false;

  const approveCall = deployment ? { address: deployment.usdc, abi: erc20Abi, functionName: "approve", args: [deployment.vault, seedRaw ?? 0n] } : null;

  const doApprove = () =>
    approveCall &&
    run({ kind: "approve-create", chainId, calls: [approveCall], pending: "Approving USDC.", ok: "USDC approved. Now you can create the strategy.", fail: "The approval failed. Nothing was approved; you paid only the network fee." });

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
      pending: both ? "Approving USDC and creating the strategy." : "Creating the strategy.",
      ok: `${displayName(nm)} is created and open for deposits.`,
      fail: "Creating the strategy failed. Nothing was created; you paid only the network fee.",
    });
    if (!result) return;
    // The id is in the StrategyForged event of this very transaction, so a strategy someone else forges meanwhile cannot be mistaken for ours.
    const forged = parseEventLogs({ abi: vaultAbi, eventName: "StrategyForged", logs: result.logs as never })
      .filter((l) => l.address.toLowerCase() === deployment.vault.toLowerCase() && l.args.smith.toLowerCase() === address?.toLowerCase())
      .pop();
    setCreated({ id: forged ? Number(forged.args.strategyId) : null, name: nm, hallmark, piece });
  };

  const reset = () => {
    setCreated(null);
    setSeededFrom(null);
    setStep(1);
    setName("");
    setAck(false);
    setSeedEth(SUGGESTED_SEED_ETH);
    setSeedUsdc(null);
    setPreset("balanced");
    setForm(formFromConfig(PRESETS.balanced.config));
    router.replace("/create");
  };

  const stepNames = ["Starting point", "The seven rules", "Review and create"];
  const head = (
    <>
      <h1>Create a strategy</h1>
      <p className="muted" style={{ marginTop: "var(--s1)", maxWidth: 560 }}>Seven rules for how people&apos;s ETH and USDC earn trading fees. You set them once. After that, nobody can change them.</p>
      <div className="steps" aria-label="Progress">
        {stepNames.map((t, i) => {
          const n = i + 1;
          return n < step ? (
            <button key={n} onClick={() => setStep(n)}>{n}. {t}</button>
          ) : (
            <span key={n} className={n === step ? "cur" : "todo"} aria-current={n === step ? "step" : undefined}>{n}. {t}</span>
          );
        })}
      </div>
    </>
  );

  // Once the registry has the new strategy, its label carries the id if a name clashes, and its copy status shows.
  const createdView = created && created.id !== null ? world.data?.views.find((v) => v.id === created.id) : undefined;
  const createdLabel = createdView ? reg.label(createdView) : created ? displayName(created.name) : undefined;
  const createdOriginal = createdView ? reg.original(createdView) : undefined;
  if (created)
    return (
      <main id="main">
        <div className="wrap">
          <div className="state" role="status">
            <div className="build" style={{ alignItems: "center" }}>
              <div className="cellflex" style={{ alignItems: "flex-start", gap: "var(--s3)" }}>
                <Hallmark seed={created.hallmark} size={56} />
                <div>
                  <h2>{createdLabel} is live</h2>
                  <p className="muted" style={{ marginTop: "var(--s1)", maxWidth: 520 }}>It is open for deposits and now appears in the strategies list. The stamp is its hallmark. Its record starts empty.{createdOriginal ? ` It is a copy of ${createdOriginal.label}: these exact rules were registered first by that strategy.` : ""}</p>
                  <p style={{ marginTop: "var(--s3)", display: "flex", gap: "var(--s3)", alignItems: "center" }}>
                    {created.id !== null ? <Link className="btn primary" href={`/strategy/${created.id}`}>View {createdLabel}</Link> : <Link className="btn primary" href="/">See the strategies</Link>}
                    <button className="link" onClick={reset}>Create another</button>
                  </p>
                </div>
              </div>
              <StageCanvas kind="bench" piece={created.piece} finishId={String(created.id ?? created.hallmark)} />
            </div>
          </div>
        </div>
      </main>
    );

  if (step === 1) {
    const card = (k: PresetKey) => {
      const p = PRESETS[k];
      const sel = preset === k;
      const rp = p.from ? replay.data?.data.strategies.find((s) => s.name === p.from)?.result : undefined;
      const pct = rp ? (rp.exitGross / rp.exitHold - 1) * 100 : null;
      const choose = () => {
        setPreset(k);
        setForm(formFromConfig(p.config));
      };
      return (
        <div key={k} className="preset" role="radio" tabIndex={sel ? 0 : -1} aria-checked={sel} onClick={choose} onKeyDown={(e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), choose())}>
          <div className="k"><span className="rdot" /><span className="lead">{p.label}</span></div>
          <div>
            <div className="lead">±{fmtPct(ticksToPct(p.config.halfWidth))}% price band</div>
            <p className="muted">{p.line}</p>
            <p className="note" style={{ marginTop: "var(--s1)" }}>
              {p.from
                ? `The settings of ${p.from}: ${pct !== null ? `${sgn(pct)}% vs holding in the replayed week, ` : ""}creator's cut ${p.config.royaltyE6 / 10_000}%.`
                : `Halfway between Calm and Active, with a creator's cut of ${p.config.royaltyE6 / 10_000}%.`}
            </p>
          </div>
        </div>
      );
    };
    return (
      <main id="main">
        <div className="wrap">
          {head}
          <div className="build">
            <div>
              <p className="muted" style={{ marginBottom: "var(--s3)", maxWidth: 560 }}>Pick how your strategy should behave. All three may move back once a day at most, and you can fine-tune everything on the next step while watching what it would have done last week.</p>
              <div role="radiogroup" aria-label="Starting point">{(Object.keys(PRESETS) as PresetKey[]).map(card)}</div>
              <div className="bottombar">
                <button className="btn primary" onClick={() => { setStep(2); window.scrollTo(0, 0); }}>Continue with {PRESETS[preset].label}</button>
                <span className="note">Nothing is created yet.</span>
              </div>
            </div>
            <aside className="preview" aria-label="The forge">
              <StageCanvas kind="bench" piece={piece} hammering={forging} stale={stale} />
            </aside>
          </div>
        </div>
      </main>
    );
  }

  if (step === 2) {
    const t = parsed.typed;
    const week = replay.data ? replayWeekLabel(replay.data.data.times) : "";
    const bad = (Object.keys(parsed.errors) as RuleKey[]).length;
    return (
      <main id="main">
        <div className="wrap">
          {head}
          <div className="build">
            <div>
              <PlainSlider
                id="band"
                label="How wide is the band?"
                left="Wide and calm"
                right="Narrow and busy"
                step={bandToStep(t.w)}
                valueText={`±${fmtPct(t.w)}%`}
                onStep={(v) => setForm((f) => setBandStep(f, v))}
                exact={{ value: form.values.w, unit: "% either side", label: "Band width, percent either side", onChange: (v) => setForm((f) => editForm(f, "w", v)) }}
                help="The stretch of prices around today's where your money earns fees. A narrow band earns more but needs to move more."
                error={parsed.errors.w}
              />
              <PlainSlider
                id="often"
                label="How often may it move?"
                left="Rarely"
                right="Often"
                step={frequencyToStep(t.max)}
                valueText={`at most ${t.max} a day`}
                onStep={(v) => setForm((f) => setFrequencyStep(f, v))}
                exact={{ value: form.values.max, unit: "a day at most", label: "Most moves in a day", onChange: (v) => setForm((f) => editForm(f, "max", v)) }}
                help={`Moving back re-centres the band on the current price. The wait between moves is one price update (${form.values.wait} minutes now); change it under Advanced.`}
                error={parsed.errors.max}
              />
              <PlainSlider
                id="spread"
                label="How much stays spread across all prices?"
                left="None"
                right="Lots"
                step={floorToStep(t.floor)}
                valueText={`${fmtPct(t.floor)}%`}
                onStep={(v) => setForm((f) => setFloorStep(f, v))}
                exact={{ value: form.values.floor, unit: "% of the money", label: "Share spread across all prices, percent", onChange: (v) => setForm((f) => editForm(f, "floor", v)) }}
                help="A safety net: this share keeps working when ETH leaves the band. The vault needs a little."
                error={parsed.errors.floor}
              />
              <Field id="f-fee" label="Your cut" value={form.values.fee} unit="% of gain over holding" help="What you are paid when a depositor withdraws ahead of holding. Nothing while they are behind." err={parsed.errors.fee} warn={feeWarn ? feeWarnTxt : undefined} onChange={(v) => setForm((f) => editForm(f, "fee", v))} />
              <details className="adv">
                <summary>Advanced</summary>
                <div className="inner">
                  {FIELDS.filter((g) => g.advanced).flatMap((g) => g.items).map((f) => (
                    <Field key={f.k} id={`f-${f.k}`} label={f.label} value={form.values[f.k]} unit={f.unit} help={f.help} err={parsed.errors[f.k]} onChange={(v) => setForm((s) => editForm(s, f.k, v))} />
                  ))}
                  <p className="note">The trigger starts at the band edge and follows the band until you set your own. The wait between moves starts at one price update.</p>
                </div>
              </details>
              <div className="bottombar" style={{ marginTop: 0 }}>
                <button className="btn primary" disabled={!ok} onClick={() => { setStep(3); window.scrollTo(0, 0); }}>Review</button>
                <button className="btn quiet" onClick={() => setStep(1)}>Back</button>
                <button className="link note" onClick={() => setForm(formFromConfig(parent ? parent.strategy.config : PRESETS[preset].config))}>Reset to {parent ? reg.label(parent) : PRESETS[preset].label}</button>
              </div>
              {!ok ? <p className="note" style={{ marginTop: "var(--s2)" }}>To review, fix the {bad === 1 ? "highlighted field" : "highlighted fields"}.</p> : null}
            </div>
            <aside className="preview" aria-label="What these rules would have done">
              <StageCanvas kind="bench" piece={piece} hammering={forging} stale={stale} />
              {ok && parsed.rules && replay.data ? (
                <WeekPreview prices={prices} times={replay.data.data.times} rules={parsed.rules} week={week} />
              ) : (
                <p className="muted">{ok ? "The replayed week is not available, so there is nothing to show yet." : "Fix the highlighted fields and what these rules would have done last week appears here."}</p>
              )}
            </aside>
          </div>
        </div>
      </main>
    );
  }

  // step 3
  let cta;
  if (stale) cta = <button className="btn primary" disabled>Creating is paused</button>;
  else if (!isConnected) cta = <button className="btn primary" onClick={() => connect({ connector: connectors[0] })}>Connect wallet to create</button>;
  else if (wrongChain) cta = <button className="btn primary" onClick={() => switchChain({ chainId: defaultChainId })}>Switch to {chainById(defaultChainId)?.name}</button>;
  else if (busy) cta = <button className="btn primary" disabled>Confirming…</button>;
  else if (needApprove && !batchKnown) cta = <button className="btn primary" disabled>Create strategy</button>;
  else if (needApproveStep) cta = <button className="btn primary" disabled={missing.length > 0} onClick={() => void doApprove()}>Approve USDC</button>;
  else cta = <button className="btn primary" disabled={missing.length > 0} onClick={() => void doCreate()}>{parent ? "Create new version" : "Create strategy"}</button>;

  return (
    <main id="main">
      <div className="wrap">
        {head}
        <div className="build">
          <div>
            <p className="callout" style={{ maxWidth: 560 }}>
              <b>Nothing can be changed after you create this strategy.</b> Not the rules, not the code, not your cut, not by you and not by us. Later you can only stop new deposits. Depositors can always withdraw.
            </p>
            <section className="sec" style={{ marginTop: "var(--s5)" }}>
              <h2>Your seven rules</h2>
              <div style={{ marginTop: "var(--s3)", maxWidth: 560 }}>
                {sentences?.map((x, i) => <p key={i} style={{ marginBottom: "var(--s1)" }}>{x}</p>)}
                {feeWarn ? <p className="callout" style={{ marginTop: "var(--s2)" }}>{feeWarnTxt}</p> : null}
              </div>
            </section>
            <section className="sec">
              <h2 style={{ marginBottom: "var(--s3)" }}>Name and first deposit</h2>
              <Field id="nm" label="Name" value={name} onChange={setName} unit="" text placeholder="For example Tight ETH" help="Shown on the strategy page and in rankings." />
              <div className="field">
                <span className="lbl">
                  Your first deposit
                  {isConnected && bal.eth !== undefined && bal.usdc !== undefined ? <>. This wallet holds {Number(formatEther(bal.eth)).toFixed(4)} ETH and {num(Number(formatUnits(bal.usdc, 6)), 2)} USDC</> : null}
                </span>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--s2)", maxWidth: 520 }}>
                  <div className={`inp${over && bal.eth !== undefined && seedWei! > bal.eth ? " err" : ""}`}>
                    <input aria-label="ETH to deposit" inputMode="decimal" value={seedEth} onChange={(e) => setSeedEth(e.target.value)} />
                    <span className="u">ETH</span>
                  </div>
                  <div className={`inp${over && bal.usdc !== undefined && seedRaw! > bal.usdc ? " err" : ""}`}>
                    <input aria-label="USDC to deposit" inputMode="decimal" value={seedUsdcText} onChange={(e) => setSeedUsdc(e.target.value)} />
                    <span className="u">USDC</span>
                  </div>
                </div>
                <p className="help">You start it with your own money, shown on the page. Both amounts are needed.{ethUsd > 0 ? ` The suggestion is equal value at ETH ${usd(ethUsd)}.` : ""}</p>
                {(seedEth !== "" || seedUsdcText !== "") && !seedOk ? <p className="msg">Enter both amounts above zero, such as 0.05.</p> : null}
                {over ? <p className="msg">That is more than this wallet holds.</p> : null}
              </div>
            </section>
            <label className="chk">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span>I understand these rules cannot be changed after the strategy is created.</span>
            </label>
            {!stale && isConnected && !wrongChain && batchKnown ? (
              batch ? (
                needApprove ? <p className="note" style={{ marginBottom: "var(--s1)" }}>Approves USDC and creates the strategy in one confirmation.</p> : null
              ) : (
                <p className="steps2">
                  <span aria-current={needApproveStep ? "step" : undefined}>1. Approve USDC</span>
                  <span aria-current={needApproveStep ? undefined : "step"}>2. Create strategy</span>
                </p>
              )
            ) : null}
            <div className="bottombar" style={{ marginTop: "var(--s1)" }}>
              {cta}
              <button className="btn quiet" onClick={() => setStep(2)}>Back</button>
            </div>
            {stale ? (
              <p className="note" style={{ marginTop: "var(--s2)" }}>Creating needs a first deposit, and deposits are paused while the ETH price source is out of date.</p>
            ) : missing.length ? (
              <p className="note" style={{ marginTop: "var(--s2)" }}>To continue, {need}.</p>
            ) : null}
          </div>
          <aside className="preview" aria-label="Hallmark and copy check">
            <StageCanvas kind="bench" piece={piece} hammering={forging} stale={stale} />
            <h2 style={{ marginBottom: "var(--s3)" }}>Its hallmark</h2>
            <div className="cellflex" style={{ alignItems: "flex-start", marginBottom: "var(--s3)" }}>
              {hallmark ? <Hallmark seed={hallmark} size={72} /> : null}
              <p className="note">{HALLMARK_GLOSS}</p>
            </div>
            {dup ? (
              <p className="callout"><b>Same rules as {reg.label(dup)}.</b> It would carry the same hallmark, marked as a copy, and start with an empty record. Change a rule to make something new.</p>
            ) : (
              <p className="callout"><b>New rules.</b> No strategy has this exact set, so yours starts its own record.</p>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
}
