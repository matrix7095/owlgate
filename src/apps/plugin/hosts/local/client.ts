import { createStarterRubricFile } from "../../../../adapters/fs/rubrics.js";
import { loadGlobalPolicy, loadPolicy } from "../../../../adapters/fs/policy.js";
import { resolveRepoRoot } from "../../../../adapters/git/index.js";
import { OrcaCliPort } from "../../../../adapters/orca-cli/index.js";
import { globalProbeOptions, runDelegationScriptProbe } from "../../../../adapters/probe/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../../adapters/sqlite/store.js";
import { compact } from "../../../../kernel/compact.js";
import { DEFAULT_DELEGATION_TIMEZONE, resolveDelegationConfig } from "../../../../kernel/delegation.js";
import type { GuidanceStatusPayload } from "../../../../kernel/guidance-types.js";
import type { OrcaAgentQuotaSnapshot } from "../../../../ports/orca.js";
import { changeBadgeConfig } from "../../../../usecases/badge.js";
import { grantBoundedDelegationLease, returnOnlineDelegation } from "../../../../usecases/delegation/lease.js";
import { reviewDecision } from "../../../../usecases/delegation/review-decision.js";
import { buildGuidanceStatus, changeGuidance, switchGuidance } from "../../../../usecases/guidance.js";
import { delegationScope } from "../../../../usecases/delegation/scope.js";
import { loadQuotas } from "../../../../usecases/quotas.js";
import { repoSlugOf } from "../../../../usecases/repo.js";
import { formatDecisionReviewOutcome, hasDecisionOutcome } from "../../decision-outcome.js";
import { checkGateInitiationWithDb } from "../../../../usecases/start-guard.js";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { PLUGIN_VERSION } from "../../plugin-version.js";
import { loadLocalScopedPolicy, promoteLocalPolicyKeys, saveLocalScopedPolicyPatch, unsetLocalPolicyKeys } from "../../policy/scoped.js";
import { flipGuidanceStatusEnabled } from "../../views/guidance.js";
import type { CliInstalled, DecisionAction, DecisionOutcome, Done, GuidanceAction, GuidanceChanged, HostClient, LeaseTerms, Quotas, RubricCreated, ScriptTest } from "../client.js";
import { type PolicyTestSources, testLocalPolicy } from "./policy-test.js";

export interface LocalAgent { readonly id: string; readonly name: string }
/** `isExact` rejects a list that was only derived from the models. `force` asks again, whatever is known. */
export interface AgentQuestion { readonly isExact?: boolean; readonly force?: boolean | undefined }
export interface LocalClientOptions {
  readonly locale: SupportedLocale; readonly now: () => number; readonly v1DbPath?: string | undefined;
  /** The agents that are installed here. */
  readonly listAgents: (options?: AgentQuestion) => Promise<readonly LocalAgent[]>; readonly listRateLimits?: (() => Promise<readonly OrcaAgentQuotaSnapshot[]>) | undefined;
  readonly installCli: () => { readonly installedPath: string | null; readonly preserved?: boolean; readonly error?: string };
  /** What the panel shows now. Switching the reminders changes one field of it, so nothing has to be read again. */
  readonly shownGuidance: () => GuidanceStatusPayload | undefined; readonly policyTest: (repoRoot: string) => PolicyTestSources;
}

/** This machine. Every question calls the use case in this process. */
export class LocalClient implements HostClient {
  readonly isRemote = false;
  private readonly lo: { readonly locale: SupportedLocale };
  constructor(private readonly options: LocalClientOptions) { this.lo = { locale: options.locale }; }

  async ping(): Promise<null> { return null; }
  async installCli(): Promise<CliInstalled> {
    const { installedPath: path, preserved, error } = this.options.installCli();
    if (!path) return { ok: false, error: error ?? m.worker_cli_install_failed({}, this.lo) };
    return { ok: true, isPreserved: preserved === true, message: preserved ? m.worker_cli_preserved({ path }, this.lo) : m.worker_cli_ready({ path }, this.lo) };
  }
  async showPolicy(...[scope, repoRoot]: Parameters<HostClient["showPolicy"]>): ReturnType<HostClient["showPolicy"]> { return { ok: true, policy: loadLocalScopedPolicy(scope, repoRoot, this.lo) }; }
  async savePolicy(change: Parameters<HostClient["savePolicy"]>[0]): ReturnType<HostClient["savePolicy"]> { return saveLocalScopedPolicyPatch({ ...change, ...this.lo }); }
  async unsetPolicy(change: Parameters<HostClient["unsetPolicy"]>[0]): ReturnType<HostClient["unsetPolicy"]> { return unsetLocalPolicyKeys({ ...change, ...this.lo }); }
  async promotePolicy(change: Parameters<HostClient["promotePolicy"]>[0]): ReturnType<HostClient["promotePolicy"]> { return promoteLocalPolicyKeys({ ...change, ...this.lo }); }
  testPolicy(repoRoot: string): ReturnType<HostClient["testPolicy"]> { return testLocalPolicy(repoRoot, this.options.policyTest(repoRoot)); }

  async setPaused(paused: boolean): Promise<Done> {
    await this.withStore((store) => store.setSetting("paused", paused ? "1" : "0"));
    return { ok: true };
  }
  async setBadge(patch: Parameters<HostClient["setBadge"]>[0]): Promise<Done> {
    await this.withStore((store) => changeBadgeConfig(store, () => new OrcaCliPort(), patch));
    return { ok: true };
  }

