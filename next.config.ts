import type { NextConfig } from "next";
import { existsSync, readdirSync } from "node:fs";

const snapshotMode = process.env.NEXT_PUBLIC_DATA_MODE === "snapshot";
const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
const researchDir = "output/research";
// The Windows trace matcher treats backslashes before wildcards as escapes.
const localExports = process.platform === "win32" && existsSync(researchDir)
  ? readdirSync(researchDir, { recursive: true }).map(file => researchDir + "/" + file)
  : [];

const nextConfig: NextConfig = {
  typedRoutes: true,
  output: "standalone",
  // Local experiment exports must stay out of server deployment artifacts.
  outputFileTracingExcludes: { "/*": ["./output/research/**/*", ...localExports] },
  basePath,
  distDir: snapshotMode ? ".next-static" : ".next",
  // The floating dev badge sits over the bottom-left rail button (Tools).
  devIndicators: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          // The pass predictor asks for the observer position, so geolocation
          // stays available to this origin; everything else is denied.
          { key: "Permissions-Policy", value: "geolocation=(self), camera=(), microphone=()" }
        ]
      }
    ];
  }
};

export default nextConfig;
