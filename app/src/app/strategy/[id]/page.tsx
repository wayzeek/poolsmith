import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StrategyPage } from "@/components/pages/Strategy";

type Props = { params: Promise<{ id: string }> };

/** Strategy ids start at 1. Whether one exists depends on the chain the browser picks, so only malformed ids are a 404 here. */
const validId = (id: string) => /^[1-9]\d{0,9}$/.test(id);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  return { title: validId(id) ? `Strategy ${id}` : "Not found" };
}

export default async function Page({ params }: Props) {
  if (!validId((await params).id)) notFound();
  return <StrategyPage />;
}
