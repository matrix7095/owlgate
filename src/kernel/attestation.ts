import { validateAttestation, type Attestation } from "../contracts/index.js";
import type {
  AttestationVerificationInput,
  HmacSigner,
} from "./ports.js";

export const ATTESTATION_TAG_PREFIX = "refs/tags/owlgate/attest/";

export type AttestationIssueRequest =
  | {
      readonly source: "settled";
      readonly repo: string;
      readonly head_sha: string;
      readonly tree_sha: string;
      readonly patch_id: string;
      readonly base_sha: string;
      readonly verdict: "APPROVED" | "WAIVE_AND_MERGE";
      readonly run_id: string;
      readonly ledger_seq: number;
      readonly issued_at: string;
      readonly settledRunApproved: boolean;
    }
  | {
      readonly source: "reused";
      readonly repo: string;
      readonly head_sha: string;
      readonly tree_sha: string;
      readonly patch_id: string;
      readonly base_sha: string;
      readonly verdict: "APPROVED" | "WAIVE_AND_MERGE";
      readonly run_id: string;
      readonly ledger_seq: number;
      readonly issued_at: string;
      readonly reused_from_run: string;
      readonly previousPatchId: string;
    }
  | {
      readonly source: "manual";
      readonly repo: string;
      readonly head_sha: string;
      readonly tree_sha: string;
      readonly patch_id: string;
      readonly base_sha: string;
      readonly run_id: string;
      readonly ledger_seq: number;
      readonly issued_at: string;
      readonly manual_reason: string;
      readonly owlgateActive: boolean;
    };

export type AttestationIssueResult =
  | { readonly ok: true; readonly attestation: Attestation; readonly tagName: string }
  | { readonly ok: false; readonly code: string; readonly reason: string };

export function attestationTagForSha(headSha: string): string {
  return `${ATTESTATION_TAG_PREFIX}${headSha}`;
}

function unsignedAttestationPayload(attestation: Omit<Attestation, "mac">): Record<string, unknown> {
  const out: Record<string, unknown> = {
    v: attestation.v,
    repo: attestation.repo,
    head_sha: attestation.head_sha,
    tree_sha: attestation.tree_sha,
    patch_id: attestation.patch_id,
    base_sha: attestation.base_sha,
    verdict: attestation.verdict,
    source: attestation.source,
    run_id: attestation.run_id,
    ledger_seq: attestation.ledger_seq,
    issued_at: attestation.issued_at,
  };
  if (attestation.reused_from_run !== undefined) {
    out["reused_from_run"] = attestation.reused_from_run;
  }
  if (attestation.manual !== undefined) {
    out["manual"] = attestation.manual;
  }
  if (attestation.manual_reason !== undefined) {
    out["manual_reason"] = attestation.manual_reason;
  }
  return out;
}

export function issueAttestation(
  req: AttestationIssueRequest,
  signingKey: string,
  signer: HmacSigner,
): AttestationIssueResult {
  if (!signingKey) {
    return { ok: false, code: "MISSING_KEY", reason: "Signing key is empty." };
  }

  let body: Omit<Attestation, "mac">;

  if (req.source === "settled") {
    if (!req.settledRunApproved) {
      return {
        ok: false,
        code: "UNSETTLED_RUN",
        reason: "Cannot issue settled attestation without APPROVED or WAIVE_AND_MERGE settlement.",
      };
    }
    body = {
      v: 1,
      repo: req.repo,
      head_sha: req.head_sha,
      tree_sha: req.tree_sha,
      patch_id: req.patch_id,
      base_sha: req.base_sha,
      verdict: req.verdict,
      source: "settled",
      run_id: req.run_id,
      ledger_seq: req.ledger_seq,
      issued_at: req.issued_at,
    };
  } else if (req.source === "reused") {
    if (req.patch_id !== req.previousPatchId) {
      return {
        ok: false,
        code: "PATCH_ID_MISMATCH",
        reason: `Cannot reuse attestation: patch_id ${req.patch_id} != ${req.previousPatchId}.`,
      };
    }
    body = {
      v: 1,
      repo: req.repo,
      head_sha: req.head_sha,
      tree_sha: req.tree_sha,
      patch_id: req.patch_id,
      base_sha: req.base_sha,
      verdict: req.verdict,
      source: "reused",
      run_id: req.run_id,
      ledger_seq: req.ledger_seq,
      issued_at: req.issued_at,
      reused_from_run: req.reused_from_run,
    };
  } else {
    if (req.owlgateActive) {
      return {
        ok: false,
        code: "MANUAL_FORBIDDEN_IN_WORKER",
        reason: "Manual attestation is forbidden when OWLGATE_ACTIVE=1.",
      };
    }
    if (req.manual_reason.trim().length === 0) {
      return {
        ok: false,
        code: "MANUAL_REASON_REQUIRED",
        reason: "Manual attestation requires a non-empty --reason.",
      };
    }
    body = {
      v: 1,
      repo: req.repo,
      head_sha: req.head_sha,
      tree_sha: req.tree_sha,
      patch_id: req.patch_id,
      base_sha: req.base_sha,
      verdict: "APPROVED",
      source: "manual",
      run_id: req.run_id,
      ledger_seq: req.ledger_seq,
      issued_at: req.issued_at,
      manual: true,
      manual_reason: req.manual_reason,
    };
  }

  const canonical = signer.canonicalize(unsignedAttestationPayload(body));
  const mac = signer.hmacSha256Hex(signingKey, canonical);
  const full: Attestation = { ...body, mac };

  const validated = validateAttestation(full);
  if (!validated.ok) {
    return {
      ok: false,
      code: "ATTESTATION_SCHEMA_INVALID",
      reason: validated.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
    };
  }

  return {
    ok: true,
    attestation: validated.value,
    tagName: attestationTagForSha(req.head_sha),
  };
}

