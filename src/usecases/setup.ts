import { existsSync } from "node:fs";
import { join } from "node:path";
import { OWLGATE_REVIEW_CONTEXT, resolveRepoForgePort } from "../adapters/forge/status-port.js";
import { findRedundantRepoOverrides } from "../adapters/fs/policy-writer.js";
import { loadPolicy, parsePolicyOverlayFile, POLICY_REL_PATH, type PolicyLoadResult } from "../adapters/fs/policy.js";
import { inspectPrePushHook, installPrePushHook, resolveDefaultBranch, resolvePrimaryRepoRoot } from "../adapters/git/index.js";
import { getOrcaVersion, isOrcaVersionSupported, MIN_ORCA_VERSION } from "../adapters/orca-cli/index.js";
import { resolveV1StateDir } from "../adapters/sqlite/paths.js";
import type { OwlGatePolicy } from "../contracts/index.js";
import { isOrcaSessionHandle, resolveOrcaCallerHandle } from "../kernel/orca-handle.js";
import { pickModel, selectOracleModel, type ModelPick } from "../kernel/policy.js";
import { resolveQuotaConfig } from "../kernel/quota.js";
import type { ForgePort } from "../ports/forge.js";
import { ORCA_TERMINAL_REQUIRED_MSG } from "./desk.js";
import { describeScope, readProjectScope, scopeProblem } from "./evidence/project-scope.js";
import { discoverAvailableModelsFromCtx } from "./models.js";
import type { RuntimeContext } from "./runtime.js";

/** Connects OwlGate with a repository, and checks everything that it needs there. */
interface Finding { readonly data: Record<string, unknown>; readonly warnings: readonly string[] }
type LoadedPolicy = Extract<PolicyLoadResult, { ok: true }>;
const SETUP_GUIDE = "https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#set-up-a-project";
const envOf = ({ env }: RuntimeContext): { readonly env?: NodeJS.ProcessEnv } => (env ? { env } : {});

/** Asks the forge again and refreshes the stored answer for later commands. */
const probeForge = async (repoRoot: string, ctx: RuntimeContext): Promise<{ readonly forge: ForgePort; readonly hasToken: boolean }> =>
  ctx.forge ? { forge: ctx.forge, hasToken: true } : resolveRepoForgePort(repoRoot, undefined, { cacheDir: resolveV1StateDir(ctx), refreshCache: true });

/** Keys that a repository's policy repeats with the value it would inherit anyway. */
export function detectRedundantRepoKeys(
  repoRoot: string, layers: { readonly global?: string | null | undefined; readonly repo?: string | null | undefined }, env?: NodeJS.ProcessEnv,
): string[] {
  if (!layers.repo) return [];
  const own = parsePolicyOverlayFile(layers.repo, "repo"), below = loadPolicy(repoRoot, { ...(env ? { env } : {}), globalPolicyPath: layers.global ?? null, repoPolicyOverride: null });
  return own.ok && below.ok ? findRedundantRepoOverrides(own.overlay, below.policy) : [];
}

export async function setUpRepo(repoRoot: string, ctx: RuntimeContext): Promise<Finding> {
  const defaultBranch = resolveDefaultBranch(repoRoot), ownPath = join(repoRoot, POLICY_REL_PATH), primaryRoot = resolvePrimaryRepoRoot(repoRoot), primaryPath = primaryRoot && join(primaryRoot, POLICY_REL_PATH);
  const inheritedPath = primaryPath && !existsSync(ownPath) && existsSync(primaryPath) ? primaryPath : null;
  const prePushHook = installPrePushHook(repoRoot), { forge } = await probeForge(repoRoot, ctx), scope = describeScope(readProjectScope(repoRoot)), warnings: string[] = [];
  if (inheritedPath) warnings.push(`Detected primary repo policy ${inheritedPath}; current worktree inherits it automatically. To override on this branch, create ${ownPath}.`);
  if (scope.status === "missing" || scope.status === "invalid") {
    warnings.push(`No valid Project Scope on the default branch (${scope.sha?.slice(0, 7)}): ${scope.reason}. Ask your agent to draft it with you (${SETUP_GUIDE}) and commit it with an OwlGate-Scope-Approved trailer quoting you.`);
  } else if (scope.status === "unavailable") {
    warnings.push(`The Project Scope is unchecked: ${scope.reason}. For a new repository, draft the scope in the root AGENTS.md with your agent and push the default branch.`);
  }
  return { data: { repoRoot, defaultBranch, policyPath: inheritedPath ?? ownPath, policyCreated: false, prePushHook, forgeKind: forge.kind, scope }, warnings };
}

export async function diagnoseRepo(repoRoot: string, ctx: RuntimeContext): Promise<Finding> {
  const orca = await checkOrca(ctx), policy = loadPolicy(repoRoot, envOf(ctx)), models = await checkModels(ctx, policy), forge = await checkForge(repoRoot, ctx), hook = inspectPrePushHook(repoRoot), scope = readProjectScope(repoRoot), problem = scopeProblem(scope);
  const parts = [orca, checkPolicy(repoRoot, ctx, policy), models, forge], warnings = parts.flatMap((p) => p.warnings);
  if (!hook.installed) warnings.push("pre-push hook is not configured for `owlgate check-push`; run `owlgate init`.");
  if (problem) warnings.push(problem);
  return { data: { repoRoot, scope: describeScope(scope), checks: { ...Object.assign({}, ...parts.map((p) => p.data)), prePushHook: hook }, ok: warnings.length === 0 }, warnings };
}

