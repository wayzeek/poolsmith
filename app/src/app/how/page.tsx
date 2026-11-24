import type { Metadata } from "next";
import { How } from "@/components/pages/How";

export const metadata: Metadata = { title: "How it works" };

export default function Page() {
  return <How />;
}
