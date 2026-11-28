import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  devIndicators: false,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "artfold.xyz" }],
        destination: "https://www.artfold.xyz/:path*",
        permanent: true,
      },
    ];
  },
  // Artwork and previews use museum images directly.
  images: { unoptimized: true },
};

export default nextConfig;
