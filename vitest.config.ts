import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    isolate: false,
    setupFiles: ["tests/setup-hermetic-policy.ts"],
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/forge-live/**", "tests/meta/fixtures/**"],
    testTimeout: process.platform === "win32" ? 30_000 : 15_000,
  },
});
