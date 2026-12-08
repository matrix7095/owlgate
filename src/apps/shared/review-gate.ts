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
  readonly env?: NodeJS.ProcessEnv;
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
  return `owlgate: HEAD ${headSha.slice(0, 7)} 还没有通过 Reviewer。运行 \`owlgate review\` 审查；如需跳过，运行 \`owlgate review --skip --reason "<原因>"\`。`;
}

function buildGlobalNotice(
  policyRes: Extract<ReturnType<typeof resolvePolicyForHook>, { passThrough: false }>,
  suppressGlobalEnforcePath?: string | null,
): { readonly notifyTitle: string; readonly notifyBody: string } | null {
  const titles: string[] = [];
  const bodies: string[] = [];
  const push = (t: string, b: string) => {
    titles.push(t);
    bodies.push(b);
  };
  if (policyRes.globalWarning) push(policyRes.globalWarning.notifyTitle, policyRes.globalWarning.notifyBody);
  if (policyRes.inheritedRepoWarning) {
    push(policyRes.inheritedRepoWarning.notifyTitle, policyRes.inheritedRepoWarning.notifyBody);
  }
  if (policyRes.globalRelaxations.length > 0) {
    const gp = policyRes.layers.global ?? "全局 policy.yaml";
    const suppressed =
      Boolean(suppressGlobalEnforcePath && gp === suppressGlobalEnforcePath) &&
      policyRes.globalRelaxations.every((r) => r.includes("enforce"));
    if (!suppressed) push("owlgate: 全局策略已放宽默认门禁", `全局策略 ${gp} 包含放宽项：${policyRes.globalRelaxations.join("；")}`);
  }
  if (policyRes.inheritedRepoRelaxations?.length) {
    const rp = policyRes.layers.repo ?? "主仓 .owlgate/policy.yaml";
    push("owlgate: 主仓策略已放宽默认门禁", `继承的主仓策略 ${rp} 包含放宽项：${policyRes.inheritedRepoRelaxations.join("；")}`);
  }
  return bodies.length === 0
    ? null
    : { notifyTitle: titles.length === 1 ? titles[0]! : "owlgate: 策略告警（多层生效）", notifyBody: bodies.join("\n") };
}

function loadPackagedOrEmptyL2(): L2RuleSet {
  const packagedL2 = resolvePackagedAsset("policy", "l2-rules.yaml");
  if (packagedL2 && existsSync(packagedL2)) {
    try {
      return loadL2RulesFromYaml(packagedL2);
    } catch {
    }
  }
  return { version: 1, path_globs: [], command_patterns: [], change_types: [] };
}

/**
 * Local-only (<500ms, zero network calls, zero Orca CLI spawns) review gate check.
 * Shared by plugin `agent.tool.before` hook and `owlgate check-push --stdin`.
 */
