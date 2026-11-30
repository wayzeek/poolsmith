import { CONTENT_TYPE, SIZE, smithCard } from "@/og/card";
import { shareData } from "@/og/data";

export const runtime = "nodejs";
export const revalidate = 300;
export const size = SIZE;
export const contentType = CONTENT_TYPE;
export const alt = "A Poolsmith smith";

export default async function Image({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return smithCard(await shareData(), address);
}
