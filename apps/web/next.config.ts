import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@whiskeysockets/baileys", "qrcode", "pino"],
  experimental: {
    externalDir: true,
  },
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      "@matrix": path.resolve(__dirname, "../../src"),
      "@": path.resolve(__dirname, "."),
    };
    return config;
  },
};

export default nextConfig;
