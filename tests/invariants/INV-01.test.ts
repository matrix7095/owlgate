import { describe, expect, it } from "vitest";
import { NodeHmacSigner } from "../../src/adapters/crypto/hmac.js";
import { issueAttestation } from "../../src/kernel/attestation.js";
import { PATCH_A, SHA_A, SHA_B, SHA_C } from "./_helpers.js";

describe("INV-01: attestations originate only from settled approved/waived, identical patch-id reuse, or interactive manual issuance", () => {
  const signer = new NodeHmacSigner();

  it("rejects settled issuance when run did not settle APPROVED/WAIVE_AND_MERGE", () => {
    const res = issueAttestation(
      {
        source: "settled",
        repo: "matrix7095/owlgate",
        head_sha: SHA_A,
        tree_sha: SHA_B,
        patch_id: PATCH_A,
        base_sha: SHA_C,
        verdict: "APPROVED",
        run_id: "run-1",
        ledger_seq: 1,
        issued_at: "2026-12-06T00:00:00Z",
        settledRunApproved: false,
      },
      "secret-key",
      signer,
    );
    expect(res.ok).toBe(false);
  });

  it("issues valid attestation for settled APPROVED run", () => {
    const res = issueAttestation(
      {
        source: "settled",
        repo: "matrix7095/owlgate",
        head_sha: SHA_A,
        tree_sha: SHA_B,
        patch_id: PATCH_A,
        base_sha: SHA_C,
        verdict: "APPROVED",
        run_id: "run-1",
        ledger_seq: 1,
        issued_at: "2026-12-06T00:00:00Z",
        settledRunApproved: true,
      },
      "secret-key",
      signer,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.attestation.source).toBe("settled");
    }
  });
});
