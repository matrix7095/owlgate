import { defineConfig } from "vitest/config";
import { verifyCapacity } from "./tools/verify-scheduling.ts";

export default defineConfig({
  test: {
    environment: "node",
    isolate: false,
    maxWorkers: verifyCapacity().workers,
    setupFiles: ["tests/setup-hermetic-policy.ts"],
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/forge-live/**", "tests/meta/fixtures/**"],
    testTimeout: process.platform === "win32" ? 30_000 : 15_000,
    // Setup hooks spawn git too; on a busy Windows runner a few spawns can exceed vitest's 10 s hook default.
    hookTimeout: process.platform === "win32" ? 30_000 : 10_000,
  },
});
