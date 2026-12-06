import { describe, expect, it } from "vitest";
import { evaluatePreReceiveHook } from "../../src/kernel/defense.js";
import { SHA_A, SHA_B } from "./_helpers.js";

describe("INV-13: pre-receive rejects unattested protected branch updates and fails closed on errors", () => {
  it("rejects unattested update to protected branch", () => {
    const res = evaluatePreReceiveHook({
      protectedRefs: new Set(["refs/heads/main"]),
      updates: [
        {
          refName: "refs/heads/main",
          oldSha: SHA_B,
          newSha: SHA_A,
          proofInput: {
            commitSha: SHA_A,
            parentShas: [SHA_B],
            firstParentPatchId: null,
            validAttestedShas: new Set(),
            validAttestedPatchIds: new Set(),
          },
        },
      ],
    });
    expect(res.allow).toBe(false);
    expect(res.rejectedRefs).toContain("refs/heads/main");
  });

  it("fails closed when pre-receive encounters an internal error", () => {
    const res = evaluatePreReceiveHook({
      protectedRefs: new Set(["refs/heads/main"]),
      updates: [],
      internalError: "key file unreadable",
    });
    expect(res.allow).toBe(false);
    expect(res.reason).toContain("owlgate doctor --server");
  });
});
