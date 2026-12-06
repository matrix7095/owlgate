import { describe, expect, it } from "vitest";
import { NodeHmacSigner } from "../../src/adapters/crypto/hmac.js";
import { issueAttestation } from "../../src/kernel/attestation.js";
import { PATCH_A, SHA_A, SHA_B, SHA_C } from "./_helpers.js";

describe("INV-20: manual attestation is rejected when OWLGATE_ACTIVE=1 or --reason is empty", () => {
  const signer = new NodeHmacSigner();

  const baseReq = {
    source: "manual" as const,
    repo: "matrix7095/owlgate",
    head_sha: SHA_A,
    tree_sha: SHA_B,
    patch_id: PATCH_A,
    base_sha: SHA_C,
    run_id: "manual-20",
    ledger_seq: 20,
    issued_at: "2026-12-06T00:00:00Z",
    manual_reason: "Emergency outage recovery",
    owlgateActive: false,
  };

  it("rejects when OWLGATE_ACTIVE=1", () => {
    const res = issueAttestation({ ...baseReq, owlgateActive: true }, "k20", signer);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("MANUAL_FORBIDDEN_IN_WORKER");
  });

  it("rejects when manual_reason is empty or whitespace", () => {
    for (const manual_reason of ["", "   "]) {
      const res = issueAttestation({ ...baseReq, manual_reason }, "k20", signer);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("MANUAL_REASON_REQUIRED");
    }
  });

  it("succeeds non-interactively outside gate workers when reason is provided", () => {
    const res = issueAttestation(baseReq, "k20", signer);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.attestation.manual).toBe(true);
      expect(res.attestation.manual_reason).toBe("Emergency outage recovery");
    }
  });
});
