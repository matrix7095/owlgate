import { existsSync } from "node:fs";
import { loadL2RulesFromYaml, parseL2RulesYaml, PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { resolvePackagedAsset } from "../../adapters/fs/package-asset.js";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { loadBundledL2Rules, resolvePolicyForHook } from "../../adapters/fs/policy.js";
import {
  getMergeBase,
  parseRepoSlugFromUrl,
  resolveCurrentBranch,
  resolveDefaultBranch,
  resolveOriginUrl,
  resolvePrimaryRepoName,
  resolveRepoRoot,
  runGit,
} from "../../adapters/git/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import { decide, type PolicyEvent } from "../../kernel/policy.js";
import { assessRisk, detectPolicyRelaxation, type L2RuleSet } from "../../kernel/risk.js";
import {
  collectRangeChangedFiles,
  readGitFileAtRef,
  resolvePolicyDiffForRange,
  resolvePolicyForRef,
  resolveReviewBaseDetails,
  type ResolvedReviewBase,
} from "../cli/commands/review-helpers.js";
import { findCleanSyncPassedCase } from "./clean-sync.js";

const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export interface ReviewGateInput {
  readonly repoRoot: string;
  readonly event: PolicyEvent;
  readonly v1DbPath?: string;
  readonly targetHeadSha?: string;
  readonly targetBaseSha?: string;
  readonly targetBranch?: string;
  readonly targetRemote?: string;
  readonly isNewRemoteRef?: boolean;
}

export interface ReviewGateResult {
  readonly decision: "allow" | "deny";
  readonly reason:
    | "head_reviewed"
    | "clean_sync_carry_forward"
    | "policy_skip"
    | "enforce_disabled"
    | "policy_config_error"
    | "error_pass_through"
    | "unreviewed_head";
  readonly headSha?: string;
  readonly carriedForwardFrom?: string;
  readonly carriedForwardFromSha?: string;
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
    const revOut = runGit(repoRoot, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]).split(/\r?\n/);
    const checkedOutHead = revOut[0]?.trim() || runGit(repoRoot, ["rev-parse", "HEAD"]);
    const headSha = input.targetHeadSha ?? checkedOutHead;
    const useTargetCommitPolicy = Boolean(input.targetHeadSha && input.targetHeadSha !== checkedOutHead);
    const branch = input.targetBranch ?? (revOut[1]?.trim() || resolveCurrentBranch(repoRoot));
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
    const dbPath = input.v1DbPath ?? defaultV1DbPath();

    let effectivePolicy: OwlGatePolicy;
    if (useTargetCommitPolicy) {
      const refPol = resolvePolicyForRef(repoRoot, headSha);
      if (!refPol.ok) {
        return {
          decision: "allow",
          reason: "policy_config_error",
          notifyTitle: "owlgate: 策略配置无效（放行）",
          notifyBody: refPol.error,
          elapsedMs: elapsed(),
        };
      }
      effectivePolicy = refPol.policy;
    } else {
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
      effectivePolicy = policyRes.policy;
    }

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

    // Pure local policy check: allow if policy returns `skip` or clean-sync carry-forward matches.
    let baseSha: string | null = null;
    let diffBaseTree: string | null = null;
    let baseUnverified = false;
    let branchBaseDetails: ResolvedReviewBase | undefined;
    if (input.targetBaseSha) {
      try {
        baseSha = runGit(repoRoot, ["rev-parse", "--verify", `${input.targetBaseSha}^{commit}`]);
        diffBaseTree = baseSha;
      } catch {
        baseSha = null;
        baseUnverified = true;
      }
    } else if (input.isNewRemoteRef) {
      const remote = input.targetRemote?.trim();
      let publishedBase: string | null = null;
      let isConfiguredRemote = false;
      if (remote) {
        try {
          isConfiguredRemote = runGit(repoRoot, ["config", "--get", `remote.${remote}.url`]).length > 0;
        } catch {
          isConfiguredRemote = false;
        }
      }
      if (remote && isConfiguredRemote) {
        const defaultBranch = resolveDefaultBranch(repoRoot, branch);
        for (const candidate of [`refs/remotes/${remote}/HEAD`, `refs/remotes/${remote}/${defaultBranch}`]) {
          try {
            const mb = getMergeBase(repoRoot, candidate, headSha);
            if (mb && mb !== headSha) {
              publishedBase = mb;
              break;
            }
          } catch {
            // Remote ref absent; try next fallback.
          }
        }
      }
      baseSha = publishedBase;
      diffBaseTree = publishedBase ?? EMPTY_TREE_SHA;
    } else {
      branchBaseDetails = resolveReviewBaseDetails(repoRoot, headSha, undefined, branch);
      baseSha = branchBaseDetails.baseSha;
      diffBaseTree = baseSha;
    }

    let gateRelaxed = false;
    let policyDiffChecked = false;
    let lazyGlob: PicomatchGlobMatcher | null = null;
    const ensurePolicyDiffChecked = (): void => {
      if (policyDiffChecked || !diffBaseTree) return;
      policyDiffChecked = true;
      const policyDiff = resolvePolicyDiffForRange(repoRoot, baseSha, headSha);
      if (policyDiff && detectPolicyRelaxation(policyDiff, lazyGlob ?? new PicomatchGlobMatcher()).length > 0) {
        gateRelaxed = true;
      }
    };
    if (diffBaseTree) {
      const changedFiles = collectRangeChangedFiles(repoRoot, diffBaseTree, headSha);
      const glob = new PicomatchGlobMatcher();
      lazyGlob = glob;
      const loadPackagedOrEmptyL2 = (): L2RuleSet => {
        const packagedL2 = resolvePackagedAsset("policy", "l2-rules.yaml");
        if (packagedL2 && existsSync(packagedL2)) {
          try {
            return loadL2RulesFromYaml(packagedL2);
          } catch {
            // Fall back to empty set while gateRelaxed forces L2.
          }
        }
        return { version: 1, path_globs: [], command_patterns: [], change_types: [] };
      };
      let l2Rules: L2RuleSet;
      if (useTargetCommitPolicy) {
        const l2Entry = readGitFileAtRef(repoRoot, headSha, "policy/l2-rules.yaml");
        if (l2Entry.status === "found") {
          try {
            l2Rules = parseL2RulesYaml(l2Entry.raw, `${headSha.slice(0, 7)}:policy/l2-rules.yaml`);
          } catch {
            gateRelaxed = true;
            l2Rules = loadPackagedOrEmptyL2();
          }
        } else if (l2Entry.status === "broken") {
          gateRelaxed = true;
          l2Rules = loadPackagedOrEmptyL2();
        } else {
          l2Rules = loadPackagedOrEmptyL2();
        }
      } else {
        try {
          l2Rules = loadBundledL2Rules(repoRoot);
        } catch {
          gateRelaxed = true;
          l2Rules = loadPackagedOrEmptyL2();
        }
      }
      const changedPaths = changedFiles.map((f) => f.path);
      const risk = assessRisk({ changedPaths }, l2Rules, glob);
      const preliminaryTier = gateRelaxed ? "L2" : risk.tier;
      const decision = decide(
        effectivePolicy,
        {
          event: input.event,
          changedFiles,
          risk: preliminaryTier,
          authorAgent: null,
          authorFamily: null,
          available: [],
          reviewState: null,
        },
        glob,
      );
      if (decision.action === "skip") {
        ensurePolicyDiffChecked();
        if (!gateRelaxed) {
          return {
            decision: "allow",
            reason: "policy_skip",
            headSha,
            elapsedMs: elapsed(),
          };
        }
      }

      if (dbPath === ":memory:" || existsSync(dbPath)) {
        ensurePolicyDiffChecked();
        const effectiveTier = gateRelaxed ? "L2" : risk.tier;
        const carryBaseDetails = branchBaseDetails ?? resolveReviewBaseDetails(repoRoot, headSha, undefined, branch);
        if (carryBaseDetails.baseSha) {
          let carryRiskTier = effectiveTier;
          if (carryRiskTier !== "L2" && carryBaseDetails.baseSha !== baseSha) {
            const branchChanged = collectRangeChangedFiles(repoRoot, carryBaseDetails.baseSha, headSha);
            const branchPolicyDiff = resolvePolicyDiffForRange(repoRoot, carryBaseDetails.baseSha, headSha);
            const branchRisk = assessRisk(
              {
                changedPaths: branchChanged.map((f) => f.path),
                ...(branchPolicyDiff ? { policyDiff: branchPolicyDiff } : {}),
              },
              l2Rules,
              glob,
            );
            if (branchRisk.tier === "L2") carryRiskTier = "L2";
          }
          const store = new SqliteV1Store(dbPath);
          try {
            const carry = findCleanSyncPassedCase({
              repoRoot,
              store,
              repo,
              branch,
              baseSha: carryBaseDetails.baseSha,
              headSha,
              riskTier: carryRiskTier,
              usedRollingParentFallback: carryBaseDetails.usedRollingParentFallback,
              hasExplicitBase: false,
            });
            if (carry && carry.passedCase.lastReviewedSha) {
              const fromSha7 = carry.passedCase.lastReviewedSha.slice(0, 7);
              return {
                decision: "allow",
                reason: "clean_sync_carry_forward",
                headSha,
                carriedForwardFrom: carry.passedCase.caseId,
                carriedForwardFromSha: carry.passedCase.lastReviewedSha,
                notifyTitle: `owlgate: 沿用 ${fromSha7} 的审查通过记录`,
                notifyBody: `owlgate: 当前分支源码补丁与已通过审查 ${carry.passedCase.caseId} (${fromSha7}) 一致，已放行；如远端开启必需检查，推送后运行 \`owlgate review\` 即可秒级同步 owlgate/review 状态。`,
                elapsedMs: elapsed(),
              };
            }
          } finally {
            store.close();
          }
        }
      }
    }

    if (effectivePolicy.enforce === false && !baseUnverified) {
      ensurePolicyDiffChecked();
      if (!gateRelaxed) {
        return {
          decision: "allow",
          reason: "enforce_disabled",
          headSha,
          notifyTitle: "owlgate: 提醒（enforce=false 未拦截）",
          notifyBody: formatReviewDenyMessage(headSha),
          elapsedMs: elapsed(),
        };
      }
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
