import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@poolsmith/abi"],
  reactStrictMode: true,
  async redirects() {
    return [
      { source: "/rankings", destination: "/leaderboard", permanent: true },
      { source: "/money", destination: "/positions", permanent: true },
    ];
  },
};

export default config;
