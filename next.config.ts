import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {
  // OpenNext on Workers Free: no image-optimization binding.
  images: { unoptimized: true },
};

export default nextConfig;

initOpenNextCloudflareForDev();
