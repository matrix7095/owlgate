export default {
  packageManager: "npm",
  testRunner: "vitest",
  mutate: [
    "src/kernel/settle.ts",
    "src/kernel/classify.ts",
    "src/kernel/attestation.ts",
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
