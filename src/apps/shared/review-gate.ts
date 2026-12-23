import { existsSync } from "node:fs";
import { parseL2RulesYaml, PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import {
  isDelegationRelaxationOnlyError, loadBundledL2Rules, loadTrustedBaselineL2Rules,
  mergeL2RuleSetsMonotonic, resolvePolicyForHook, type PolicyFieldIssue,
} from "../../adapters/fs/policy.js";
import {
  getMergeBase, parseRepoSlugFromUrl, resolveCurrentBranch, resolveDefaultBranch, resolveHeadSha,
  resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot, runGit,
} from "../../adapters/git/index.js";
import { defaultV1DbPath, resolveV1StateDir, SqliteV1Store } from "../../adapters/sqlite/store.js";
import { decide, resolveReviewConfig, type PolicyEvent } from "../../kernel/policy.js";
import { decodeRoundOutcome } from "../../kernel/round-outcome.js";
import { assessRisk, detectPolicyRelaxation, type L2RuleSet } from "../../kernel/risk.js";
import {
  collectRangeChangedFiles, loadPolicyForRef, readGitFileAtRef, resolvePolicyDiffForRange, resolvePolicyForRef,
  resolveReviewBaseDetails, type ResolvedReviewBase,
} from "./git-policy-ref.js";
import { inspectPlanGate, hasPlanReceipt, ownerRequired, PLAN_RECOVERY, PLAN_UNAVAILABLE } from "./plan-evidence.js";
import { findCleanSyncPassedCase } from "./clean-sync.js";
import { judgedUnderScope, readProjectScope } from "./project-scope.js";

// The empty tree has one id per object format: SHA-1 (40 characters) and SHA-256 (64).
const EMPTY_TREE_SHA1 = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const EMPTY_TREE_SHA256 = "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321";
const EMPTY_L2: L2RuleSet = { version: 1, path_globs: [], command_patterns: [], change_types: [] };

export interface ReviewGateInput {
  readonly repoRoot: string; readonly event: PolicyEvent; readonly v1DbPath?: string;
  readonly targetHeadSha?: string; readonly targetBaseSha?: string; readonly targetBranch?: string;
  readonly targetRemote?: string; readonly isNewRemoteRef?: boolean; readonly env?: NodeJS.ProcessEnv;
}
export type GateNoticeItem =
  | { readonly kind: "invalid_layer"; readonly layer: "global" | "primary_repo"; readonly path: string; readonly error: string }
  | { readonly kind: "relaxed_layer"; readonly layer: "global" | "primary_repo"; readonly path: string; readonly relaxations: readonly string[] }
  | { readonly kind: "delegation_conflict"; readonly blocking: boolean; readonly error: string }
  | { readonly kind: "invalid_policy_allow"; readonly error: string; readonly includeTestHint?: boolean }
  | { readonly kind: "clean_sync_carry_forward"; readonly caseId: string; readonly sha7: string };

export interface ReviewGateResult {
  readonly decision: "allow" | "deny";
  readonly reason: "head_reviewed" | "clean_sync_carry_forward" | "policy_skip" | "policy_config_error" | "error_pass_through" | "unreviewed_head" | "plan_required" | "plan_owner";
  readonly headSha?: string; readonly carriedForwardFrom?: string; readonly carriedForwardFromSha?: string;
  readonly denyMessage?: string; readonly notifyTitle?: string; readonly notifyBody?: string;
  readonly notifyItems?: readonly GateNoticeItem[];
  readonly elapsedMs: number;
}

const denyMsg = (headSha: string) =>
  `owlgate: HEAD ${headSha.slice(0, 7)} has not passed Reviewer yet. Run \`owlgate review\`, or skip with \`owlgate review --skip --reason "<reason>"\`.`;
const isGitTimeoutError = (err: unknown): boolean =>
  typeof err === "object" && err !== null && (
    (err as { code?: unknown }).code === "ETIMEDOUT" ||
    ((err as { killed?: unknown; signal?: unknown }).killed === true && (err as { signal?: unknown }).signal === "SIGTERM")
  );
const hasDeniedRetiredPolicyKeyIssue = (issues: readonly PolicyFieldIssue[]): boolean =>
  issues.some((i) => i.keyword === "additionalProperties" && (
    (i.path === "/" && i.message.includes('"enforce"')) ||
    (i.path === "/review" && i.message.includes('"reviewer_family"'))
  ));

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
  try { return { l2Rules: mergeL2RuleSetsMonotonic(baseline, parseL2RulesYaml(entry.raw, `${headSha.slice(0, 7)}:policy/l2-rules.yaml`)), relaxed: false }; }
  catch { return { l2Rules: baseline, relaxed: true }; }
}

