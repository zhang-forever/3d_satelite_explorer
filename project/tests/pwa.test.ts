import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const root = path.resolve(__dirname, "../..");

describe("PWA manifest and assets", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("publishes an installable manifest under the configured base path", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "/3d_satelite_explorer/");
    const { default: manifest } = await import("@/app/manifest");
    const data = manifest();

    expect(data).toMatchObject({
      name: "Orbital Field · 轨道场",
      short_name: "Orbital Field",
      lang: "zh-CN",
      display: "standalone",
      background_color: "#000000",
      theme_color: "#000000",
      start_url: "/3d_satelite_explorer/",
      scope: "/3d_satelite_explorer/"
    });
    expect(data.icons).toEqual([
      { src: "/3d_satelite_explorer/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/3d_satelite_explorer/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/3d_satelite_explorer/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
    ]);
  });

  it("works at the origin root when no base path is configured", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", undefined);
    const { default: manifest } = await import("@/app/manifest");
    const data = manifest();

    expect(data.start_url).toBe("/");
    expect(data.scope).toBe("/");
    expect(data.icons?.[0]?.src).toBe("/icons/icon-192.png");
  });

  it("ships PNG icons with the advertised dimensions", async () => {
    for (const [file, size] of [["icon-192.png", 192], ["icon-512.png", 512], ["icon-maskable-512.png", 512]] as const) {
      const filePath = path.join(root, "public", "icons", file);
      await expect(stat(filePath)).resolves.toBeTruthy();
      const png = await readFile(filePath);
      expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
      expect(png.readUInt32BE(16)).toBe(size);
      expect(png.readUInt32BE(20)).toBe(size);
    }
  });

  it("registers the service worker with scope-relative URLs and skips health probes", async () => {
    const sw = await readFile(path.join(root, "public", "sw.js"), "utf8");
    expect(sw).toContain("self.registration.scope");
    expect(sw).toContain("api/health");
    expect(sw).toContain("self.clients.claim()");
  });
});
