import type { MetadataRoute } from "next";
import { shareData } from "@/og/data";
import { SITE_URL } from "@/og/meta";

export const revalidate = 300;

/** The fixed pages, then every strategy and smith on the chain; when the chain is slow, the fixed pages alone. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const fixed = ["", "/how-it-works", "/leaderboard", "/forge"].map((p) => ({ url: `${SITE_URL}${p}`, changeFrequency: "weekly" as const, priority: p === "" ? 1 : 0.7 }));
  const data = await shareData(5000);
  if (!data) return fixed;
  return [
    ...fixed,
    ...data.strategies.map((s) => ({ url: `${SITE_URL}/strategies/${s.id}`, changeFrequency: "hourly" as const, priority: 0.8 })),
    ...data.smiths.map((m) => ({ url: `${SITE_URL}/smiths/${m.address}`, changeFrequency: "daily" as const, priority: 0.5 })),
  ];
}