export function evaluateLocalReviewGate(input: ReviewGateInput): ReviewGateResult {
  const t0 = performance.now();
  const elapsed = () => Math.round((performance.now() - t0) * 100) / 100;
  let store: SqliteV1Store | null = null, planRequired = false;
  try {
    const repoRoot = resolveRepoRoot(input.repoRoot);
    const headSha = input.targetHeadSha ?? resolveHeadSha(repoRoot);
    const useTarget = Boolean(input.targetHeadSha);
    const branch = input.targetBranch ?? resolveCurrentBranch(repoRoot);
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
    const dbPath = input.v1DbPath ?? defaultV1DbPath();
    const openStore = (): SqliteV1Store | null => store ?? (dbPath !== ":memory:" && !existsSync(dbPath) ? null : (store = new SqliteV1Store(dbPath)));
    const planGate = inspectPlanGate(repoRoot, headSha);
    if (planGate.kind === "unknown") return { decision: "deny", reason: "policy_config_error", headSha, denyMessage: PLAN_UNAVAILABLE, elapsedMs: elapsed() };
    if (planGate.kind === "owner") return { decision: "deny", reason: "plan_owner", headSha, denyMessage: ownerRequired(planGate), elapsedMs: elapsed() };
    planRequired = planGate.kind === "required";
    const policyOpts = input.env ? { env: input.env } : undefined;

    let hookPol: Extract<ReturnType<typeof resolvePolicyForHook>, { passThrough: false }>;
    let forcedDelegationConflictRelaxed = false;
    let delegationConflictNotice: {
      readonly notifyTitle: string;
      readonly notifyBody: string;
      readonly notifyItems: readonly GateNoticeItem[];
    } | null = null;
    const failedPolicy = (() => {
      if (useTarget) {
        const refPol = resolvePolicyForRef(repoRoot, headSha, policyOpts);
        if (refPol.ok) {
          hookPol = refPol.hook;
          return null;
        }
        return {
          issues: refPol.issues ?? [],
          notifyTitle: "owlgate: Invalid policy config (allowed through)",
          notifyBody: refPol.error,
          errorDetail: refPol.error,
          includeTestHint: false,
        };
      }
      const res = resolvePolicyForHook(repoRoot, policyOpts);
      if (!res.passThrough) {
        hookPol = res;
        return null;
      }
      return {
        issues: res.issues,
        notifyTitle: res.notifyTitle,
        notifyBody: res.notifyBody,
        errorDetail: res.errorDetail ?? res.notifyBody,
        includeTestHint: Boolean(res.errorDetail),
      };
    })();
    if (failedPolicy) {
      if (planRequired || hasDeniedRetiredPolicyKeyIssue(failedPolicy.issues)) {
        return {
          decision: "deny",
          reason: "policy_config_error",
          headSha,
          denyMessage: failedPolicy.errorDetail,
          notifyTitle: "owlgate: Invalid policy config",
          notifyBody: failedPolicy.notifyBody,
          elapsedMs: elapsed(),
        };
      }
      if (!isDelegationRelaxationOnlyError(failedPolicy.issues)) {
        return {
          decision: "allow",
          reason: "policy_config_error",
          headSha,
          notifyTitle: failedPolicy.notifyTitle,
          notifyBody: failedPolicy.notifyBody,
          notifyItems: [{
            kind: "invalid_policy_allow",
            error: failedPolicy.errorDetail,
            includeTestHint: failedPolicy.includeTestHint,
          }],
          elapsedMs: elapsed(),
        };
      }
      const fallback = resolvePolicyForHook(repoRoot, { ...policyOpts, repoPolicyOverride: null });
      if (fallback.passThrough) {
        return {
          decision: "deny",
          reason: "unreviewed_head",
          headSha,
          denyMessage: denyMsg(headSha),
          notifyTitle: "owlgate: Repo delegation override conflicts with global policy (review still expected)",
          notifyBody: failedPolicy.notifyBody,
          notifyItems: [{ kind: "delegation_conflict", blocking: true, error: failedPolicy.errorDetail }],
          elapsedMs: elapsed(),
        };
      }
      hookPol = fallback;
      forcedDelegationConflictRelaxed = true;
      delegationConflictNotice = {
        notifyTitle: "owlgate: Repo delegation override conflicts with global policy (enforcing global bounds)",
        notifyBody: failedPolicy.notifyBody,
        notifyItems: [{ kind: "delegation_conflict", blocking: false, error: failedPolicy.errorDetail }],
      };
    } else if (hookPol!.inheritedRepoWarning && isDelegationRelaxationOnlyError(hookPol!.inheritedRepoWarning.issues)) {
      forcedDelegationConflictRelaxed = true;
    }
    const effectivePolicy = hookPol!.policy;
    const baseGlobalNotice = buildGlobalNotice(hookPol!);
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
    const denyDiffTimeout = (): ReviewGateResult => {
      const timeoutBody = `owlgate: Timed out inspecting git diff for HEAD ${headSha.slice(0, 7)}. Run \`owlgate review\` to verify the change.`;
      return {
        decision: "deny",
        reason: "unreviewed_head",
        headSha,
        denyMessage: `owlgate: Timed out inspecting git diff for HEAD ${headSha.slice(0, 7)}; its review status is unknown. Run \`owlgate review\`, or skip with \`owlgate review --skip --reason "<reason>"\`.`,
        notifyTitle: "owlgate: Git diff inspection timed out",
        notifyBody: globalNotice ? `${timeoutBody}\n${globalNotice.notifyBody}` : timeoutBody,
        elapsedMs: elapsed(),
      };
    };

    const identity = { repoRoot, repo, branch, stateDir: resolveV1StateDir(input), ...(input.env ? { env: input.env } : {}) };
    const passHolds = (db: SqliteV1Store, c: { readonly caseId: string; readonly round: number }) => judgedUnderScope(identity, db.getRound(c.caseId, c.round), readProjectScope(repoRoot));
    const st0 = openStore();
    if (st0) {
      const latest = st0.findLatestCase({ role: "reviewer", kind: "review", repo, branch }) ??
        st0.findLatestCase({ role: "reviewer", kind: "review", worktreePath: normalizeWorktreePath(repoRoot) });
      if (latest?.lastReviewedSha === headSha) {
        let passed = latest.status === "pass" && passHolds(st0, latest);
        if (!passed && latest.status === "skipped") {
          const outcome = decodeRoundOutcome(st0.getRound(latest.caseId, latest.round)?.result);
          passed = outcome?.skipped === true && !outcome.policySkip;
        }
        if (planGate.kind === "required") {
          if (passed && hasPlanReceipt(identity, st0, planGate, latest)) return allow("head_reviewed");
        } else if (passed) return allow("head_reviewed");
      }
    }

    if (planGate.kind === "required") {
      return { decision: "deny", reason: "plan_required", headSha, elapsedMs: elapsed(),
        denyMessage: `Missing a plan-backed review for ${headSha.slice(0, 7)}. Run owlgate review to verify existing evidence. ${PLAN_RECOVERY}` };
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
      diffBaseTree = baseSha ?? (headSha.length === 64 ? EMPTY_TREE_SHA256 : EMPTY_TREE_SHA1);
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
      let changedFiles: ReturnType<typeof collectRangeChangedFiles>;
      try { changedFiles = collectRangeChangedFiles(repoRoot, diffBaseTree, headSha); }
      catch (err) { if (isGitTimeoutError(err)) return denyDiffTimeout(); throw err; }
      const glob = (lazyGlob = new PicomatchGlobMatcher());
      const { l2Rules, relaxed } = loadL2RulesForGate(repoRoot, headSha, useTarget);
      if (relaxed) gateRelaxed = true;
      const risk = assessRisk({ changedPaths: changedFiles.map((f) => f.path) }, l2Rules, glob);
      const basePolicyLoaded = baseSha ? loadPolicyForRef(repoRoot, baseSha, policyOpts) : null;
      const trustedGeneratedPaths = basePolicyLoaded?.ok ? resolveReviewConfig(basePolicyLoaded.policy).generated_paths : [];
      const decision = decide(effectivePolicy, {
        event: input.event, changedFiles, risk: gateRelaxed ? "L2" : risk.tier,
        ...(gateRelaxed ? {} : { riskAssessment: risk }),
        authorAgent: null, authorFamily: null, available: [], reviewState: null,
        extraGeneratedPaths: trustedGeneratedPaths,
      }, glob);
      if (decision.action === "skip") { ensurePolicyDiff(); if (!gateRelaxed) return allow("policy_skip"); }

      const st1 = openStore();
      if (st1) {
        ensurePolicyDiff();
        const carryBase = branchBaseDetails ?? resolveReviewBaseDetails(repoRoot, headSha, undefined, branch);
        if (carryBase.baseSha) {
          let carryRiskTier = gateRelaxed ? "L2" : risk.tier;
          let carryGeneratedPaths = trustedGeneratedPaths;
          if (carryBase.baseSha !== baseSha) {
            const carryBasePol = loadPolicyForRef(repoRoot, carryBase.baseSha, policyOpts);
            carryGeneratedPaths = carryBasePol.ok ? resolveReviewConfig(carryBasePol.policy).generated_paths : [];
          }
          if (carryRiskTier !== "L2" && carryBase.baseSha !== baseSha) {
            let bChanged: ReturnType<typeof collectRangeChangedFiles>;
            try { bChanged = collectRangeChangedFiles(repoRoot, carryBase.baseSha, headSha); }
            catch (err) { if (isGitTimeoutError(err)) return denyDiffTimeout(); throw err; }
            const bPd = resolvePolicyDiffForRange(repoRoot, carryBase.baseSha, headSha, undefined, policyOpts);
            if (assessRisk({ changedPaths: bChanged.map((f) => f.path), ...(bPd ? { policyDiff: bPd } : {}) }, l2Rules, glob).tier === "L2") carryRiskTier = "L2";
          }
          const carry = findCleanSyncPassedCase({
            repoRoot, store: st1, repo, branch, worktreePath: normalizeWorktreePath(repoRoot),
            baseSha: carryBase.baseSha, headSha, riskTier: carryRiskTier,
            usedRollingParentFallback: carryBase.usedRollingParentFallback, hasExplicitBase: false,
            policy: effectivePolicy, event: input.event, extraGeneratedPaths: carryGeneratedPaths, glob,
          });
          if (carry?.passedCase.lastReviewedSha && passHolds(st1, carry.passedCase)) {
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
  } catch {
    if (planRequired) return { decision: "deny", reason: "policy_config_error", denyMessage: PLAN_UNAVAILABLE, elapsedMs: elapsed() };
    return { decision: "allow", reason: "error_pass_through", elapsedMs: elapsed() };
  }
  finally { (store as SqliteV1Store | null)?.close(); }
}
