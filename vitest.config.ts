import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["tests/setup-hermetic-policy.ts"],
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/forge-live/**", "tests/meta/fixtures/**"],
    testTimeout: 15_000,
  },
});
