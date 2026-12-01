/**
 * What the wallet will ask for in one click, as a list of steps. The same list words the line under the button (how
 * many prompts to expect) and the toast (which one the person is on), so the two cannot disagree.
 */
export type Step = {
  text: string;
  /** A signature: it costs no gas and sends nothing. */
  free?: boolean;
};

/** How USDC reaches the contract that spends it: already approved, an approval batched with the call, or a signed permit. */
export type PayRoute = "plain" | "batch" | "permit";

/**
 * A batching wallet sends the approval and the call together; any other wallet signs a permit instead of sending a
 * separate approval transaction. `canBatch` is undefined while the wallet is still being asked.
 */
export function payRoute(p: { isUsdc: boolean; allowanceEnough: boolean; canBatch: boolean | undefined }): PayRoute | undefined {
  if (!p.isUsdc || p.allowanceEnough) return "plain";
  if (p.canBatch === undefined) return undefined;
  return p.canBatch ? "batch" : "permit";
}

/** "Step 2 of 3: sign the deposit (free)". */
export function stepLine(steps: Step[], index: number): string {
  const s = steps[index];
  return `Step ${index + 1} of ${steps.length}: ${s.text}${s.free ? " (free)" : ""}`;
}

/** The line under the button, e.g. "Expect 3 wallet prompts: 2 free signatures and 1 confirmation." */
export function promptsNote(steps: Step[]): string {
  const sigs = steps.filter((s) => s.free).length;
  const txs = steps.length - sigs;
  const parts = [
    sigs ? (sigs === 1 ? "1 free signature" : `${sigs} free signatures`) : null,
    txs ? (txs === 1 ? "1 confirmation" : `${txs} confirmations`) : null,
  ].filter(Boolean);
  return `Expect ${steps.length === 1 ? "1 wallet prompt" : `${steps.length} wallet prompts`}: ${parts.join(" and ")}.`;
}

/** A deposit: the authorisation is always signed; USDC may also need a permit or a batched approval. */
export function depositSteps(route: PayRoute, spend: string): Step[] {
  if (route === "permit") {
    return [
      { text: `sign to let Poolsmith spend ${spend}`, free: true },
      { text: "sign the deposit", free: true },
      { text: "confirm the deposit" },
    ];
  }
  return [{ text: "sign the deposit", free: true }, { text: route === "batch" ? "confirm the approval and deposit" : "confirm the deposit" }];
}

/** The swap that turns a forge's seed into ETH and USDC. */
export function swapSteps(route: PayRoute, spend: string): Step[] {
  if (route === "permit") return [{ text: `sign to let Poolsmith swap ${spend}`, free: true }, { text: "confirm the swap" }];
  return [{ text: route === "batch" ? "confirm the approval and swap" : "confirm the swap" }];
}

/** The forge itself, which spends USDC straight from the wallet and so needs an approval when the vault has none. */
export function forgeSteps(needApprove: boolean, canBatch: boolean): Step[] {
  if (!needApprove) return [{ text: "confirm the forge" }];
  return canBatch ? [{ text: "confirm the approval and forge" }] : [{ text: "confirm the USDC approval" }, { text: "confirm the forge" }];
}
