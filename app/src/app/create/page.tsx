import type { Metadata } from "next";
import { CreatePage } from "@/components/pages/Create";

export const metadata: Metadata = { title: "Forge a strategy" };

export default function Page() {
  return <CreatePage />;
}