  async grantLease({ scopeType, repoRoot, ...terms }: LeaseTerms): ReturnType<HostClient["grantLease"]> {
    const isRepo = scopeType === "repo", loaded = policyOf(isRepo, repoRoot);
    if (!loaded.ok) return { ok: false, error: loaded.error };
    return this.withStore((store) => grantBoundedDelegationLease({ store, policy: loaded.policy, scopeType, repo: isRepo ? delegationScope(repoRoot, slugOf(repoRoot)).repo : null, nowMs: this.options.now(), ...terms }));
  }
  async revokeLease({ repoRoot, repoOnly }: Parameters<HostClient["revokeLease"]>[0]): Promise<Done> {
    const loaded = policyOf(repoOnly, repoRoot), scope = delegationScope(repoRoot, slugOf(repoRoot));
    const res = await this.withStore((store) => returnOnlineDelegation({ store, policy: loaded.ok ? loaded.policy : null, ...scope, repoOnly, nowMs: this.options.now() }));
    return res.ok ? { ok: true } : res;
  }
  async testScript(request: ScriptTest): ReturnType<HostClient["testScript"]> {
    const loaded = loadGlobalPolicy(), config = loaded.ok ? resolveDelegationConfig(loaded.policy) : null, script = request.script?.trim() || config?.script, asked = request.quietWindow;
    if (!script) return { ok: false, error: m.worker_script_missing({}, this.lo) };
    const timezone = request.timezone?.trim() || config?.quiet_window?.timezone || DEFAULT_DELEGATION_TIMEZONE;
    const quietWindow = asked ? { start: asked.start ?? "", end: asked.end ?? "", timezone: asked.timezone?.trim() || timezone } : asked === null ? null : config?.quiet_window ?? null;
    return { script, ...await runDelegationScriptProbe({ script, timezone, quietWindow, ...globalProbeOptions() }) };
  }
  async reviewDecision(caseId: string, action: DecisionAction): Promise<DecisionOutcome> {
    const res = reviewDecision({ caseId, accept: action === "accept", rollback: action === "rollback", ...compact({ v1DbPath: this.options.v1DbPath }) }), data = res.ok ? { ...res.data } : null, isDone = res.ok && res.exitCode === 0;
    const outcome = hasDecisionOutcome(isDone, action, data) ? formatDecisionReviewOutcome(caseId, action, data, this.lo) : null;
    if (outcome) return outcome;
    return isDone ? { ok: true, message: m.worker_decision_updated({}, this.lo) } : { ok: false, error: (res.ok ? res.data.reason : res.message) || m.delegation_review_failed({}, this.lo) };
  }

  async readQuotas({ force }: { readonly force?: boolean } = {}): Promise<Quotas> {
    const { listRateLimits, listAgents, now } = this.options;
    const { agents, installedAgents } = await loadQuotas(
      async () => listRateLimits ? listRateLimits() : new OrcaCliPort().listRateLimits(),
      async () => listAgents({ isExact: true, force }),
    );
    if (!agents) return { ok: false, agents: [], installedAgents, error: m.worker_quotas_read_failed({}, this.lo) };
    return { ok: true, agents, installedAgents, fetchedAt: new Date(now()).toISOString() };
  }
  async readGuidance(question: { readonly force?: boolean } = {}): ReturnType<HostClient["readGuidance"]> {
    try { return { ok: true, status: buildGuidanceStatus(await this.guidanceOptions(question)) }; } catch (err) { return { ok: false, error: messageOr(err, m.worker_guidance_read_failed({}, this.lo)) }; }
  }
  async changeGuidance(action: GuidanceAction, agent?: string): Promise<GuidanceChanged> {
    try {
      if (action === "on" || action === "off") {
        switchGuidance(compact({ v1DbPath: this.options.v1DbPath }), action === "on");
        const shown = this.options.shownGuidance();
        return { ok: true, status: shown ? flipGuidanceStatusEnabled(shown, action === "on", this.options.locale) : buildGuidanceStatus(await this.guidanceOptions()) };
      }
      const res = await changeGuidance(action, agent, await this.guidanceOptions());
      if ("unsupported" in res) return { ok: false, error: res.unsupported };
      const { status, warnings, codexTrust } = res;
      return { ok: true, status, warnings, ...compact({ codexTrust }) };
    } catch (err) { return { ok: false, error: messageOr(err, m.guidance_update_failed({}, this.lo)) }; }
  }

  async createRubric(repoRoot: string | null, slug: string): Promise<RubricCreated> {
    const { v1DbPath } = this.options, gate = checkGateInitiationWithDb({ cwd: repoRoot ?? process.cwd(), ...compact({ v1DbPath }) });
    if (!gate.allowed) return { ok: false, error: gate.reason };
    return repoRoot ? createStarterRubricFile(repoRoot, slug) : { ok: false, error: m.worker_config_missing_repo({}, this.lo) };
  }

  private async guidanceOptions(question?: AgentQuestion) { return { ...compact({ v1DbPath: this.options.v1DbPath }), cliVersion: PLUGIN_VERSION, installedAgents: await this.options.listAgents(question) }; }
  private async withStore<T>(use: (store: SqliteV1Store) => T | Promise<T>): Promise<T> {
    const store = new SqliteV1Store(this.options.v1DbPath ?? defaultV1DbPath());
    try { return await use(store); } finally { store.close(); }
  }
}

/** The owner's own policy counts, unless the question is about one repository. */
const policyOf = (isRepo: boolean, repoRoot: string | null | undefined) => (isRepo && repoRoot ? loadPolicy(repoRoot) : loadPolicy(repoRoot || process.cwd(), { repoPolicyOverride: null }));
const slugOf = (repoRoot: string | null | undefined): string | null => { try { return repoRoot ? repoSlugOf(resolveRepoRoot(repoRoot)) : null; } catch { return null; } };
const messageOr = (err: unknown, fallback: string): string => (err instanceof Error ? err.message : fallback);
