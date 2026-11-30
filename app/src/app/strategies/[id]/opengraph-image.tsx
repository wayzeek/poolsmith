import { CONTENT_TYPE, SIZE, strategyCard } from "@/og/card";
import { shareData } from "@/og/data";

export const runtime = "nodejs";
export const revalidate = 300;
export const size = SIZE;
export const contentType = CONTENT_TYPE;
export const alt = "A Poolsmith strategy";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return strategyCard(await shareData(), Number(id));
}
