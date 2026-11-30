import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@poolsmith/abi"],
  reactStrictMode: true,
  // The share images read their bundled fonts from disk, so the files must ship with those routes.
  outputFileTracingIncludes: { "/**/opengraph-image": ["./src/og/fonts/**"] },
  async redirects() {
    return [
      { source: "/rankings", destination: "/leaderboard", permanent: true },
      { source: "/money", destination: "/positions", permanent: true },
      // Earlier route names, kept working for old links: each URL now reads like its nav label.
      { source: "/how", destination: "/how-it-works", permanent: true },
      { source: "/create", destination: "/forge", permanent: true },
      { source: "/strategy/:id", destination: "/strategies/:id", permanent: true },
      { source: "/smith/:address", destination: "/smiths/:address", permanent: true },
    ];
  },
};

export default config;
