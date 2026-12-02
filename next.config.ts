import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // Podcast artwork rarely changes; keep resized copies a month so thumbnails come from
    // cache instead of reloading (and flashing) on each visit
    minimumCacheTTL: 2678400,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**",
      },
      {
        protocol: "http",
        hostname: "**",
      },
    ],
  },
};

export default nextConfig;
