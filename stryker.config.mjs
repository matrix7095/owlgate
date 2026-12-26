export default {
  packageManager: "pnpm",
  plugins: [import.meta.resolve("@stryker-mutator/vitest-runner")],
  testRunner: "vitest",
  // Directory-changing tests need process.chdir(), which worker threads lack.
  vitest: { pool: "forks" },
  dryRunTimeoutMinutes: 15,
  // Keep @ts-nocheck out of templates that tests compare verbatim.
  disableTypeChecks: "src/**/*.ts",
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
