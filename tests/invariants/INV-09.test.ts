import { describe, expect, it } from "vitest";
import { NodeHmacSigner } from "../../src/adapters/crypto/hmac.js";
import { issueAttestation, verifyAttestation } from "../../src/kernel/attestation.js";
import { PATCH_A, SHA_A, SHA_B, SHA_C } from "./_helpers.js";

describe("INV-09: attestation verification fails on any tag, SHA, or MAC mismatch", () => {
  const signer = new NodeHmacSigner();

  it("rejects mismatched tag name, target SHA, payload head_sha, or forged MAC", () => {
    const issued = issueAttestation(
      {
        source: "settled",
        repo: "matrix7095/owlgate",
        head_sha: SHA_A,
        tree_sha: SHA_B,
        patch_id: PATCH_A,
        base_sha: SHA_C,
        verdict: "APPROVED",
        run_id: "run-9",
        ledger_seq: 9,
        issued_at: "2026-12-06T00:00:00Z",
        settledRunApproved: true,
      },
      "k1",
      signer,
    );
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    const valid = verifyAttestation(
      {
        tagName: issued.tagName,
        tagTargetSha: SHA_A,
        expectedSha: SHA_A,
        attestation: issued.attestation,
        keys: ["k1"],
      },
      signer,
    );
    expect(valid.ok).toBe(true);

    expect(
      verifyAttestation(
        {
          tagName: `refs/tags/owlgate/attest/${SHA_B}`,
          tagTargetSha: SHA_A,
          expectedSha: SHA_A,
          attestation: issued.attestation,
          keys: ["k1"],
        },
        signer,
      ).ok,
    ).toBe(false);

    expect(
      verifyAttestation(
        {
          tagName: issued.tagName,
          tagTargetSha: SHA_B,
          expectedSha: SHA_A,
          attestation: issued.attestation,
          keys: ["k1"],
        },
        signer,
      ).ok,
    ).toBe(false);

    expect(
      verifyAttestation(
        {
          tagName: issued.tagName,
          tagTargetSha: SHA_A,
          expectedSha: SHA_A,
          attestation: { ...issued.attestation, mac: "0".repeat(64) },
          keys: ["k1"],
        },
        signer,
      ).ok,
    ).toBe(false);

    expect(
      verifyAttestation(
        {
          tagName: issued.tagName,
          tagTargetSha: SHA_A,
          expectedSha: SHA_A,
          attestation: issued.attestation,
          keys: ["wrong-key"],
        },
        signer,
      ).ok,
    ).toBe(false);
  });
});
