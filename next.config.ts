import type { NextConfig } from "next";
export default {
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"] } } },
  devIndicators: false,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
} satisfies NextConfig;
