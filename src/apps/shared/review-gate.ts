import { existsSync } from "node:fs";
import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { loadBundledL2Rules, resolvePolicyForHook } from "../../adapters/fs/policy.js";
import {
  parseRepoSlugFromUrl,
  resolveCurrentBranch,
  resolveOriginUrl,
  resolvePrimaryRepoName,
  resolveRepoRoot,
  runGit,
} from "../../adapters/git/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import { decide, type PolicyEvent } from "../../kernel/policy.js";
import { assessRisk } from "../../kernel/risk.js";
import {
  collectRangeChangedFiles,
  resolvePolicyDiffForRange,
  resolveReviewBaseSha,
} from "../cli/commands/review-helpers.js";

export interface ReviewGateInput {
  readonly repoRoot: string;
  readonly event: PolicyEvent;
  readonly v1DbPath?: string;
  readonly targetHeadSha?: string;
  readonly targetBaseSha?: string;
  readonly targetBranch?: string;
}

export interface ReviewGateResult {
  readonly decision: "allow" | "deny";
  readonly reason:
    | "head_reviewed"
    | "policy_skip"
    | "enforce_disabled"
    | "policy_config_error"
    | "error_pass_through"
    | "unreviewed_head";
  readonly headSha?: string;
  readonly denyMessage?: string;
  readonly notifyTitle?: string;
  readonly notifyBody?: string;
  readonly elapsedMs: number;
}

function formatReviewDenyMessage(headSha: string): string {
  const sha7 = headSha.slice(0, 7);
  return `owlgate: HEAD ${sha7} 还没有通过 Reviewer。运行 \`owlgate review\` 审查；如需跳过，运行 \`owlgate review --skip --reason "<原因>"\`。`;
}

/**
 * Local-only (<500ms, zero network calls, zero Orca CLI spawns) review gate check.
 * Shared by plugin `agent.tool.before` hook and `owlgate check-push --stdin`.
 */
export function evaluateLocalReviewGate(input: ReviewGateInput): ReviewGateResult {
  const t0 = performance.now();
  const elapsed = () => Math.round((performance.now() - t0) * 100) / 100;

  try {
    const repoRoot = resolveRepoRoot(input.repoRoot);
    const policyRes = resolvePolicyForHook(repoRoot);
    if (policyRes.passThrough) {
      return {
        decision: "allow",
        reason: "policy_config_error",
        notifyTitle: policyRes.notifyTitle,
        notifyBody: policyRes.notifyBody,
        elapsedMs: elapsed(),
      };
    }

    const revOut = runGit(repoRoot, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]).split(/\r?\n/);
    const headSha = input.targetHeadSha ?? (revOut[0]?.trim() || runGit(repoRoot, ["rev-parse", "HEAD"]));
    const branch = input.targetBranch ?? (revOut[1]?.trim() || resolveCurrentBranch(repoRoot));
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
    const dbPath = input.v1DbPath ?? defaultV1DbPath();

    if (dbPath === ":memory:" || existsSync(dbPath)) {
      const store = new SqliteV1Store(dbPath);
      try {
        const latest =
          store.findLatestCase({ role: "reviewer", kind: "review", repo, branch }) ??
          store.findLatestCase({
            role: "reviewer",
            kind: "review",
            worktreePath: normalizeWorktreePath(repoRoot),
          });
        if (latest && latest.lastReviewedSha === headSha) {
          let reviewedCoversPush = latest.status === "pass";
          if (!reviewedCoversPush && latest.status === "skipped") {
            // Only honor explicit user `--skip --reason` records directly; policy auto-skips
            // are always re-evaluated below against the exact push range and event.
            const round = store.getRound(latest.caseId, latest.round);
            if (round?.result) {
              try {
                const parsed = JSON.parse(round.result) as { skipped?: unknown; policySkip?: unknown };
                reviewedCoversPush = parsed.skipped === true && parsed.policySkip !== true;
              } catch {
                reviewedCoversPush = false;
              }
            }
          }
          if (reviewedCoversPush) {
            return {
              decision: "allow",
              reason: "head_reviewed",
              headSha,
              elapsedMs: elapsed(),
            };
          }
        }
      } finally {
        store.close();
      }
    }

    // Pure local policy check: allow if policy returns `skip` (zero network / zero Orca calls).
    let baseSha: string | null;
    if (input.targetBaseSha) {
      try {
        baseSha = runGit(repoRoot, ["rev-parse", "--verify", `${input.targetBaseSha}^{commit}`]);
      } catch {
        baseSha = null;
      }
    } else {
      baseSha = resolveReviewBaseSha(repoRoot, headSha, undefined, branch);
    }
    if (baseSha) {
      const changedFiles = collectRangeChangedFiles(repoRoot, baseSha, headSha);
      const glob = new PicomatchGlobMatcher();
      const l2Rules = loadBundledL2Rules(repoRoot);
      const changedPaths = changedFiles.map((f) => f.path);
      const policyDiff = resolvePolicyDiffForRange(repoRoot, baseSha, headSha);
      const risk = assessRisk(
        { changedPaths, ...(policyDiff ? { policyDiff } : {}) },
        l2Rules,
        glob,
      );
      const decision = decide(
        policyRes.policy,
        {
          event: input.event,
          changedFiles,
          risk: risk.tier,
          authorAgent: null,
          authorFamily: null,
          available: [],
          reviewState: null,
        },
        glob,
      );
      if (decision.action === "skip") {
        return {
          decision: "allow",
          reason: "policy_skip",
          headSha,
          elapsedMs: elapsed(),
        };
      }
    }

    if (policyRes.policy.enforce === false) {
      return {
        decision: "allow",
        reason: "enforce_disabled",
        headSha,
        notifyTitle: "owlgate: 提醒（enforce=false 未拦截）",
        notifyBody: formatReviewDenyMessage(headSha),
        elapsedMs: elapsed(),
      };
    }

    return {
      decision: "deny",
      reason: "unreviewed_head",
      headSha,
      denyMessage: formatReviewDenyMessage(headSha),
      elapsedMs: elapsed(),
    };
  } catch {
    return {
      decision: "allow",
      reason: "error_pass_through",
      elapsedMs: elapsed(),
    };
  }
}
