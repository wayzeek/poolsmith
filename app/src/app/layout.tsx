import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Pixelify_Sans } from "next/font/google";
import { Footer, Header, StaleBanner, Toast } from "@/components/Shell";
import { Providers } from "@/components/Providers";
import "./globals.css";

const sans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-sans", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400"], variable: "--font-mono", display: "swap" });

const pixel = Pixelify_Sans({ subsets: ["latin"], weight: ["400"], variable: "--font-pixel", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Poolsmith", template: "%s · Poolsmith" },
  description: "Earn on your ETH and USDC, with no manager. An expert sets the rules once and nobody can change them. The expert only earns when you beat just holding.",
};

export const viewport: Viewport = { themeColor: "#fafaf7" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${pixel.variable}`}>
      <body>
        <Providers>
          <a className="skip" href="#main">
            Skip to content
          </a>
          <Header />
          <StaleBanner />
          <div id="app">{children}</div>
          <Footer />
          <Toast />
        </Providers>
      </body>
    </html>
  );
}
