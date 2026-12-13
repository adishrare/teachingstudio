import type { NextConfig } from "next";

// Static export, like Wingfold Edu: the browser talks to Supabase directly and every rule is enforced in the database.
const nextConfig: NextConfig = { output: "export", images: { unoptimized: true }, trailingSlash: true };
export default nextConfig;
