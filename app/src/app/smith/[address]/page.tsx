import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isAddress } from "viem";
import { SmithPage } from "@/components/pages/Smith";
import { shortAddress } from "@/lib/format";

type Props = { params: Promise<{ address: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { address } = await params;
  return { title: isAddress(address, { strict: false }) ? `Smith ${shortAddress(address)}` : "Not found" };
}

export default async function Page({ params }: Props) {
  if (!isAddress((await params).address, { strict: false })) notFound();
  return <SmithPage />;
}
