import { describe, expect, it } from "vitest";
import { isMergeConfirmedComplete } from "../../src/kernel/defense.js";

describe("INV-17: merge is complete only after read-back confirms merged into default branch", () => {
  it("returns false for queued or auto-merge-only states or wrong target branch", () => {
    expect(
      isMergeConfirmedComplete({
        merged: false,
        targetBranch: "main",
        defaultBranch: "main",
        queuedOnly: true,
      }),
    ).toBe(false);

    expect(
      isMergeConfirmedComplete({
        merged: true,
        targetBranch: "release/v1",
        defaultBranch: "main",
      }),
    ).toBe(false);

    expect(
      isMergeConfirmedComplete({
        merged: true,
        targetBranch: "main",
        defaultBranch: "main",
        autoMergeEnabledOnly: true,
      }),
    ).toBe(false);
  });

  it("returns true only when merged=true and targetBranch===defaultBranch", () => {
    expect(
      isMergeConfirmedComplete({
        merged: true,
        targetBranch: "main",
        defaultBranch: "main",
      }),
    ).toBe(true);
  });
});
