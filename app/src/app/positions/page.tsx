import type { Metadata } from "next";
import { pageMeta } from "@/og/meta";
import { Positions } from "@/components/pages/Positions";

export const metadata: Metadata = { ...pageMeta({ title: "My positions", description: "Your Poolsmith deposits, each against simply holding.", path: "/positions" }), robots: { index: false, follow: true } };

export default function Page() {
  return <Positions />;
}
