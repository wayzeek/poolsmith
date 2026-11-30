import { CONTENT_TYPE, SIZE, siteCard } from "@/og/card";
import { shareData } from "@/og/data";

export const runtime = "nodejs";
export const revalidate = 300;
export const size = SIZE;
export const contentType = CONTENT_TYPE;
export const alt = "Forge a strategy on Poolsmith";

export default async function Image() {
  return siteCard(await shareData(), "Forge a strategy");
}
