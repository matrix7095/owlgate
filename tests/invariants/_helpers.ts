import type { OwlGateConfig, Verdict } from "../../src/contracts/index.js";
import type { RunRecord, WorktreeQuad } from "../../src/kernel/ports.js";

export const SHA_A = "a".repeat(40);
export const SHA_B = "b".repeat(40);
export const SHA_C = "c".repeat(40);
export const PATCH_A = "1".repeat(40);
export const PATCH_B = "2".repeat(40);

export function makeQuad(overrides: Partial<WorktreeQuad> = {}): WorktreeQuad {
  return {
    head_sha: SHA_A,
    tree_sha: SHA_B,
    status_hash: "status-clean",
    stash_hash: "stash-empty",
    ...overrides,
  };
}

export function makeRun(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    run_id: "run-001",
    repo: "matrix7095/owlgate",
    branch: "feat/test",
    base_sha: SHA_C,
    head_sha: SHA_A,
    gate: "release-qa",
    round: 1,
    status: "settling",
    author_session_id: "author-sess-1",
    reviewer_session_id: null,
    decision: null,
    settle_token: "lease-token-1",
    settled_at: null,
    updated_at: "2026-12-06T00:00:00Z",
    ...overrides,
  };
}

export function makeApprovedVerdict(overrides: Partial<Verdict> = {}): Verdict {
  return {
    schema_version: 1,
    run_id: "run-001",
    nonce: "nonce-1234",
    gate: "release-qa",
    head_sha: SHA_A,
    decision: "APPROVED",
    summary: "Verified clean diff.",
    findings: [],
    safety_facts: [
      {
        fact: "Unit and invariant test suites passed cleanly.",
        proof_level: 4,
        ref: "npm run test",
      },
    ],
    ...overrides,
  };
}

export function makeConfig(overrides: Partial<OwlGateConfig> = {}): OwlGateConfig {
  return {
    configVersion: 1,
    defaultsVersion: 1,
    preset: "balanced-overnight",
    timezone: "UTC",
    defaultBranch: "main",
    overnightWindow: { start: "23:00", end: "09:00" },
    models: { mode: "simple", budget: "medium" },
    preflight: { commands: ["npm run test"] },
    limits: {
      maxQaRounds: 3,
      maxExtendedRounds: 5,
      maxWaiveFollowUps: 3,
      diffReviewMaxLines: 50,
      staleMultiplier: 1.5,
      defaultTimeoutMinutes: 30,
    },
    forge: { type: "github" },
    ...overrides,
  };
}
