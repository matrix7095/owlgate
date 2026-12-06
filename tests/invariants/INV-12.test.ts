import { describe, expect, it } from "vitest";
import { evaluateAutoMergeAllowed } from "../../src/kernel/defense.js";

describe("INV-12: strict-guard forbids auto-merge when adapter declares conditionalMerge: false", () => {
  it("blocks automatic merge under strict-guard", () => {
    const res = evaluateAutoMergeAllowed("strict-guard", {
      requiredChecks: true,
      ciRunner: true,
      serverHooks: false,
      pullRequests: true,
      conditionalMerge: false,
      issues: true,
      mergeQueue: false,
      tagPush: true,
      rerunCheck: false,
    });
    expect(res.allowed).toBe(false);
    expect(res.raceWarning).toBe(true);
  });

  it("allows auto-merge with race warning on non-strict presets", () => {
    const res = evaluateAutoMergeAllowed("balanced-overnight", {
      requiredChecks: true,
      ciRunner: true,
      serverHooks: false,
      pullRequests: true,
      conditionalMerge: false,
      issues: true,
      mergeQueue: false,
      tagPush: true,
      rerunCheck: false,
    });
    expect(res.allowed).toBe(true);
    expect(res.raceWarning).toBe(true);
  });
});
