import type { Metadata, Viewport } from "next";
import { Archivo, Source_Serif_4 } from "next/font/google";
import { Header } from "@/components/Header";
import { Providers } from "@/components/Providers";
import "./globals.css";

const archivo = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-archivo",
  display: "swap",
});
const serif = Source_Serif_4({
  subsets: ["latin"],
  variable: "--font-source-serif",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Poolsmith",
  description: "Forge an LP strategy once. It runs itself, nobody can change it, and you earn only when it beats holding.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#eceeea" },
    { media: "(prefers-color-scheme: dark)", color: "#1e2930" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${archivo.variable} ${serif.variable}`}>
      <body>
        <Providers>
          <Header />
          <main>
            <div className="wrap">{children}</div>
          </main>
          <footer className="site-footer">
            <div className="wrap">
              Poolsmith strategies are immutable and nobody operates them. Records come from the vault&rsquo;s events and are
              disclosures, not endorsements.
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
