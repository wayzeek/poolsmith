import type { Metadata } from "next";
import { Leaderboard } from "@/components/pages/Leaderboard";

export const metadata: Metadata = { title: "Leaderboard" };

export default function Page() {
  return <Leaderboard />;
}
