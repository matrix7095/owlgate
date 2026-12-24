import { defineConfig } from "vitest/config";
import { resolveOverlay } from "./tools/overlay.js";

export default defineConfig(({ mode }) => ({
  plugins: mode === "next" ? [{ name: "owlgate-next", enforce: "pre", resolveId: (id, importer) => resolveOverlay(id, importer) }] : [],
  test: {
    environment: "node",
    isolate: false,
    // Keep concurrent Git processes from competing with the real-time local hook checks on Windows.
    ...(process.platform === "win32" ? { maxWorkers: 2 } : {}),
    // The cache on disk does not see a new file in next/, so an unchanged module in src/ would keep its import of the old one.
    ...(mode === "next" ? { env: { OWLGATE_TEST_TREE: "next" }, globalSetup: ["tests/setup-next-build.ts"], fsModuleCache: false } : {}),
    setupFiles: ["tests/setup-hermetic-policy.ts"],
    include: ["tests/**/*.test.ts"],
    // tests/next/ holds the tests of modules that only the new tree has.
    exclude: ["tests/forge-live/**", "tests/meta/fixtures/**", ...(mode === "next" ? [] : ["tests/next/**"])],
    testTimeout: process.platform === "win32" ? 30_000 : 15_000,
    // Setup hooks spawn git too; on a busy Windows runner a few spawns can exceed vitest's 10 s hook default.
    hookTimeout: process.platform === "win32" ? 30_000 : 10_000,
  },
}));
