import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/forge-live/**", "tests/evals/**", "tests/meta/fixtures/**"],
    testTimeout: 15_000,
  },
});