export function verifyAttestation(
  input: AttestationVerificationInput,
  signer: HmacSigner,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const expectedTag = attestationTagForSha(input.expectedSha);
  if (input.tagName !== expectedTag) {
    return { ok: false, reason: `Tag name mismatch: expected ${expectedTag}, got ${input.tagName}` };
  }
  if (input.tagTargetSha !== input.expectedSha) {
    return {
      ok: false,
      reason: `Tag target SHA mismatch: expected ${input.expectedSha}, got ${input.tagTargetSha}`,
    };
  }
  const validated = validateAttestation(input.attestation);
  if (!validated.ok) {
    return {
      ok: false,
      reason: `Schema validation failed: ${validated.issues.map((i) => `${i.path} ${i.message}`).join("; ")}`,
    };
  }
  if (input.attestation.head_sha !== input.expectedSha) {
    return {
      ok: false,
      reason: `Payload head_sha mismatch: expected ${input.expectedSha}, got ${input.attestation.head_sha}`,
    };
  }
  if (input.keys.length === 0) {
    return { ok: false, reason: "No verification keys configured." };
  }

  const { mac, ...unsigned } = input.attestation;
  const canonical = signer.canonicalize(unsignedAttestationPayload(unsigned));

  for (const key of input.keys) {
    const expectedMac = signer.hmacSha256Hex(key, canonical);
    if (signer.constantTimeEqual(mac, expectedMac)) {
      return { ok: true };
    }
  }
  return { ok: false, reason: "HMAC signature verification failed." };
}

export interface MainBranchCommitProofInput {
  readonly commitSha: string;
  readonly parentShas: readonly string[];
  readonly firstParentPatchId: string | null;
  readonly validAttestedShas: ReadonlySet<string>;
  readonly validAttestedPatchIds: ReadonlySet<string>;
  readonly mergeTreeClean?: boolean;
  readonly secondParentRangeCovered?: boolean;
}

export function isMainBranchCommitAttested(
  input: MainBranchCommitProofInput,
): { readonly attested: boolean; readonly rule: "direct" | "merge_second_parent" | "squash_patch_id" | "none" } {
  if (input.validAttestedShas.has(input.commitSha)) {
    return { attested: true, rule: "direct" };
  }
  const secondParent = input.parentShas[1];
  if (
    input.parentShas.length === 2 &&
    secondParent !== undefined &&
    input.mergeTreeClean === true &&
    input.secondParentRangeCovered === true &&
    input.validAttestedShas.has(secondParent)
  ) {
    return { attested: true, rule: "merge_second_parent" };
  }
  if (
    input.parentShas.length === 1 &&
    input.firstParentPatchId !== null &&
    input.validAttestedPatchIds.has(input.firstParentPatchId)
  ) {
    return { attested: true, rule: "squash_patch_id" };
  }
  return { attested: false, rule: "none" };
}
