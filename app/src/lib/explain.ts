/** Up to three significant digits, so the sentence repeats what the box shows: 17.5 stays 17.5, 0.0004 stays 0.0004. */
const pct = (x: number) => (Number.isFinite(x) ? `${parseFloat(x.toPrecision(3))}%` : null);

/**
 * One plain sentence or two per rule, for people who have never provided liquidity. The forge page shows them under each
 * control with the values being typed; the strategy page shows them on hover over each rule's name. A value that is not
 * a number yet (a half-typed box) drops the figure and keeps the meaning.
 */
export const EXPLAIN = {
  band: () =>
    "Money in the band earns fees only while ETH trades inside it. A narrower band earns more while ETH stays in, and ETH leaves it sooner.",

  trigger: (triggerPct: number) => {
    const p = pct(triggerPct);
    return `${p ? `Once the price feed puts ETH ${p} from the middle of the band` : "Once the price feed puts ETH far enough from the middle of the band"}, the band can move back around the price. Lower follows ETH more closely.`;
  },

  wait: (minutes: number) => {
    if (Number.isFinite(minutes) && minutes <= 0) return "No pause between two moves.";
    const m = Math.round(minutes);
    const span = !Number.isFinite(minutes) ? "this long" : minutes < 1 ? "less than a minute" : `${m} ${m === 1 ? "minute" : "minutes"}`;
    return `At least ${span} between two moves, so one quick spike can't make the band jump back and forth.`;
  },

  moves: (perDay: number) =>
    `The band moves back at most ${Number.isFinite(perDay) ? `${perDay} ${perDay === 1 ? "time" : "times"}` : "this many times"} a day. More moves keep it closer to ETH, and each one costs gas.`,

  safety: (floorPct: number) =>
    `${pct(floorPct) ?? "This share"} of the money is spread across every price. It earns far less than the band, but it keeps earning when ETH leaves the band.`,

  gas: (keeperPct: number) =>
    `Moving the band costs gas. ${pct(keeperPct) ?? "This share"} of the fees is set aside to pay that gas back to whoever sends the transaction, so anyone can do it and nobody has to be trusted to.`,

  cut: (royaltyPct: number, you: boolean) =>
    `${you ? "You get" : "The creator gets"} ${pct(royaltyPct) ?? "this share"} of what each depositor makes above just holding their ETH and USDC, taken when they withdraw. ${you ? "You get nothing" : "Nothing"} while they're behind, and after a dip only gains above their earlier best count.`,
};
