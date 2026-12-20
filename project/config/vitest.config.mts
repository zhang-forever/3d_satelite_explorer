import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  root: repoRoot,
  test: {
    include: ["project/tests/**/*.test.{ts,tsx}"],
    environment: "node",
    globals: true,
    // Filesystem/worker tests can queue behind a loaded machine; keep the
    // per-assertion waitFor ceilings but avoid a tight 5 s wall-clock cutoff.
    testTimeout: 15_000,
    setupFiles: ["project/tests/setup.ts"]
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("../../src", import.meta.url))
    }
  }
});
