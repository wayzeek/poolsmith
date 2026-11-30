import type { Metadata } from "next";
import { pageMeta } from "@/og/meta";
import { How } from "@/components/pages/How";

export const metadata: Metadata = pageMeta({ title: "How it works", description: "How Poolsmith works: where your money goes, how a band earns, why you can end up behind holding, and how creators are paid only on gains over holding.", path: "/how-it-works" });

export default function Page() {
  return <How />;
}
