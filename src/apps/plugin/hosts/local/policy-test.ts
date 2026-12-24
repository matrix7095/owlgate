import { PicomatchGlobMatcher } from "../../../../adapters/fs/l2-rules.js";
import { loadBundledL2Rules, loadPolicy } from "../../../../adapters/fs/policy.js";
import { readWorktreeChange, resolveRepoRootAsync, type WorktreeChange } from "../../../../adapters/git/changes-async.js";
import { OrcaCliPort } from "../../../../adapters/orca-cli/index.js";
import type { OwlGatePolicy } from "../../../../contracts/index.js";
import { decide, inferAuthorFamily } from "../../../../kernel/policy.js";
import { resolveModelQuotaFromSnapshots } from "../../../../kernel/quota.js";
import { assessRisk, collectUniqueMatchedPaths } from "../../../../kernel/risk.js";
import type { OrcaAgentQuotaSnapshot, OrcaWorktreeAgent } from "../../../../ports/orca.js";
import { resolvePolicyDiffForRange } from "../../../../usecases/evidence/policy-at-ref.js";
import type { PolicyTestView } from "../../views/policy.js";
import { listModelsViaOrca, listWorktreeAgentsAsync } from "../models.js";
import type { ModelOptionView } from "../types.js";

/** What the policy would do with the change that is in a repository now. */
export interface PolicyTestSources {
  /** A given list also means that no quota is asked for. */
  readonly availableModels?: readonly ModelOptionView[]; readonly listModels?: () => Promise<readonly ModelOptionView[]>;
  readonly listWorktreeAgents?: () => Promise<readonly OrcaWorktreeAgent[]>; readonly listRateLimits?: () => Promise<readonly OrcaAgentQuotaSnapshot[]>;
}

export async function testLocalPolicy(repoPath: string, sources: PolicyTestSources = {}): Promise<PolicyTestView> {
  try {
    const repoRoot = await resolveRepoRootAsync(repoPath), loaded = loadPolicy(repoRoot);
    if (!loaded.ok) return { ok: false, error: loaded.error };
    const rules = loadBundledL2Rules(repoRoot), glob = new PicomatchGlobMatcher(), [change, available, author] = await Promise.all([readWorktreeChange(repoRoot), listAvailable(repoRoot, sources), findAuthor(sources)]);
    const policyDiff = readPolicyDiff(repoRoot, loaded.policy, change), risk = assessRisk({ changedPaths: change.files.map(({ path }) => path), ...(policyDiff ? { policyDiff } : {}) }, rules, glob);
    const decision = decide(loaded.policy, { event: "manual", changedFiles: change.files, risk: risk.tier, riskAssessment: risk, ...author, available, reviewState: null }, glob), { action, reason } = decision;
    const pick = action === "review" ? decision.pick : null, { matches } = risk;
    return {
      ok: true, action, reason, ruleIndex: "ruleIndex" in decision ? decision.ruleIndex ?? null : null, ...(pick ? { agent: pick.agent, model: pick.model, effort: pick.effort, family: pick.family, crossFamily: pick.crossFamily } : {}),
      risk: risk.tier, reviewBlocking: risk.reviewBlocking, riskRuleIds: risk.matchedRuleIds, riskReasons: risk.reasons, riskMatches: matches, riskWarnings: risk.warningMatches, matchedFiles: collectUniqueMatchedPaths(matches),
    };
  } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
}

async function listAvailable(repoRoot: string, { availableModels, listModels, listRateLimits }: PolicyTestSources) {
  const askModels = listModels ?? (async () => (await listModelsViaOrca(null)).models), askQuotas = listRateLimits ?? (async () => (availableModels ? [] : new OrcaCliPort({ defaultCwd: repoRoot }).listRateLimits()));
  const [models, quotas] = await Promise.all([availableModels ?? askModels().catch(() => []), askQuotas().catch(() => [])]), nowMs = Date.now();
  return models.map(({ agent, model, family }) => {
    const quota = resolveModelQuotaFromSnapshots(agent, model, family, quotas, nowMs);
    return { agent, model, family, ...(quota ? { quota } : {}) };
  });
}
async function findAuthor({ listWorktreeAgents = listWorktreeAgentsAsync }: PolicyTestSources) {
  const agents = await listWorktreeAgents().catch(() => []), { agent = null, model = null } = agents.find(({ state }) => state === "working") ?? agents[0] ?? {};
  return { authorAgent: agent, authorFamily: inferAuthorFamily(agent, model) };
}
const readPolicyDiff = (repoRoot: string, policy: OwlGatePolicy, { baseRef, target }: WorktreeChange) =>
  (target ? resolvePolicyDiffForRange(repoRoot, baseRef, target === "HEAD" ? "HEAD" : null, target === "WORKING" ? policy : undefined) : undefined);
