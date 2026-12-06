import { describe, expect, it } from "vitest";
import { NodeHmacSigner } from "../../src/adapters/crypto/hmac.js";
import { issueAttestation } from "../../src/kernel/attestation.js";
import { PATCH_A, PATCH_B, SHA_A, SHA_B, SHA_C } from "./_helpers.js";

describe("INV-16: reused attestation strictly requires identical patch-id --stable", () => {
  const signer = new NodeHmacSigner();

  it("rejects reuse when patch_id differs", () => {
    const res = issueAttestation(
      {
        source: "reused",
        repo: "matrix7095/owlgate",
        head_sha: SHA_A,
        tree_sha: SHA_B,
        patch_id: PATCH_A,
        base_sha: SHA_C,
        verdict: "APPROVED",
        run_id: "run-16",
        ledger_seq: 16,
        issued_at: "2026-12-06T00:00:00Z",
        reused_from_run: "run-old",
        previousPatchId: PATCH_B,
      },
      "k16",
      signer,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("PATCH_ID_MISMATCH");
  });

  it("permits reuse when patch_id matches exactly", () => {
    const res = issueAttestation(
      {
        source: "reused",
        repo: "matrix7095/owlgate",
        head_sha: SHA_A,
        tree_sha: SHA_B,
        patch_id: PATCH_A,
        base_sha: SHA_C,
        verdict: "APPROVED",
        run_id: "run-16",
        ledger_seq: 16,
        issued_at: "2026-12-06T00:00:00Z",
        reused_from_run: "run-old",
        previousPatchId: PATCH_A,
      },
      "k16",
      signer,
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.attestation.reused_from_run).toBe("run-old");
  });
});
