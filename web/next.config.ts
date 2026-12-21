import type { NextConfig } from "next";

// Interní cesty a API; musí odpovídat matcheru v src/proxy.ts.
const INTERNI_CESTY = ["rt", "d", "pripominky", "overit", "kody", "lide", "api"];

const nextConfig: NextConfig = {
  // Interní nástroj: data se čtou z databáze při každém požadavku,
  // proto zůstává klasický dynamický model bez Cache Components.
  cacheComponents: false,
  // Vercel obnovuje Turbopack cache z minulého buildu a Tailwind CSS se pak
  // nepřegeneruje (na produkci chyběly nové třídy). Pro build cache vypínáme.
  experimental: { turbopackFileSystemCacheForBuild: false },
  partialPrefetching: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
      // Pozdější pravidlo přepíše stejnojmennou hlavičku z obecného pravidla.
      ...INTERNI_CESTY.map((cesta) => ({
        source: `/${cesta}/:path*`,
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      })),
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
