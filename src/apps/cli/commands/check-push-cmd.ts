import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { readProjectScope } from "./project-scope.js";
import { join } from "node:path";
import type { CliOutput } from "../../../contracts/index.js";
import { OWLGATE_REVIEW_CONTEXT, resolveRepoForgePort } from "../../../adapters/forge/status-port.js";
import { loadPolicy, POLICY_REL_PATH } from "../../../adapters/fs/policy.js";
import { resolveV1StateDir } from "../../../adapters/sqlite/store.js";
import { installPrePushHook, resolveDefaultBranch, inspectPrePushHook, resolveHeadSha, resolvePrimaryRepoRoot, runGit } from "../../../adapters/git/index.js";
import { getOrcaVersion, isOrcaVersionSupported, MIN_ORCA_VERSION } from "../../../adapters/orca-cli/index.js";
import { isOrcaSessionHandle, resolveOrcaCallerHandle } from "../../../kernel/orca-handle.js";
import { pickModel } from "../../../kernel/policy.js";
import { resolveQuotaConfig } from "../../../kernel/quota.js";
import { evaluateLocalReviewGate } from "../../shared/review-gate.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { ORCA_TERMINAL_REQUIRED_MSG } from "../text-format.js";
import { detectRedundantRepoKeys, discoverAvailableModelsFromCtx, tryResolveRepoRoot } from "./review-helpers.js";
import { SKIP_ESCAPE_COMMAND } from "./review-output.js";

// Git writes a missing ref as all zeros: 40 in SHA-1 repositories, 64 in SHA-256 ones.
const isZeroSha = (sha: string): boolean => /^0+$/.test(sha);
export interface PushRefUpdate { readonly localRef: string; readonly localSha: string; readonly remoteRef: string; readonly remoteSha: string; }

// init and doctor re-probe the forge and refresh the cached detection for later commands.
const resolveForge = (repoRoot: string, ctx: CliRuntimeContext) =>
  ctx.forge ? Promise.resolve({ forge: ctx.forge, remoteUrl: null, hasToken: true })
    : resolveRepoForgePort(repoRoot, undefined, { cacheDir: resolveV1StateDir(ctx), refreshCache: true });

