import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Pixelify_Sans } from "next/font/google";
import { Footer, Header, StaleBanner, Toast } from "@/components/Shell";
import { Providers } from "@/components/Providers";
import { StageKeys } from "@/components/StageKeys";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/og/meta";
import "./globals.css";

const sans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-sans", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400"], variable: "--font-mono", display: "swap" });

const pixel = Pixelify_Sans({ subsets: ["latin"], weight: ["400"], variable: "--font-pixel", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_NAME, template: `%s · ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  alternates: { canonical: "/" },
  openGraph: { title: SITE_NAME, description: SITE_DESCRIPTION, url: "/", siteName: SITE_NAME, type: "website", locale: "en_US" },
  twitter: { card: "summary_large_image", title: SITE_NAME, description: SITE_DESCRIPTION },
  appleWebApp: { title: SITE_NAME, statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#fafaf7", colorScheme: "light" };

/** What the site is, for search engines: the website and the app it runs. */
const JSON_LD = [
  { "@context": "https://schema.org", "@type": "WebSite", name: SITE_NAME, url: SITE_URL, description: SITE_DESCRIPTION },
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: SITE_NAME,
    url: SITE_URL,
    applicationCategory: "FinanceApplication",
    operatingSystem: "Web",
    description: SITE_DESCRIPTION,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    sameAs: ["https://github.com/wayzeek/poolsmith"],
  },
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${pixel.variable}`}>
      <head>
        {/* Safari's pinned-tab icon; a metadata `icons` entry would replace the file-based icon links. */}
        <link rel="mask-icon" href="/mask-icon.svg" color="#0b0c10" />
      </head>
      <body>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />
        <Providers>
          <a className="skip" href="#main">
            Skip to content
          </a>
          <Header />
          <StaleBanner />
          <div id="app">{children}</div>
          <Footer />
          <Toast />
          <StageKeys />
        </Providers>
      </body>
    </html>
  );
}
