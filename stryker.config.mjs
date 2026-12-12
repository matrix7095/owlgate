export default {
  packageManager: "pnpm",
  plugins: [import.meta.resolve("@stryker-mutator/vitest-runner")],
  testRunner: "vitest",
  mutate: [
    "src/kernel/policy.ts",
    "src/kernel/risk.ts",
    "src/kernel/review-loop.ts",
  ],
  thresholds: {
    high: 90,
    low: 90,
    break: 90,
  },
  reporters: ["clear-text", "json", "progress"],
  jsonReporter: {
    fileName: "reports/mutation/mutation.json",
  },
  coverageAnalysis: "perTest",
};
