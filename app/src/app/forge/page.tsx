import type { Metadata } from "next";
import { pageMeta } from "@/og/meta";
import { CreatePage } from "@/components/pages/Create";

export const metadata: Metadata = pageMeta({ title: "Forge a strategy", description: "Set a strategy's rules once: its band, when it moves back, and your cut. Nobody can change them afterwards, you included.", path: "/forge" });

export default function Page() {
  return <CreatePage />;
}
