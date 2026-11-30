import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["ws", "@upstash/redis", "ioredis", "@neondatabase/serverless"],
};

export default nextConfig;
