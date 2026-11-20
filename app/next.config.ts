import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@poolsmith/abi"],
  reactStrictMode: true,
};

export default config;