export function handleCheckPush(
  args: ParsedArgs, ctx: CliRuntimeContext,
): { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string } {
  const rootRes = tryResolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  if (!rootRes.ok) return errorOutput("check-push", "NOT_A_GIT_REPO", rootRes.message, 2, "git status");
  const { repoRoot } = rootRes;
  const updates: PushRefUpdate[] = !ctx.stdinText ? [] : ctx.stdinText.split(/\r?\n/).map((l) => l.trim().split(/\s+/))
    .filter((p) => p.length >= 4).map((p) => ({ localRef: p[0]!, localSha: p[1]!, remoteRef: p[2]!, remoteSha: p[3]! }));
  const nonDel = updates.filter((u) => !isZeroSha(u.localSha));
  if (updates.length > 0 && nonDel.length === 0) return okOutput("check-push", { allowed: true, reason: "branch_deletion_only" });

  const commits = new Map<string, string>();
  const peel = (sha: string): string | null => {
    const cached = commits.get(sha);
    if (cached) return cached;
    try {
      const commit = runGit(repoRoot, ["rev-parse", "--verify", `${sha}^{commit}`]);
      if (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(sha)) commits.set(sha, commit);
      return commit;
    } catch { return null; }
  };
  const targetRemote = args.positionals[1]?.trim() || undefined;
  const targets: Array<{ targetHeadSha?: string; targetBaseSha?: string; targetBranch?: string; targetRemote?: string; isNewRemoteRef?: boolean }> = [];
  if (nonDel.length > 0) {
    for (const u of nonDel) {
      const peeledHead = peel(u.localSha);
      if (!peeledHead && u.localRef.startsWith("refs/tags/")) continue;
      const targetBranch = u.localRef.startsWith("refs/heads/") ? u.localRef.slice("refs/heads/".length) : undefined;
      const isNewRemoteRef = isZeroSha(u.remoteSha);
      const targetBaseSha = u.remoteSha && !isNewRemoteRef ? (peel(u.remoteSha) ?? u.remoteSha) : undefined;
      targets.push({
        targetHeadSha: peeledHead ?? u.localSha, ...(targetBaseSha ? { targetBaseSha } : {}),
        ...(targetBranch ? { targetBranch } : {}), ...(targetRemote ? { targetRemote } : {}), ...(isNewRemoteRef ? { isNewRemoteRef: true } : {}),
      });
    }
    if (targets.length === 0) return okOutput("check-push", { allowed: true, reason: "non_commit_tags_only" });
  } else targets.push({});

  const warnings: string[] = [];
  let lastGate: ReturnType<typeof evaluateLocalReviewGate> | null = null;
  for (const t of targets) {
    const gate = evaluateLocalReviewGate({ repoRoot, event: "push", ...(ctx.v1DbPath ? { v1DbPath: ctx.v1DbPath } : {}), ...(ctx.env ? { env: ctx.env } : {}), ...t });
    if (gate.notifyBody && !warnings.includes(gate.notifyBody)) warnings.push(gate.notifyBody);
    if (gate.decision !== "allow") {
      if (gate.reason === "plan_required" || gate.reason === "plan_owner") {
        return errorOutput("check-push", gate.reason === "plan_owner" ? "SCOPE_OWNER_REQUIRED" : "PLAN_REVIEW_REQUIRED",
          gate.denyMessage!, 1, gate.reason === "plan_owner" ? "owlgate why HEAD" : "owlgate review", { headSha: gate.headSha });
      }
      const isPolicyErr = gate.reason === "policy_config_error";
      let current: string | null = null;
      if (!isPolicyErr) {
        try { current = resolveHeadSha(repoRoot); } catch { /* The checkout may not have a HEAD yet. */ }
      }
      const sameHead = current === gate.headSha ? current : null;
      const next = isPolicyErr ? "owlgate policy test" : sameHead ? "owlgate review" : "git rev-parse HEAD";
      const msg = isPolicyErr ? gate.denyMessage ?? "Invalid review policy." : sameHead
        ? `owlgate: HEAD ${sameHead.slice(0, 7)} has not passed Reviewer. Run \`owlgate review\`. Manual override only with explicit authorization: \`${SKIP_ESCAPE_COMMAND}\`.`
        : `owlgate: Verify the checkout with \`git rev-parse HEAD\`. Open the worktree for ${gate.headSha ?? "the pushed commit"} before running \`owlgate review\`.`;
      const lines = warnings.includes(msg) ? warnings : [...warnings, msg];
      return {
        ...errorOutput(
          "check-push",
          isPolicyErr ? "POLICY_CONFIG_ERROR" : "UNREVIEWED_HEAD",
          msg,
          1,
          next,
          { ...(gate.headSha ? { headSha: gate.headSha } : {}), ...(warnings.length ? { warnings } : {}), elapsedMs: gate.elapsedMs },
        ),
        plainText: `${lines.join("\n")}\n`,
      };
    }
    lastGate = gate;
  }
  const gate = lastGate!;
  const ok = okOutput("check-push", {
    allowed: true, reason: gate.reason, ...(gate.headSha ? { headSha: gate.headSha } : {}),
    ...(gate.carriedForwardFrom ? { carriedForwardFrom: gate.carriedForwardFrom } : {}),
    ...(gate.carriedForwardFromSha ? { carriedForwardFromSha: gate.carriedForwardFromSha } : {}), elapsedMs: gate.elapsedMs,
  }, warnings);
  return { ...ok, ...(warnings.length ? { plainText: `${warnings.join("\n")}\n` } : {}) };
}

