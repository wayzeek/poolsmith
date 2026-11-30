import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StrategyPage } from "@/components/pages/Strategy";
import { shareData } from "@/og/data";
import { pageMeta, SITE_DESCRIPTION } from "@/og/meta";
import { fmtPct } from "@/lib/format";

type Props = { params: Promise<{ id: string }> };

/** Strategy ids start at 1. Whether one exists depends on the chain the browser picks, so only malformed ids are a 404 here. */
const validId = (id: string) => /^[1-9]\d{0,9}$/.test(id);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  if (!validId(id)) return { title: "Not found" };
  const s = (await shareData(2500))?.strategies.find((x) => x.id === Number(id));
  const path = `/strategies/${id}`;
  if (!s) return pageMeta({ title: `Strategy ${id}`, description: `Strategy #${id} on Poolsmith: an LP strategy whose rules nobody can change. ${SITE_DESCRIPTION}`, path });
  const record = s.recordPct === null ? "No record yet" : `${s.recordPct > 0 ? "+" : s.recordPct < 0 ? "−" : ""}${fmtPct(Math.abs(s.recordPct))}% against just holding since launch`;
  const cut = `${fmtPct(s.royaltyE6 / 10_000)}%`;
  return pageMeta({
    title: s.name,
    description: `${s.name}: ${record}. The creator takes ${cut} of a depositor's gain over holding, and nothing when they are behind. Its rules can never change.`,
    path,
  });
}

export default async function Page({ params }: Props) {
  if (!validId((await params).id)) notFound();
  return <StrategyPage />;
}
