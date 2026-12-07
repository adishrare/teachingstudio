import type { NextConfig } from "next";

// FL-1: Static export so Vercel Hobby serves only static files (zero SSR/serverless cost).
// SEC-25: Security headers are configured in vercel.json for static hosting.
const nextConfig: NextConfig = {
  output: "export",
  images: {
    unoptimized: true,
  },
  trailingSlash: true,
};

export default nextConfig;
