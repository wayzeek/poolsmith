import type { MetadataRoute } from "next";
import { SITE_URL } from "@/og/meta";

/** Everything is public except a wallet's own positions page. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/", disallow: "/positions" }, sitemap: `${SITE_URL}/sitemap.xml`, host: SITE_URL };
}
