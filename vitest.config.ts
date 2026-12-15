import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    isolate: false,
    // Keep concurrent Git processes from competing with the real-time local hook checks on Windows.
    ...(process.platform === "win32" ? { maxWorkers: 2 } : {}),
    setupFiles: ["tests/setup-hermetic-policy.ts"],
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/forge-live/**", "tests/meta/fixtures/**"],
    testTimeout: process.platform === "win32" ? 30_000 : 15_000,
  },
});