export async function handleV1Init(args: ParsedArgs, ctx: CliRuntimeContext): Promise<{ readonly exitCode: number; readonly output: CliOutput }> {
  const rootRes = tryResolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  if (!rootRes.ok) return errorOutput("init", "NOT_A_GIT_REPO", rootRes.message, 2, "git status");
  const { repoRoot } = rootRes;
  const defaultBranch = resolveDefaultBranch(repoRoot), ownPath = join(repoRoot, POLICY_REL_PATH);
  const primaryRoot = resolvePrimaryRepoRoot(repoRoot), primaryPath = primaryRoot ? join(primaryRoot, POLICY_REL_PATH) : null;
  let policyPath = ownPath, policyCreated = false;
  const warnings: string[] = [];

  if (!existsSync(ownPath)) {
    if (primaryPath && existsSync(primaryPath)) {
      policyPath = primaryPath;
      warnings.push(`Detected primary repo policy ${primaryPath}; current worktree inherits it automatically. To override on this branch, create ${ownPath}.`);
    } else {
      mkdirSync(join(repoRoot, ".owlgate"), { recursive: true });
      writeFileSync(ownPath, "# OwlGate repository policy overlay.\n# Unset fields inherit from global (~/.config/owlgate/policy.yaml) and built-in defaults.\n# Run `owlgate config show` to inspect merged values and field sources.\nversion: 1\n", "utf8");
      policyCreated = true;
    }
  }

  const hook = installPrePushHook(repoRoot), forgeRes = await resolveForge(repoRoot, ctx);
  const reqStatus = await forgeRes.forge.requireStatus(defaultBranch, OWLGATE_REVIEW_CONTEXT);
  if (!reqStatus.configured && reqStatus.manualSteps.length > 0) warnings.push(...reqStatus.manualSteps);
  const scope = readProjectScope(repoRoot);
  if (scope.status === "missing" || scope.status === "invalid") {
    warnings.push(`No valid Project Scope on the default branch (${scope.sha.slice(0, 7)}). Ask your agent to draft it with you (owlgate skill: Onboard a project) and commit it with an OwlGate-Scope-Approved trailer quoting you.`);
  } else if (scope.status === "unavailable") {
    warnings.push("Cannot read the origin default branch, so the Project Scope is unchecked. Push or fetch the default branch first; for a new repository, draft the scope in the root AGENTS.md with your agent.");
  }
  return okOutput("init", {
    repoRoot, defaultBranch, policyPath, policyCreated, prePushHook: hook, forgeKind: forgeRes.forge.kind,
    requiredStatusContext: OWLGATE_REVIEW_CONTEXT, requiredStatusConfigured: reqStatus.configured, manualSteps: reqStatus.manualSteps,
    scope: scope.status === "present" ? { status: scope.status, path: scope.path, sha: scope.sha } : scope.status === "unavailable" ? { status: scope.status } : { status: scope.status, sha: scope.sha },
  }, warnings);
}

