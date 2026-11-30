import type { Metadata } from "next";
import { pageMeta } from "@/og/meta";
import { Leaderboard } from "@/components/pages/Leaderboard";

export const metadata: Metadata = pageMeta({ title: "Leaderboard", description: "Poolsmith strategies and creators, ranked by their live record against simply holding.", path: "/leaderboard" });

export default function Page() {
  return <Leaderboard />;
}
