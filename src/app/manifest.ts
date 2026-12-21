import type { MetadataRoute } from "next";

// Same normalization as dataAccess.ts so asset URLs stay inside the base path.
const configuredBasePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").trim().replace(/\/+$/, "");
const basePath = configuredBasePath && !configuredBasePath.startsWith("/")
  ? `/${configuredBasePath}` : configuredBasePath;

// Lets the static mirror export the manifest as a plain file at build time.
export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Orbital Field · 轨道场",
    short_name: "Orbital Field",
    description:
      "Explore 20,000+ satellites, debris, and rocket bodies in 3D with live CelesTrak orbital data — positions, ground tracks, close approaches, and visible passes.",
    lang: "zh-CN",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#000000",
    start_url: `${basePath}/`,
    scope: `${basePath}/`,
    icons: [
      { src: `${basePath}/icons/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${basePath}/icons/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `${basePath}/icons/icon-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" }
    ]
  };
}