export async function handleV1Doctor(args: ParsedArgs, ctx: CliRuntimeContext): Promise<{ readonly exitCode: number; readonly output: CliOutput }> {
  const rootRes = tryResolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  if (!rootRes.ok) return errorOutput("doctor", "NOT_A_GIT_REPO", rootRes.message, 2, "git status");
  const { repoRoot } = rootRes;
  const warnings: string[] = [], checks: Record<string, unknown> = {};

  const orcaVersion = ctx.orca?.version ? await ctx.orca.version() : getOrcaVersion();
  const orcaOk = Boolean(orcaVersion && isOrcaVersionSupported(orcaVersion));
  checks["orca"] = { version: orcaVersion, minimum: MIN_ORCA_VERSION, ok: orcaOk };
  if (!orcaOk) warnings.push(`Orca CLI >= ${MIN_ORCA_VERSION} is required (detected: ${orcaVersion ?? "none"}).`);

  const callerHandle = resolveOrcaCallerHandle(ctx.env ?? process.env);
  const inOrcaTerminal = Boolean(callerHandle);
  checks["orcaTerminal"] = { active: inOrcaTerminal, ...(callerHandle ? { kind: isOrcaSessionHandle(callerHandle) ? "chat" : "terminal" } : {}) };
  if (!inOrcaTerminal) warnings.push(`Neither ORCA_TERMINAL_HANDLE nor ORCA_AGENT_SESSION_ID is set: ${ORCA_TERMINAL_REQUIRED_MSG}`);

  const loaded = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
  checks["policy"] = loaded.ok
    ? { ok: true, source: loaded.source, path: loaded.path, layers: loaded.layers }
    : { ok: false, path: loaded.path, error: loaded.error };
  if (!loaded.ok) warnings.push(loaded.error);
  else {
    warnings.push(...loaded.warnings);
    const redundant = detectRedundantRepoKeys(repoRoot, loaded.layers, ctx.env);
    if (redundant.length) warnings.push(`Repo policy duplicates lower-layer keys (${redundant.join(", ")}); run \`owlgate config unset --scope repo ${redundant.join(" ")}\` to inherit.`);
  }

  const discovery = await discoverAvailableModelsFromCtx(ctx);
  const { available, unavailableAgents, cachedFallbackAgents } = discovery;
  if (loaded.ok) {
    const quotaCfg = resolveQuotaConfig(loaded.policy);
    const oraclePick = pickModel(loaded.policy.roles.oracle, available, null, "xhigh", undefined, quotaCfg, unavailableAgents);
    const reviewerPick = pickModel(loaded.policy.roles.reviewer, available, null, "high", undefined, quotaCfg, unavailableAgents);
    checks["models"] = {
      availableCount: available.length,
      oracleAvailable: Boolean(oraclePick),
      reviewerAvailable: Boolean(reviewerPick),
      ...(oraclePick?.catalogNote ? { oracleCatalogNote: oraclePick.catalogNote } : {}),
      ...(reviewerPick?.catalogNote ? { reviewerCatalogNote: reviewerPick.catalogNote } : {}),
      ...(oraclePick?.quotaNote ? { oracleQuotaNote: oraclePick.quotaNote } : {}),
      ...(reviewerPick?.quotaNote ? { reviewerQuotaNote: reviewerPick.quotaNote } : {}),
      ...(Object.keys(cachedFallbackAgents).length ? { cachedFallbackAgents } : {}),
      ...(Object.keys(unavailableAgents).length ? { unavailableAgents } : {}),
    };
    if (!oraclePick) warnings.push("No available model matches `roles.oracle` candidates.");
    if (!reviewerPick) warnings.push("No available model matches `roles.reviewer` candidates.");
    for (const [ag, reason] of Object.entries(cachedFallbackAgents)) {
      warnings.push(`Model discovery for ${ag} failed (${reason}); using cached model catalog.`);
    }
    for (const [ag, reason] of Object.entries(unavailableAgents)) {
      warnings.push(`Model discovery for ${ag} failed (${reason}); no cached model catalog available.`);
    }
    const primaryEffort = loaded.policy.roles.reviewer.find((c) => c.enabled !== false)?.effort ?? "high";
    const overrides = loaded.policy.rules.map((r, i) => (r.then.action === "review" && r.then.effort && r.then.effort !== primaryEffort ? `#${i}(${r.then.effort})` : null)).filter(Boolean);
    if (overrides.length) warnings.push(`Policy rules ${overrides.join(", ")} in ${loaded.path} override Reviewer candidate effort (${primaryEffort}); remove rule-level \`effort\` to follow the model effort setting.`);
  }

  const forgeRes = await resolveForge(repoRoot, ctx);
  checks["forge"] = { kind: forgeRes.forge.kind, hasToken: forgeRes.hasToken, softOnly: forgeRes.forge.kind === "generic-git" };
  if (forgeRes.forge.kind === "generic-git") warnings.push("Plain git remote (generic-git) does not support required platform status checks; local pre-push soft gating only.");
  else if (!forgeRes.hasToken) warnings.push(`No forge token found for ${forgeRes.forge.kind}; commit status writes will be skipped.`);

  const context = OWLGATE_REVIEW_CONTEXT;
  const inspection = await forgeRes.forge.inspectRequiredStatus?.(context);
  checks["reviewProtection"] = { context, ...(inspection ?? { branch: null, state: "unsupported", source: "unknown", appIds: [], complete: false }) };
  if (inspection) {
    const branch = inspection.branch ?? "the default branch";
    if (inspection.state === "not_required") warnings.push(`GitHub does not require ${context} on ${branch}. Check release coverage before adding it to the branch rules.`);
    else if (!inspection.complete) warnings.push(`Could not fully verify ${context} on ${branch}. Check GitHub rulesets, branch protection and read access.`);
    if (inspection.source === "pinned") warnings.push(`Verify that the ${context} publisher matches the required GitHub App ID(s) on ${branch}: ${inspection.appIds.join(", ")}.`);
    else if (inspection.state === "required" && inspection.complete && inspection.source === "unknown") warnings.push(`Check the allowed publisher for ${context} on ${branch} in GitHub settings.`);
  }

  const hook = inspectPrePushHook(repoRoot);
  checks["prePushHook"] = hook;
  if (!hook.installed) warnings.push("pre-push hook is not configured for `owlgate check-push`; run `owlgate init`.");

  return okOutput("doctor", { repoRoot, checks, ok: warnings.length === 0 }, warnings);
}
