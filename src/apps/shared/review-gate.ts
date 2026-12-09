import { existsSync } from "node:fs";
import { loadL2RulesFromYaml, parseL2RulesYaml, PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { resolvePackagedAsset } from "../../adapters/fs/package-asset.js";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { hasRetiredReviewerFamilyIssue, loadBundledL2Rules, resolvePolicyForHook } from "../../adapters/fs/policy.js";
import {
  getMergeBase, parseRepoSlugFromUrl, resolveCurrentBranch, resolveDefaultBranch, resolveOriginUrl,
  resolvePrimaryRepoName, resolveRepoRoot, runGit,
} from "../../adapters/git/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import { decide, type PolicyEvent } from "../../kernel/policy.js";
import { assessRisk, detectPolicyRelaxation, type L2RuleSet } from "../../kernel/risk.js";
import {
  collectRangeChangedFiles, readGitFileAtRef, resolvePolicyDiffForRange, resolvePolicyForRef,
  resolveReviewBaseDetails, type ResolvedReviewBase,
} from "../cli/commands/review-helpers.js";
import { findCleanSyncPassedCase } from "./clean-sync.js";

const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const EMPTY_L2: L2RuleSet = { version: 1, path_globs: [], command_patterns: [], change_types: [] };

export interface ReviewGateInput {
  readonly repoRoot: string; readonly event: PolicyEvent; readonly v1DbPath?: string;
  readonly targetHeadSha?: string; readonly targetBaseSha?: string; readonly targetBranch?: string;
  readonly targetRemote?: string; readonly isNewRemoteRef?: boolean; readonly env?: NodeJS.ProcessEnv;
}
export interface ReviewGateResult {
  readonly decision: "allow" | "deny";
  readonly reason: "head_reviewed" | "clean_sync_carry_forward" | "policy_skip" | "enforce_disabled" | "policy_config_error" | "error_pass_through" | "unreviewed_head";
  readonly headSha?: string; readonly carriedForwardFrom?: string; readonly carriedForwardFromSha?: string;
  readonly denyMessage?: string; readonly notifyTitle?: string; readonly notifyBody?: string; readonly elapsedMs: number;
}

const denyMsg = (headSha: string) =>
  `owlgate: HEAD ${headSha.slice(0, 7)} 还没有通过 Reviewer。运行 \`owlgate review\` 审查；如需跳过，运行 \`owlgate review --skip --reason "<原因>"\`。`;
const retiredKeyDenyMsg = (policyPath: string | undefined) =>
  `owlgate: 策略文件 ${policyPath ?? ".owlgate/policy.yaml"} 使用了已移除的配置键 \`review.reviewer_family\`，已拦截。请迁移为 \`cross_family.reviewer\` 后重新审查。`;

function buildGlobalNotice(
  p: Extract<ReturnType<typeof resolvePolicyForHook>, { passThrough: false }>,
  suppressPath?: string | null,
): { readonly notifyTitle: string; readonly notifyBody: string } | null {
  const titles: string[] = [], bodies: string[] = [];
  const push = (t: string, b: string) => { titles.push(t); bodies.push(b); };
  if (p.globalWarning) push(p.globalWarning.notifyTitle, p.globalWarning.notifyBody);
  if (p.inheritedRepoWarning) push(p.inheritedRepoWarning.notifyTitle, p.inheritedRepoWarning.notifyBody);
  if (p.globalRelaxations.length > 0) {
    const gp = p.layers.global ?? "全局 policy.yaml";
    if (!(suppressPath && gp === suppressPath && p.globalRelaxations.every((r) => r.includes("enforce")))) {
      push("owlgate: 全局策略已放宽默认门禁", `全局策略 ${gp} 包含放宽项：${p.globalRelaxations.join("；")}`);
    }
  }
  if (p.inheritedRepoRelaxations?.length) {
    push("owlgate: 主仓策略已放宽默认门禁", `继承的主仓策略 ${p.layers.repo ?? "主仓 .owlgate/policy.yaml"} 包含放宽项：${p.inheritedRepoRelaxations.join("；")}`);
  }
  return bodies.length === 0 ? null : { notifyTitle: titles.length === 1 ? titles[0]! : "owlgate: 策略告警（多层生效）", notifyBody: bodies.join("\n") };
}

function loadPackagedOrEmptyL2(): L2RuleSet {
  const p = resolvePackagedAsset("policy", "l2-rules.yaml");
  if (p && existsSync(p)) { try { return loadL2RulesFromYaml(p); } catch {} }
  return EMPTY_L2;
}

function loadL2RulesForGate(repoRoot: string, headSha: string, useTarget: boolean): { l2Rules: L2RuleSet; relaxed: boolean } {
  if (!useTarget) {
    try { return { l2Rules: loadBundledL2Rules(repoRoot), relaxed: false }; } catch { return { l2Rules: loadPackagedOrEmptyL2(), relaxed: true }; }
  }
  const entry = readGitFileAtRef(repoRoot, headSha, "policy/l2-rules.yaml");
  if (entry.status !== "found") return { l2Rules: loadPackagedOrEmptyL2(), relaxed: entry.status === "broken" };
  try { return { l2Rules: parseL2RulesYaml(entry.raw, `${headSha.slice(0, 7)}:policy/l2-rules.yaml`), relaxed: false }; }
  catch { return { l2Rules: loadPackagedOrEmptyL2(), relaxed: true }; }
}

export function evaluateLocalReviewGate(input: ReviewGateInput): ReviewGateResult {
  const t0 = performance.now();
  const elapsed = () => Math.round((performance.now() - t0) * 100) / 100;
  let store: SqliteV1Store | null = null;
  try {
    const repoRoot = resolveRepoRoot(input.repoRoot);
    const revOut = runGit(repoRoot, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]).split(/\r?\n/);
    const headSha = input.targetHeadSha ?? (revOut[0]?.trim() || runGit(repoRoot, ["rev-parse", "HEAD"]));
    const useTarget = Boolean(input.targetHeadSha);
    const branch = input.targetBranch ?? (revOut[1]?.trim() || resolveCurrentBranch(repoRoot));
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
    const dbPath = input.v1DbPath ?? defaultV1DbPath();
    const openStore = (): SqliteV1Store | null => store ?? (dbPath !== ":memory:" && !existsSync(dbPath) ? null : (store = new SqliteV1Store(dbPath)));
    const policyOpts = input.env ? { env: input.env } : undefined;

    let hookPol: Extract<ReturnType<typeof resolvePolicyForHook>, { passThrough: false }>;
    if (useTarget) {
      const refPol = resolvePolicyForRef(repoRoot, headSha, policyOpts);
      if (!refPol.ok) {
        if (hasRetiredReviewerFamilyIssue(refPol.issues ?? [])) {
          const msg = retiredKeyDenyMsg(refPol.path);
          return { decision: "deny", reason: "policy_config_error", headSha, denyMessage: msg, notifyTitle: "owlgate: 策略含已移除配置键（已拦截）", notifyBody: msg, elapsedMs: elapsed() };
        }
        return { decision: "allow", reason: "policy_config_error", notifyTitle: "owlgate: 策略配置无效（放行）", notifyBody: refPol.error, elapsedMs: elapsed() };
      }
      hookPol = refPol.hook;
    } else {
      const res = resolvePolicyForHook(repoRoot, policyOpts);
      if (res.passThrough) {
        if (hasRetiredReviewerFamilyIssue(res.issues)) {
          const msg = retiredKeyDenyMsg(res.path);
          return { decision: "deny", reason: "policy_config_error", headSha, denyMessage: msg, notifyTitle: "owlgate: 策略含已移除配置键（已拦截）", notifyBody: msg, elapsedMs: elapsed() };
        }
        return { decision: "allow", reason: "policy_config_error", notifyTitle: res.notifyTitle, notifyBody: res.notifyBody, elapsedMs: elapsed() };
      }
      hookPol = res;
    }
    const effectivePolicy = hookPol.policy;
    const globalNotice = buildGlobalNotice(hookPol);
    const allow = (reason: ReviewGateResult["reason"], extra: Partial<ReviewGateResult> = {}): ReviewGateResult =>
      ({ decision: "allow", reason, headSha, ...(globalNotice ?? {}), ...extra, elapsedMs: elapsed() });

    const st0 = openStore();
    if (st0) {
      const latest = st0.findLatestCase({ role: "reviewer", kind: "review", repo, branch }) ??
        st0.findLatestCase({ role: "reviewer", kind: "review", worktreePath: normalizeWorktreePath(repoRoot) });
      if (latest?.lastReviewedSha === headSha) {
        let passed = latest.status === "pass";
        if (!passed && latest.status === "skipped") {
          try {
            const p = JSON.parse(st0.getRound(latest.caseId, latest.round)?.result ?? "") as { skipped?: unknown; policySkip?: unknown };
            passed = p.skipped === true && p.policySkip !== true;
          } catch {}
        }
        if (passed) return allow("head_reviewed");
      }
    }

    let baseSha: string | null = null, diffBaseTree: string | null = null, baseUnverified = false;
    let branchBaseDetails: ResolvedReviewBase | undefined;
    if (input.targetBaseSha) {
      try { baseSha = diffBaseTree = runGit(repoRoot, ["rev-parse", "--verify", `${input.targetBaseSha}^{commit}`]); } catch { baseUnverified = true; }
    } else if (input.isNewRemoteRef) {
      const remote = input.targetRemote?.trim();
      if (remote) {
        let configured = false;
        try { configured = runGit(repoRoot, ["config", "--get", `remote.${remote}.url`]).length > 0; } catch {}
        if (configured) {
          for (const cand of [`refs/remotes/${remote}/HEAD`, `refs/remotes/${remote}/${resolveDefaultBranch(repoRoot, branch)}`]) {
            try { const mb = getMergeBase(repoRoot, cand, headSha); if (mb) { baseSha = mb; break; } } catch {}
          }
        }
      }
      diffBaseTree = baseSha ?? EMPTY_TREE_SHA;
    } else {
      branchBaseDetails = resolveReviewBaseDetails(repoRoot, headSha, undefined, branch);
      baseSha = diffBaseTree = branchBaseDetails.baseSha;
    }

    let gateRelaxed = false, policyDiffChecked = false;
    let lazyGlob: PicomatchGlobMatcher | null = null;
    const ensurePolicyDiff = () => {
      if (policyDiffChecked || !diffBaseTree) return;
      policyDiffChecked = true;
      const pd = resolvePolicyDiffForRange(repoRoot, baseSha, headSha, undefined, policyOpts);
      if (pd && detectPolicyRelaxation(pd, lazyGlob ?? new PicomatchGlobMatcher()).length > 0) gateRelaxed = true;
    };

    if (diffBaseTree) {
      const changedFiles = collectRangeChangedFiles(repoRoot, diffBaseTree, headSha);
      const glob = (lazyGlob = new PicomatchGlobMatcher());
      const { l2Rules, relaxed } = loadL2RulesForGate(repoRoot, headSha, useTarget);
      if (relaxed) gateRelaxed = true;
      const risk = assessRisk({ changedPaths: changedFiles.map((f) => f.path) }, l2Rules, glob);
      const decision = decide(effectivePolicy, {
        event: input.event, changedFiles, risk: gateRelaxed ? "L2" : risk.tier,
        authorAgent: null, authorFamily: null, available: [], reviewState: null,
      }, glob);
      if (decision.action === "skip") { ensurePolicyDiff(); if (!gateRelaxed) return allow("policy_skip"); }

      const st1 = openStore();
      if (st1) {
        ensurePolicyDiff();
        const carryBase = branchBaseDetails ?? resolveReviewBaseDetails(repoRoot, headSha, undefined, branch);
        if (carryBase.baseSha) {
          let carryRiskTier = gateRelaxed ? "L2" : risk.tier;
          if (carryRiskTier !== "L2" && carryBase.baseSha !== baseSha) {
            const bChanged = collectRangeChangedFiles(repoRoot, carryBase.baseSha, headSha);
            const bPd = resolvePolicyDiffForRange(repoRoot, carryBase.baseSha, headSha, undefined, policyOpts);
            if (assessRisk({ changedPaths: bChanged.map((f) => f.path), ...(bPd ? { policyDiff: bPd } : {}) }, l2Rules, glob).tier === "L2") carryRiskTier = "L2";
          }
          const carry = findCleanSyncPassedCase({
            repoRoot, store: st1, repo, branch, worktreePath: normalizeWorktreePath(repoRoot),
            baseSha: carryBase.baseSha, headSha, riskTier: carryRiskTier,
            usedRollingParentFallback: carryBase.usedRollingParentFallback, hasExplicitBase: false,
          });
          if (carry?.passedCase.lastReviewedSha) {
            const sha7 = carry.passedCase.lastReviewedSha.slice(0, 7);
            const body = `owlgate: 当前分支源码补丁与已通过审查 ${carry.passedCase.caseId} (${sha7}) 一致，已放行；如远端开启必需检查，推送后运行 \`owlgate review\` 即可秒级同步 owlgate/review 状态。`;
            return allow("clean_sync_carry_forward", {
              carriedForwardFrom: carry.passedCase.caseId, carriedForwardFromSha: carry.passedCase.lastReviewedSha,
              notifyTitle: `owlgate: 沿用 ${sha7} 的审查通过记录`, notifyBody: globalNotice ? `${body}\n${globalNotice.notifyBody}` : body,
            });
          }
        }
      }
    }

    if (effectivePolicy.enforce === false && !baseUnverified) {
      ensurePolicyDiff();
      if (!gateRelaxed) {
        const egp = hookPol.fieldSources["enforce"] === "global" ? (hookPol.layers.global ?? null) : null;
        const body = egp ? `${denyMsg(headSha)}（来源：全局策略 ${egp}）` : denyMsg(headSha);
        const extra = buildGlobalNotice(hookPol, egp);
        return allow("enforce_disabled", {
          notifyTitle: egp ? "owlgate: 提醒（全局 enforce=false 未拦截）" : "owlgate: 提醒（enforce=false 未拦截）",
          notifyBody: extra ? `${body}\n${extra.notifyBody}` : body,
        });
      }
    }
    return { decision: "deny", reason: "unreviewed_head", headSha, denyMessage: denyMsg(headSha), ...(globalNotice ?? {}), elapsedMs: elapsed() };
  } catch { return { decision: "allow", reason: "error_pass_through", elapsedMs: elapsed() }; }
  finally { (store as SqliteV1Store | null)?.close(); }
}
