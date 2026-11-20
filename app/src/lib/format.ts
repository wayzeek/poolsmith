import { formatUnits } from "viem";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const usdWhole = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** USDC raw units (6 decimals) as dollars. */
export function fmtUsdc(raw: bigint | number, whole = false): string {
  const n = typeof raw === "bigint" ? Number(formatUnits(raw, 6)) : raw / 1e6;
  return (whole ? usdWhole : usd).format(n);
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

export function fmtDay(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}
