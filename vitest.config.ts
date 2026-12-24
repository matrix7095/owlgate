import { defineConfig } from "vitest/config";
import { resolveOverlay } from "./tools/overlay.js";

export default defineConfig(({ mode }) => ({
  // `pnpm run test:next` runs the same tests against the rewrite in next/.
  plugins: mode === "next" ? [{ name: "owlgate-next", enforce: "pre", resolveId: (id, importer) => resolveOverlay(id, importer) }] : [],
  test: {
    environment: "node",
    isolate: false,
    // Keep concurrent Git processes from competing with the real-time local hook checks on Windows.
    ...(process.platform === "win32" ? { maxWorkers: 2 } : {}),
    setupFiles: ["tests/setup-hermetic-policy.ts"],
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/forge-live/**", "tests/meta/fixtures/**"],
    testTimeout: process.platform === "win32" ? 30_000 : 15_000,
    // Setup hooks spawn git too; on a busy Windows runner a few spawns can exceed vitest's 10 s hook default.
    hookTimeout: process.platform === "win32" ? 30_000 : 10_000,
  },
}));
