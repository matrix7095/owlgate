import { existsSync } from "node:fs";
import { parseL2RulesYaml, PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import {
  findRetiredPolicyKeyIssue, isDelegationRelaxationOnlyError, loadBundledL2Rules, loadTrustedBaselineL2Rules,
  resolvePolicyForHook, type RetiredPolicyKey,
} from "../../adapters/fs/policy.js";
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
export type GateNoticeItem =
  | { readonly kind: "invalid_layer"; readonly layer: "global" | "primary_repo"; readonly path: string; readonly error: string }
  | { readonly kind: "relaxed_layer"; readonly layer: "global" | "primary_repo"; readonly path: string; readonly relaxations: readonly string[] }
  | { readonly kind: "retired_key"; readonly path: string; readonly key: RetiredPolicyKey }
  | { readonly kind: "delegation_conflict"; readonly blocking: boolean; readonly error: string }
  | { readonly kind: "invalid_policy_allow"; readonly error: string; readonly includeTestHint?: boolean }
  | { readonly kind: "clean_sync_carry_forward"; readonly caseId: string; readonly sha7: string };

export interface ReviewGateResult {
  readonly decision: "allow" | "deny";
  readonly reason: "head_reviewed" | "clean_sync_carry_forward" | "policy_skip" | "policy_config_error" | "error_pass_through" | "unreviewed_head";
  readonly headSha?: string; readonly carriedForwardFrom?: string; readonly carriedForwardFromSha?: string;
  readonly denyMessage?: string; readonly notifyTitle?: string; readonly notifyBody?: string;
  readonly notifyItems?: readonly GateNoticeItem[];
  readonly elapsedMs: number;
}

const denyMsg = (headSha: string) =>
  `owlgate: HEAD ${headSha.slice(0, 7)} has not passed Reviewer yet. Run \`owlgate review\`, or skip with \`owlgate review --skip --reason "<reason>"\`.`;
const retiredKeyDenyMsg = (policyPath: string | undefined, key: RetiredPolicyKey) => {
  const p = policyPath ?? ".owlgate/policy.yaml";
  return key === "enforce"
    ? `owlgate: Policy file ${p} uses retired key \`enforce\` (blocked). Remove that line and re-run review (or skip once with \`owlgate review --skip --reason "<reason>"\`).`
    : `owlgate: Policy file ${p} uses retired key \`review.reviewer_family\` (blocked). Migrate to \`cross_family.reviewer\` and re-run review.`;
};

function buildGlobalNotice(
  p: Extract<ReturnType<typeof resolvePolicyForHook>, { passThrough: false }>,
): { readonly notifyTitle: string; readonly notifyBody: string; readonly notifyItems: readonly GateNoticeItem[] } | null {
  const titles: string[] = [], bodies: string[] = [], items: GateNoticeItem[] = [];
  const push = (t: string, b: string, item: GateNoticeItem) => { titles.push(t); bodies.push(b); items.push(item); };
  if (p.globalWarning) {
    push(p.globalWarning.notifyTitle, p.globalWarning.notifyBody, {
      kind: "invalid_layer", layer: "global", path: p.globalWarning.path, error: p.globalWarning.detail ?? p.globalWarning.notifyBody,
    });
  }
  if (p.inheritedRepoWarning) {
    push(p.inheritedRepoWarning.notifyTitle, p.inheritedRepoWarning.notifyBody, {
      kind: "invalid_layer", layer: "primary_repo", path: p.inheritedRepoWarning.path, error: p.inheritedRepoWarning.detail ?? p.inheritedRepoWarning.notifyBody,
    });
  }
  if (p.globalRelaxations.length > 0) {
    const gp = p.layers.global ?? "global policy.yaml";
    push("owlgate: Global policy relaxed default gates", `Global policy ${gp} includes relaxations: ${p.globalRelaxations.join("; ")}`, {
      kind: "relaxed_layer", layer: "global", path: gp, relaxations: p.globalRelaxations,
    });
  }
  if (p.inheritedRepoRelaxations?.length) {
    const rp = p.layers.repo ?? "primary .owlgate/policy.yaml";
    push("owlgate: Primary repo policy relaxed default gates", `Inherited primary repo policy ${rp} includes relaxations: ${p.inheritedRepoRelaxations.join("; ")}`, {
      kind: "relaxed_layer", layer: "primary_repo", path: rp, relaxations: p.inheritedRepoRelaxations,
    });
  }
  return bodies.length === 0 ? null : { notifyTitle: titles.length === 1 ? titles[0]! : "owlgate: Policy warnings (multi-layer)", notifyBody: bodies.join("\n"), notifyItems: items };
}

function mergeL2Monotonic(baseline: L2RuleSet, extra: L2RuleSet): L2RuleSet {
  const dedupe = <T,>(base: readonly T[], add: readonly T[], keyFn: (x: T) => string): readonly T[] => {
    const seen = new Set(base.map(keyFn));
    const out = [...base];
    for (const item of add) {
      const k = keyFn(item);
      if (!seen.has(k)) { seen.add(k); out.push(item); }
    }
    return out;
  };
  return {
    version: 1,
    path_globs: dedupe(baseline.path_globs, extra.path_globs, (r) => `${r.id}\0${r.pattern}`),
    command_patterns: dedupe(baseline.command_patterns, extra.command_patterns, (r) => `${r.id}\0${r.regex}`),
    change_types: dedupe(baseline.change_types, extra.change_types, (r) => `${r.id}\0${r.type}`),
  };
}

function loadPackagedOrEmptyL2(): L2RuleSet {
  try { return loadTrustedBaselineL2Rules(); } catch { return EMPTY_L2; }
}

function loadL2RulesForGate(repoRoot: string, headSha: string, useTarget: boolean): { l2Rules: L2RuleSet; relaxed: boolean } {
  if (!useTarget) {
    try { return { l2Rules: loadBundledL2Rules(repoRoot), relaxed: false }; } catch { return { l2Rules: loadPackagedOrEmptyL2(), relaxed: true }; }
  }
  const baseline = loadPackagedOrEmptyL2();
  const entry = readGitFileAtRef(repoRoot, headSha, "policy/l2-rules.yaml");
  if (entry.status !== "found") return { l2Rules: baseline, relaxed: entry.status === "broken" };
  try { return { l2Rules: mergeL2Monotonic(baseline, parseL2RulesYaml(entry.raw, `${headSha.slice(0, 7)}:policy/l2-rules.yaml`)), relaxed: false }; }
  catch { return { l2Rules: baseline, relaxed: true }; }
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
    let forcedDelegationConflictRelaxed = false;
    let delegationConflictNotice: { readonly notifyTitle: string; readonly notifyBody: string; readonly notifyItems: readonly GateNoticeItem[] } | null = null;
    if (useTarget) {
      const refPol = resolvePolicyForRef(repoRoot, headSha, policyOpts);
      if (!refPol.ok) {
        const retiredKey = findRetiredPolicyKeyIssue(refPol.issues ?? []);
        if (retiredKey) {
          const msg = retiredKeyDenyMsg(refPol.path, retiredKey);
          return {
            decision: "deny", reason: "policy_config_error", headSha, denyMessage: msg,
            notifyTitle: "owlgate: Policy contains retired key (blocked)", notifyBody: msg,
            notifyItems: [{ kind: "retired_key", path: refPol.path ?? ".owlgate/policy.yaml", key: retiredKey }],
            elapsedMs: elapsed(),
          };
        }
        if (isDelegationRelaxationOnlyError(refPol.issues ?? [])) {
          const fallback = resolvePolicyForHook(repoRoot, { ...policyOpts, repoPolicyOverride: null });
          if (fallback.passThrough) {
            return {
              decision: "deny", reason: "unreviewed_head", headSha, denyMessage: denyMsg(headSha),
              notifyTitle: "owlgate: Repo delegation override conflicts with global policy (still blocking)", notifyBody: refPol.error,
              notifyItems: [{ kind: "delegation_conflict", blocking: true, error: refPol.error }],
              elapsedMs: elapsed(),
            };
          }
          hookPol = fallback;
          forcedDelegationConflictRelaxed = true;
          delegationConflictNotice = {
            notifyTitle: "owlgate: Repo delegation override conflicts with global policy (enforcing global bounds)",
            notifyBody: refPol.error,
            notifyItems: [{ kind: "delegation_conflict", blocking: false, error: refPol.error }],
          };
        } else {
          return {
            decision: "allow", reason: "policy_config_error",
            notifyTitle: "owlgate: Invalid policy config (allowed through)", notifyBody: refPol.error,
            notifyItems: [{ kind: "invalid_policy_allow", error: refPol.error, includeTestHint: false }],
            elapsedMs: elapsed(),
          };
        }
      } else {
        hookPol = refPol.hook;
        if (hookPol.inheritedRepoWarning && isDelegationRelaxationOnlyError(hookPol.inheritedRepoWarning.issues)) {
          forcedDelegationConflictRelaxed = true;
        }
      }
    } else {
      const res = resolvePolicyForHook(repoRoot, policyOpts);
      if (res.passThrough) {
        const retiredKey = findRetiredPolicyKeyIssue(res.issues);
        if (retiredKey) {
          const msg = retiredKeyDenyMsg(res.path, retiredKey);
          return {
            decision: "deny", reason: "policy_config_error", headSha, denyMessage: msg,
            notifyTitle: "owlgate: Policy contains retired key (blocked)", notifyBody: msg,
            notifyItems: [{ kind: "retired_key", path: res.path ?? ".owlgate/policy.yaml", key: retiredKey }],
            elapsedMs: elapsed(),
          };
        }
        if (isDelegationRelaxationOnlyError(res.issues)) {
          const fallback = resolvePolicyForHook(repoRoot, { ...policyOpts, repoPolicyOverride: null });
          if (fallback.passThrough) {
            return {
              decision: "deny", reason: "unreviewed_head", headSha, denyMessage: denyMsg(headSha),
              notifyTitle: "owlgate: Repo delegation override conflicts with global policy (still blocking)", notifyBody: res.notifyBody,
              notifyItems: [{ kind: "delegation_conflict", blocking: true, error: res.errorDetail ?? res.notifyBody }],
              elapsedMs: elapsed(),
            };
          }
          hookPol = fallback;
          forcedDelegationConflictRelaxed = true;
          delegationConflictNotice = {
            notifyTitle: "owlgate: Repo delegation override conflicts with global policy (enforcing global bounds)",
            notifyBody: res.notifyBody,
            notifyItems: [{ kind: "delegation_conflict", blocking: false, error: res.errorDetail ?? res.notifyBody }],
          };
        } else {
          return {
            decision: "allow", reason: "policy_config_error", notifyTitle: res.notifyTitle, notifyBody: res.notifyBody,
            notifyItems: [{ kind: "invalid_policy_allow", error: res.errorDetail ?? res.notifyBody, includeTestHint: Boolean(res.errorDetail) }],
            elapsedMs: elapsed(),
          };
        }
      } else {
        hookPol = res;
        if (hookPol.inheritedRepoWarning && isDelegationRelaxationOnlyError(hookPol.inheritedRepoWarning.issues)) {
          forcedDelegationConflictRelaxed = true;
        }
      }
    }
    const effectivePolicy = hookPol.policy;
    const baseGlobalNotice = buildGlobalNotice(hookPol);
    const globalNotice = delegationConflictNotice
      ? baseGlobalNotice
        ? {
          notifyTitle: "owlgate: Policy warnings (multi-layer)",
          notifyBody: `${delegationConflictNotice.notifyBody}\n${baseGlobalNotice.notifyBody}`,
          notifyItems: [...delegationConflictNotice.notifyItems, ...baseGlobalNotice.notifyItems],
        }
        : delegationConflictNotice
      : baseGlobalNotice;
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

    let baseSha: string | null = null, diffBaseTree: string | null = null;
    let branchBaseDetails: ResolvedReviewBase | undefined;
    if (input.targetBaseSha) {
      try { baseSha = diffBaseTree = runGit(repoRoot, ["rev-parse", "--verify", `${input.targetBaseSha}^{commit}`]); } catch {}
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

    let gateRelaxed = forcedDelegationConflictRelaxed, policyDiffChecked = false;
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
            const body = `owlgate: Branch source patch matches passed review ${carry.passedCase.caseId} (${sha7}), allowed through. If remote requires checks, run \`owlgate review\` after pushing to sync owlgate/review instantly.`;
            const carryItem: GateNoticeItem = { kind: "clean_sync_carry_forward", caseId: carry.passedCase.caseId, sha7 };
            return allow("clean_sync_carry_forward", {
              carriedForwardFrom: carry.passedCase.caseId, carriedForwardFromSha: carry.passedCase.lastReviewedSha,
              notifyTitle: `owlgate: Carried forward review pass from ${sha7}`,
              notifyBody: globalNotice ? `${body}\n${globalNotice.notifyBody}` : body,
              notifyItems: globalNotice ? [carryItem, ...globalNotice.notifyItems] : [carryItem],
            });
          }
        }
      }
    }

    return { decision: "deny", reason: "unreviewed_head", headSha, denyMessage: denyMsg(headSha), ...(globalNotice ?? {}), elapsedMs: elapsed() };
  } catch { return { decision: "allow", reason: "error_pass_through", elapsedMs: elapsed() }; }
  finally { (store as SqliteV1Store | null)?.close(); }
}
