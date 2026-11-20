import { formatUnits } from "viem";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const usdWhole = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** USDC raw units (6 decimals) as dollars. */
export function fmtUsdc(raw: bigint | number, whole = false): string {
  const n = typeof raw === "bigint" ? Number(formatUnits(raw, 6)) : raw / 1e6;
  return (whole ? usdWhole : usd).format(n);
}

/** Below half a cent a result shows as $0.00, so it gets neither a sign nor a colour. */
const HALF_CENT = 5_000;

export function fmtSignedUsdc(raw: bigint | number): string {
  const n = typeof raw === "bigint" ? Number(raw) : raw;
  if (Math.abs(n) < HALF_CENT) return fmtUsdc(0);
  return (n > 0 ? "+" : "−") + fmtUsdc(Math.abs(n));
}

/** CSS class for a result against holding: "ahead", "behind", or "" when it shows as $0.00. */
export function resultTone(raw: bigint | number): string {
  const n = typeof raw === "bigint" ? Number(raw) : raw;
  if (Math.abs(n) < HALF_CENT) return "";
  return n > 0 ? "ahead" : "behind";
}

/** Wei as ETH with enough digits to read small amounts. */
export function fmtEth(wei: bigint | number): string {
  const n = typeof wei === "bigint" ? Number(formatUnits(wei, 18)) : wei / 1e18;
  if (n === 0) return "0 ETH";
  const digits = n >= 100 ? 2 : n >= 1 ? 4 : 6;
  return `${n.toLocaleString("en-US", { maximumFractionDigits: digits })} ETH`;
}

export function fmtPct(x: number): string {
  if (x > 0 && x < 0.1) return String(Number(x.toPrecision(2)));
  const s = x >= 10 ? x.toFixed(0) : x >= 0.1 ? x.toFixed(1) : x.toFixed(2);
  return s.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}

export function fmtSignedPct(x: number): string {
  if (x === 0) return "0%";
  return (x > 0 ? "+" : "−") + fmtPct(Math.abs(x)) + "%";
}

export function shortAddress(a: string): string {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

export function shortHash(h: string): string {
  return `${h.slice(0, 8)}…${h.slice(-6)}`;
}

export function fmtDuration(seconds: number): string {
  if (seconds <= 0) return "no time";
  const units: [string, number][] = [
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
    ["second", 1],
  ];
  const parts: string[] = [];
  let rest = Math.round(seconds);
  for (const [name, size] of units) {
    const n = Math.floor(rest / size);
    if (n > 0) {
      parts.push(`${n} ${name}${n === 1 ? "" : "s"}`);
      rest -= n * size;
    }
    if (parts.length === 2) break;
  }
  return parts.join(" and ");
}

export function fmtDate(unix: number): string {
  return new Date(unix * 1000).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }) + " UTC";
}

export function fmtDay(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}
