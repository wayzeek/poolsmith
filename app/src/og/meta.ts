import type { Metadata } from "next";

export const SITE_URL = "https://poolsmith.xyz";
export const SITE_NAME = "Poolsmith";
export const SITE_DESCRIPTION =
  "Earn on your ETH and USDC, with no manager. An expert sets the rules once and nobody can change them. The expert only earns when you beat just holding.";

/**
 * One page's metadata: its title, description and canonical URL, repeated into Open Graph and the X card so every chat
 * preview reads the same. The share image comes from the route's opengraph-image file.
 */
export function pageMeta({ title, description, path }: { title?: string; description: string; path: string }): Metadata {
  const full = title ? `${title} · ${SITE_NAME}` : SITE_NAME;
  return {
    ...(title ? { title } : {}),
    description,
    alternates: { canonical: path },
    openGraph: { title: full, description, url: path, siteName: SITE_NAME, type: "website", locale: "en_US" },
    twitter: { card: "summary_large_image", title: full, description },
  };
}