export function evaluateLocalReviewGate(input: ReviewGateInput): ReviewGateResult {
  const t0 = performance.now();
  const elapsed = () => Math.round((performance.now() - t0) * 100) / 100;
  let store: SqliteV1Store | null = null;
  const closeStore = () => {
    store?.close();
  };

  try {
    const repoRoot = resolveRepoRoot(input.repoRoot);
    const revOut = runGit(repoRoot, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]).split(/\r?\n/);
    const headSha = input.targetHeadSha ?? (revOut[0]?.trim() || runGit(repoRoot, ["rev-parse", "HEAD"]));
    const useTargetCommitPolicy = Boolean(input.targetHeadSha);
    const branch = input.targetBranch ?? (revOut[1]?.trim() || resolveCurrentBranch(repoRoot));
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
    const dbPath = input.v1DbPath ?? defaultV1DbPath();
    const openStore = (): SqliteV1Store | null => {
      if (store) return store;
      if (dbPath !== ":memory:" && !existsSync(dbPath)) return null;
      return (store = new SqliteV1Store(dbPath));
    };

    const policyOpts = input.env ? { env: input.env } : undefined;
    let hookPol: Extract<ReturnType<typeof resolvePolicyForHook>, { passThrough: false }>;
    if (useTargetCommitPolicy) {
      const refPol = resolvePolicyForRef(repoRoot, headSha, policyOpts);
      if (!refPol.ok) {
        return {
          decision: "allow",
          reason: "policy_config_error",
          notifyTitle: "owlgate: 策略配置无效（放行）",
          notifyBody: refPol.error,
          elapsedMs: elapsed(),
        };
      }
      hookPol = refPol.hook;
    } else {
      const res = resolvePolicyForHook(repoRoot, policyOpts);
      if (res.passThrough) {
        return {
          decision: "allow",
          reason: "policy_config_error",
          notifyTitle: res.notifyTitle,
          notifyBody: res.notifyBody,
          elapsedMs: elapsed(),
        };
      }
      hookPol = res;
    }
    const effectivePolicy: OwlGatePolicy = hookPol.policy;
    const globalNotice = buildGlobalNotice(hookPol);
    const enforceGlobalPath = hookPol.fieldSources["enforce"] === "global" ? (hookPol.layers.global ?? null) : null;

    const st0 = openStore();
    if (st0) {
      const latest =
        st0.findLatestCase({ role: "reviewer", kind: "review", repo, branch }) ??
        st0.findLatestCase({ role: "reviewer", kind: "review", worktreePath: normalizeWorktreePath(repoRoot) });
      if (latest?.lastReviewedSha === headSha) {
        let passed = latest.status === "pass";
        if (!passed && latest.status === "skipped") {
          const round = st0.getRound(latest.caseId, latest.round);
          if (round?.result) {
            try {
              const p = JSON.parse(round.result) as { skipped?: unknown; policySkip?: unknown };
              passed = p.skipped === true && p.policySkip !== true;
            } catch {
            }
          }
        }
        if (passed) {
          return { decision: "allow", reason: "head_reviewed", headSha, ...(globalNotice ?? {}), elapsedMs: elapsed() };
        }
      }
    }

    let baseSha: string | null = null;
    let diffBaseTree: string | null = null;
    let baseUnverified = false;
    let branchBaseDetails: ResolvedReviewBase | undefined;
    if (input.targetBaseSha) {
      try {
        baseSha = diffBaseTree = runGit(repoRoot, ["rev-parse", "--verify", `${input.targetBaseSha}^{commit}`]);
      } catch {
        baseUnverified = true;
      }
    } else if (input.isNewRemoteRef) {
      const remote = input.targetRemote?.trim();
      if (remote) {
        let configured = false;
        try {
          configured = runGit(repoRoot, ["config", "--get", `remote.${remote}.url`]).length > 0;
        } catch {
        }
        if (configured) {
          const defBr = resolveDefaultBranch(repoRoot, branch);
          for (const cand of [`refs/remotes/${remote}/HEAD`, `refs/remotes/${remote}/${defBr}`]) {
            try {
              const mb = getMergeBase(repoRoot, cand, headSha);
              if (mb) {
                baseSha = mb;
                break;
              }
            } catch {
            }
          }
        }
      }
      diffBaseTree = baseSha ?? EMPTY_TREE_SHA;
    } else {
      branchBaseDetails = resolveReviewBaseDetails(repoRoot, headSha, undefined, branch);
      baseSha = diffBaseTree = branchBaseDetails.baseSha;
    }

    let gateRelaxed = false;
    let policyDiffChecked = false;
    let lazyGlob: PicomatchGlobMatcher | null = null;
    const ensurePolicyDiffChecked = (): void => {
      if (policyDiffChecked || !diffBaseTree) return;
      policyDiffChecked = true;
      const pd = resolvePolicyDiffForRange(repoRoot, baseSha, headSha, undefined, policyOpts);
      if (pd && detectPolicyRelaxation(pd, lazyGlob ?? new PicomatchGlobMatcher()).length > 0) gateRelaxed = true;
    };

    if (diffBaseTree) {
      const changedFiles = collectRangeChangedFiles(repoRoot, diffBaseTree, headSha);
      const glob = (lazyGlob = new PicomatchGlobMatcher());
      let l2Rules: L2RuleSet;
      if (useTargetCommitPolicy) {
        const entry = readGitFileAtRef(repoRoot, headSha, "policy/l2-rules.yaml");
        if (entry.status === "found") {
          try {
            l2Rules = parseL2RulesYaml(entry.raw, `${headSha.slice(0, 7)}:policy/l2-rules.yaml`);
          } catch {
            l2Rules = loadPackagedOrEmptyL2();
            gateRelaxed = true;
          }
        } else {
          l2Rules = loadPackagedOrEmptyL2();
          if (entry.status === "broken") gateRelaxed = true;
        }
      } else {
        try {
          l2Rules = loadBundledL2Rules(repoRoot);
        } catch {
          l2Rules = loadPackagedOrEmptyL2();
          gateRelaxed = true;
        }
      }
      const risk = assessRisk({ changedPaths: changedFiles.map((f) => f.path) }, l2Rules, glob);
      const decision = decide(
        effectivePolicy,
        {
          event: input.event,
          changedFiles,
          risk: gateRelaxed ? "L2" : risk.tier,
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
          return { decision: "allow", reason: "policy_skip", headSha, ...(globalNotice ?? {}), elapsedMs: elapsed() };
        }
      }

      const st1 = openStore();
      if (st1) {
        ensurePolicyDiffChecked();
        const carryBase = branchBaseDetails ?? resolveReviewBaseDetails(repoRoot, headSha, undefined, branch);
        if (carryBase.baseSha) {
          let carryRiskTier = gateRelaxed ? "L2" : risk.tier;
          if (carryRiskTier !== "L2" && carryBase.baseSha !== baseSha) {
            const branchChanged = collectRangeChangedFiles(repoRoot, carryBase.baseSha, headSha);
            const branchPd = resolvePolicyDiffForRange(repoRoot, carryBase.baseSha, headSha, undefined, policyOpts);
            const branchRisk = assessRisk(
              { changedPaths: branchChanged.map((f) => f.path), ...(branchPd ? { policyDiff: branchPd } : {}) },
              l2Rules,
              glob,
            );
            if (branchRisk.tier === "L2") carryRiskTier = "L2";
          }
          const carryRes = findCleanSyncPassedCase({
            repoRoot,
            store: st1,
            repo,
            branch,
            baseSha: carryBase.baseSha,
            headSha,
            riskTier: carryRiskTier,
            usedRollingParentFallback: carryBase.usedRollingParentFallback,
            hasExplicitBase: false,
          });
          if (carryRes?.passedCase.lastReviewedSha) {
            const sha7 = carryRes.passedCase.lastReviewedSha.slice(0, 7);
            const baseBody = `owlgate: 当前分支源码补丁与已通过审查 ${carryRes.passedCase.caseId} (${sha7}) 一致，已放行；如远端开启必需检查，推送后运行 \`owlgate review\` 即可秒级同步 owlgate/review 状态。`;
            return {
              decision: "allow",
              reason: "clean_sync_carry_forward",
              headSha,
              carriedForwardFrom: carryRes.passedCase.caseId,
              carriedForwardFromSha: carryRes.passedCase.lastReviewedSha,
              notifyTitle: `owlgate: 沿用 ${sha7} 的审查通过记录`,
              notifyBody: globalNotice ? `${baseBody}\n${globalNotice.notifyBody}` : baseBody,
              elapsedMs: elapsed(),
            };
          }
        }
      }
    }

    if (effectivePolicy.enforce === false && !baseUnverified) {
      ensurePolicyDiffChecked();
      if (!gateRelaxed) {
        const baseBody = enforceGlobalPath
          ? `${formatReviewDenyMessage(headSha)}（来源：全局策略 ${enforceGlobalPath}）`
          : formatReviewDenyMessage(headSha);
        const extra = buildGlobalNotice(hookPol, enforceGlobalPath);
        return {
          decision: "allow",
          reason: "enforce_disabled",
          headSha,
          notifyTitle: enforceGlobalPath
            ? "owlgate: 提醒（全局 enforce=false 未拦截）"
            : "owlgate: 提醒（enforce=false 未拦截）",
          notifyBody: extra ? `${baseBody}\n${extra.notifyBody}` : baseBody,
          elapsedMs: elapsed(),
        };
      }
    }

    return {
      decision: "deny",
      reason: "unreviewed_head",
      headSha,
      denyMessage: formatReviewDenyMessage(headSha),
      ...(globalNotice ?? {}),
      elapsedMs: elapsed(),
    };
  } catch {
    return { decision: "allow", reason: "error_pass_through", elapsedMs: elapsed() };
  } finally {
    closeStore();
  }
}
