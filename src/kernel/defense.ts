import { isMainBranchCommitAttested, type MainBranchCommitProofInput } from "./attestation.js";
import type { DefenseTier, ForgeCapabilities, PresetName } from "./ports.js";

export interface ProbedDefenseCapabilities {
  readonly tagPushVerified: boolean;
  readonly requiredChecksVerified: boolean;
  readonly ciRunnerVerified: boolean;
  readonly serverHooksVerified: boolean;
}

export function computeProbedDefenseTier(probe: ProbedDefenseCapabilities): DefenseTier {
  if (probe.tagPushVerified && probe.requiredChecksVerified && probe.ciRunnerVerified) {
    return "server";
  }
  if (probe.tagPushVerified && probe.serverHooksVerified) {
    return "receive";
  }
  return "detect";
}

export function evaluateAutoMergeAllowed(
  preset: PresetName,
  capabilities: ForgeCapabilities,
): { readonly allowed: boolean; readonly raceWarning: boolean; readonly reason: string } {
  if (!capabilities.pullRequests) {
    return {
      allowed: false,
      raceWarning: false,
      reason: "Forge adapter does not support pullRequests.",
    };
  }
  if (!capabilities.conditionalMerge) {
    if (preset === "strict-guard") {
      return {
        allowed: false,
        raceWarning: true,
        reason: "strict-guard forbids auto-merge when conditionalMerge is false.",
      };
    }
    return {
      allowed: true,
      raceWarning: true,
      reason: "conditionalMerge unavailable; re-read head SHA before merge and log race risk.",
    };
  }
  return { allowed: true, raceWarning: false, reason: "conditionalMerge supported." };
}

export interface PreReceiveRefUpdate {
  readonly refName: string;
  readonly oldSha: string;
  readonly newSha: string;
  readonly proofInput: MainBranchCommitProofInput;
}

export function evaluatePreReceiveHook(input: {
  readonly protectedRefs: ReadonlySet<string>;
  readonly updates: readonly PreReceiveRefUpdate[];
  readonly internalError?: string;
}): { readonly allow: boolean; readonly rejectedRefs: readonly string[]; readonly reason: string } {
  if (input.internalError) {
    return {
      allow: false,
      rejectedRefs: input.updates.map((u) => u.refName),
      reason: `Fail-closed on pre-receive error: ${input.internalError}. Run: owlgate doctor --server`,
    };
  }

  const rejectedRefs: string[] = [];
  for (const update of input.updates) {
    if (!input.protectedRefs.has(update.refName)) {
      continue;
    }
    const check = isMainBranchCommitAttested(update.proofInput);
    if (!check.attested) {
      rejectedRefs.push(update.refName);
    }
  }

  if (rejectedRefs.length > 0) {
    return {
      allow: false,
      rejectedRefs,
      reason: `Rejected unattested protected branch update(s): ${rejectedRefs.join(", ")}`,
    };
  }
  return { allow: true, rejectedRefs: [], reason: "All protected branch updates attested." };
}

export function isMergeConfirmedComplete(readBack: {
  readonly merged: boolean;
  readonly targetBranch: string;
  readonly defaultBranch: string;
  readonly queuedOnly?: boolean;
  readonly autoMergeEnabledOnly?: boolean;
}): boolean {
  if (readBack.queuedOnly || readBack.autoMergeEnabledOnly) {
    return false;
  }
  return readBack.merged === true && readBack.targetBranch === readBack.defaultBranch;
}

const SENSITIVE_ENV_PATTERNS: readonly RegExp[] = [
  /^OWLGATE_ATTEST_KEY/i,
  /^OWLGATE_FORGE_TOKEN/i,
  /^OWLGATE_.*(KEY|TOKEN|SECRET)/i,
  /^GH_TOKEN$/i,
  /^GITHUB_TOKEN$/i,
  /^GITLAB_TOKEN$/i,
  /^GITEA_TOKEN$/i,
];

export function buildWorkerEnvironment(
  baseEnv: Readonly<Record<string, string | undefined>>,
  injection: {
    readonly runId: string;
    readonly runDir: string;
    readonly nonce: string;
    readonly allowedKeys?: readonly string[];
  },
): Record<string, string> {
  const out: Record<string, string> = {};
  const allow = new Set(["PATH", "LANG", "LC_ALL", "TERM", ...(injection.allowedKeys ?? [])]);
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) {
      continue;
    }
    if (SENSITIVE_ENV_PATTERNS.some((re) => re.test(key))) {
      continue;
    }
    if (allow.has(key)) {
      out[key] = value;
    }
  }
  out["OWLGATE_ACTIVE"] = "1";
  out["OWLGATE_RUN_ID"] = injection.runId;
  out["OWLGATE_RUN_DIR"] = injection.runDir;
  out["OWLGATE_NONCE"] = injection.nonce;
  return out;
}
