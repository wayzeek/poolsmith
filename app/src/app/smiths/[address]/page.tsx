import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isAddress } from "viem";
import { SmithPage } from "@/components/pages/Smith";
import { shortAddress } from "@/lib/format";
import { shareData } from "@/og/data";
import { pageMeta } from "@/og/meta";

type Props = { params: Promise<{ address: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { address } = await params;
  if (!isAddress(address, { strict: false })) return { title: "Not found" };
  const short = shortAddress(address);
  const m = (await shareData(2500))?.smiths.find((x) => x.address.toLowerCase() === address.toLowerCase());
  const description = m
    ? `${short} on Poolsmith: ${m.rank}, ${m.forged} ${m.forged === 1 ? "strategy" : "strategies"} forged, ${m.depositors} ${m.depositors === 1 ? "depositor" : "depositors"}.`
    : `${short} on Poolsmith, where creators publish LP strategies whose rules nobody can change.`;
  return pageMeta({ title: `Smith ${short}`, description, path: `/smiths/${address}` });
}

export default async function Page({ params }: Props) {
  if (!isAddress((await params).address, { strict: false })) notFound();
  return <SmithPage />;
}
