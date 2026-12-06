import { describe, expect, it } from "vitest";
import { isMainBranchCommitAttested } from "../../src/kernel/attestation.js";
import { PATCH_A, SHA_A, SHA_B, SHA_C } from "./_helpers.js";

describe("INV-21: receive/detect recognize main-branch commit proofs exclusively via the 3 rules in 4.8", () => {
  it("accepts direct SHA proof, merge commit second-parent proof, or single-parent squash patch-id proof", () => {
    expect(
      isMainBranchCommitAttested({
        commitSha: SHA_A,
        parentShas: [SHA_B],
        firstParentPatchId: null,
        validAttestedShas: new Set([SHA_A]),
        validAttestedPatchIds: new Set(),
      }),
    ).toEqual({ attested: true, rule: "direct" });

    expect(
      isMainBranchCommitAttested({
        commitSha: SHA_C,
        parentShas: [SHA_B, SHA_A],
        firstParentPatchId: null,
        validAttestedShas: new Set([SHA_A]),
        validAttestedPatchIds: new Set(),
        mergeTreeClean: true,
        secondParentRangeCovered: true,
      }),
    ).toEqual({ attested: true, rule: "merge_second_parent" });

    expect(
      isMainBranchCommitAttested({
        commitSha: SHA_C,
        parentShas: [SHA_B],
        firstParentPatchId: PATCH_A,
        validAttestedShas: new Set(),
        validAttestedPatchIds: new Set([PATCH_A]),
      }),
    ).toEqual({ attested: true, rule: "squash_patch_id" });
  });

  it("rejects a merge commit whose tree differs from the clean merge of its parents (evil merge)", () => {
    expect(
      isMainBranchCommitAttested({
        commitSha: SHA_C,
        parentShas: [SHA_B, SHA_A],
        firstParentPatchId: null,
        validAttestedShas: new Set([SHA_A]),
        validAttestedPatchIds: new Set(),
        mergeTreeClean: false,
        secondParentRangeCovered: true,
      }),
    ).toEqual({ attested: false, rule: "none" });
  });

  it("rejects first-parent-only merge commits and unattested rebase commits", () => {
    expect(
      isMainBranchCommitAttested({
        commitSha: SHA_C,
        parentShas: [SHA_A, SHA_B],
        firstParentPatchId: PATCH_A,
        validAttestedShas: new Set([SHA_A]),
        validAttestedPatchIds: new Set([PATCH_A]),
      }),
    ).toEqual({ attested: false, rule: "none" });
  });
});