async function checkOrca(ctx: RuntimeContext): Promise<Finding> {
  const version = ctx.orca?.version ? await ctx.orca.version() : getOrcaVersion(), isRecent = Boolean(version && isOrcaVersionSupported(version)), caller = resolveOrcaCallerHandle(ctx.env ?? process.env);
  return {
    data: { orca: { version, minimum: MIN_ORCA_VERSION, ok: isRecent }, orcaTerminal: { active: Boolean(caller), ...(caller ? { kind: isOrcaSessionHandle(caller) ? "chat" : "terminal" } : {}) } },
    warnings: [
      ...(isRecent ? [] : [`Orca CLI >= ${MIN_ORCA_VERSION} is required (detected: ${version ?? "none"}).`]),
      ...(caller ? [] : [`Neither ORCA_TERMINAL_HANDLE nor ORCA_AGENT_SESSION_ID is set: ${ORCA_TERMINAL_REQUIRED_MSG}`]),
    ],
  };
}

function checkPolicy(repoRoot: string, ctx: RuntimeContext, loaded: PolicyLoadResult): Finding {
  const { path } = loaded;
  if (!loaded.ok) return { data: { policy: { ok: false, path, error: loaded.error } }, warnings: [loaded.error] };
  const { source, layers } = loaded, repeated = detectRedundantRepoKeys(repoRoot, layers, ctx.env);
  const advice = repeated.length > 0 ? [`Repo policy duplicates lower-layer keys (${repeated.join(", ")}); run \`owlgate config unset --scope repo ${repeated.join(" ")}\` to inherit.`] : [];
  return { data: { policy: { ok: true, source, path, layers } }, warnings: [...loaded.warnings, ...advice] };
}

async function checkModels(ctx: RuntimeContext, loaded: PolicyLoadResult): Promise<Finding> {
  const { available, unavailableAgents, cachedFallbackAgents } = await discoverAvailableModelsFromCtx(ctx);
  if (!loaded.ok) return { data: {}, warnings: [] };
  const { policy } = loaded, selection = selectOracleModel(policy, available, { unavailableAgents });
  const oracle = selection.ok ? selection.pick : null, reviewer = pickModel(policy.roles.reviewer, available, null, "high", undefined, resolveQuotaConfig(policy), unavailableAgents);
  const describe = (role: string, p: ModelPick | null) => ({ ...(p?.catalogNote ? { [`${role}CatalogNote`]: p.catalogNote } : {}), ...(p?.quotaNote ? { [`${role}QuotaNote`]: p.quotaNote } : {}) });
  const failed = (agents: Readonly<Record<string, string>>, outcome: string) => Object.entries(agents).map(([agent, reason]) => `Model discovery for ${agent} failed (${reason}); ${outcome}.`);
  return {
    data: { models: {
      availableCount: available.length, oracleAvailable: Boolean(oracle), reviewerAvailable: Boolean(reviewer), ...describe("oracle", oracle), ...describe("reviewer", reviewer),
      ...(Object.keys(cachedFallbackAgents).length > 0 ? { cachedFallbackAgents } : {}), ...(Object.keys(unavailableAgents).length > 0 ? { unavailableAgents } : {}),
    } },
    warnings: [
      ...(selection.ok ? [] : ["No available model matches `roles.oracle` candidates.", selection.notes].filter(Boolean)), ...(reviewer ? [] : ["No available model matches `roles.reviewer` candidates."]),
      ...failed(cachedFallbackAgents, "using cached model catalog"), ...failed(unavailableAgents, "no cached model catalog available"), ...findEffortOverrides(loaded),
    ],
  };
}

function findEffortOverrides({ policy, path }: LoadedPolicy): readonly string[] {
  const own = policy.roles.reviewer.find((c) => c.enabled !== false)?.effort ?? "high", rules: OwlGatePolicy["rules"] = policy.rules;
  const other = rules.flatMap(({ then }, i) => (then.action === "review" && then.effort && then.effort !== own ? [`#${i}(${then.effort})`] : []));
  return other.length > 0 ? [`Policy rules ${other.join(", ")} in ${path} override Reviewer candidate effort (${own}); remove rule-level \`effort\` to follow the model effort setting.`] : [];
}

async function checkForge(repoRoot: string, ctx: RuntimeContext): Promise<Finding> {
  const { forge, hasToken } = await probeForge(repoRoot, ctx), { kind } = forge, softOnly = kind === "generic-git", context = OWLGATE_REVIEW_CONTEXT, warnings: string[] = [];
  if (softOnly) warnings.push("Plain git remote (generic-git) does not support commit statuses; the local pre-push reminder still works.");
  else if (!hasToken) warnings.push(`No forge token found for ${kind}; commit status writes will be skipped.`);
  const protection = await forge.inspectRequiredStatus?.(context), branch = protection?.branch ?? "the default branch";
  if (protection && !protection.complete) warnings.push(`Could not fully verify ${context} on ${branch}. Check GitHub rulesets, branch protection and read access.`);
  if (protection?.source === "pinned") warnings.push(`Verify that the ${context} publisher matches the required GitHub App ID(s) on ${branch}: ${protection.appIds.join(", ")}.`);
  else if (protection?.state === "required" && protection.complete && protection.source === "unknown") warnings.push(`Check the allowed publisher for ${context} on ${branch} in GitHub settings.`);
  return { data: { forge: { kind, hasToken, softOnly }, reviewProtection: { context, ...(protection ?? { branch: null, state: "unsupported", source: "unknown", appIds: [], complete: false }) } }, warnings };
}
