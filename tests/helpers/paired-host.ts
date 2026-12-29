import type { WorktreeBadgeConfig } from "../../src/kernel/worktree-badge.js";
import type { HostClient, LeaseTerms, PolicyTarget, ScriptTest } from "../../src/apps/plugin/hosts/client.js";
import { PairedAccess, type RemoteHostOps } from "../../src/apps/plugin/hosts/paired/access.js";
import { pairedClient } from "../../src/apps/plugin/hosts/paired/client.js";
import { type PairedSnapshotRequest, readPairedSnapshot } from "../../src/apps/plugin/hosts/paired/snapshot.js";
import { allHosts } from "../../src/apps/plugin/hosts/paired-host.js";
import { formatDecisionReviewOutcome as formatOutcome } from "../../src/apps/plugin/decision-outcome.js";
import { DEFAULT_LOCALE, type SupportedLocale } from "../../src/apps/plugin/i18n/index.js";
import type { PolicyScope } from "../../src/apps/plugin/policy/scoped.js";
import type { PolicySavePatch } from "../../src/apps/plugin/views/policy.js";

export const currentStatus = () => ({
  snapshotVersion: 2, presence: "online", paused: false, pipelines: [], worktreeBadge: { enabled: true, style: "text" },
  delegation: {
    presence: "online", route: "default_online", reason: "Online", enabled: true, allowOracleDecide: false, activeLease: null,
    remainingLeaseMs: null, quietWindow: null, script: null, scriptProbe: null, pendingDecisions: [],
  },
} satisfies import("../../src/contracts/index.js").StatusSnapshot);

type Hashes = { readonly repo?: string; readonly global?: string; readonly repoPath?: string };

export const clearRemoteRootProbeCache = (): void => allHosts().forEach((host) => host.rootChecks.clear());
export const defaultRunRemote = (ops?: RemoteHostOps) => (name: string, args: readonly string[]) => new PairedAccess(name, ops).run(args);
export const buildPairedEnvSnapshot = (name: string, { ops, ...request }: PairedSnapshotRequest & { readonly knownCliVersion?: string | null; readonly ops?: RemoteHostOps }) => readPairedSnapshot(new PairedAccess(name, ops), request);
export const loadRemoteScopedPolicy = (name: string, scope: PolicyScope, repoRoot: string | null, ops?: RemoteHostOps) => pairedClient(name, ops).showPolicy(scope, repoRoot);
export const saveRemotePolicyPatch = (name: string, repoRoot: string | null, patch: PolicySavePatch, ops?: RemoteHostOps, { scope, ...seen }: Partial<PolicyTarget> = {}) =>
  pairedClient(name, ops).savePolicy({ ...seen, repoRoot, patch, scope: scope ?? "repo", isScopeImplied: scope === undefined });
export const unsetRemotePolicyKeys = (name: string, scope: PolicyScope, repoRoot: string | null, keys: readonly string[], expectHash: string | undefined, ops?: RemoteHostOps, expectPath?: string) =>
  pairedClient(name, ops).unsetPolicy({ scope, repoRoot, keys, expectHash, expectPath });
export const promoteRemotePolicyKeys = (name: string, repoRoot: string, keys: readonly string[], { repo, global, repoPath }: Hashes, ops?: RemoteHostOps) =>
  pairedClient(name, ops).promotePolicy({ repoRoot, keys, expectRepoHash: repo, expectGlobalHash: global, expectRepoPath: repoPath });
export const runRemotePolicyTest = (name: string, repoRoot: string, ops?: RemoteHostOps) => pairedClient(name, ops).testPolicy(repoRoot);
export const setRemotePaused = (name: string, paused: boolean, ops?: RemoteHostOps) => pairedClient(name, ops).setPaused(paused);
export const setRemoteWorktreeBadge = (name: string, patch: Partial<WorktreeBadgeConfig>, ops?: RemoteHostOps) => pairedClient(name, ops).setBadge(patch);
export const grantRemoteDelegationLease = (name: string, terms: LeaseTerms, ops?: RemoteHostOps) => pairedClient(name, ops).grantLease(terms);
export const revokeRemoteDelegationLease = (name: string, repoRoot?: string | null, ops?: RemoteHostOps) => pairedClient(name, ops).revokeLease({ repoRoot: repoRoot ?? null, repoOnly: true });
export const testRemoteDelegationScript = (name: string, script: string | null | undefined, ops?: RemoteHostOps, timezone?: string | null, quietWindow?: ScriptTest["quietWindow"]) => pairedClient(name, ops).testScript({ script, timezone, quietWindow });
export const reviewRemoteDelegationDecision = (name: string, caseId: string, action: Parameters<HostClient["reviewDecision"]>[1], ops?: RemoteHostOps) => pairedClient(name, ops).reviewDecision(caseId, action);
export const formatDecisionReviewOutcome = (caseId: string, action: "accept" | "rollback", data: Record<string, unknown> | null, locale: SupportedLocale = DEFAULT_LOCALE) => formatOutcome(caseId, action, data, { locale });
export const loadRemoteQuotas = (name: string, ops?: RemoteHostOps) => pairedClient(name, ops).readQuotas();
export const loadRemoteGuidanceStatus = (name: string, ops?: RemoteHostOps) => pairedClient(name, ops).readGuidance();
export const runRemoteGuidanceAction = (name: string, action: Parameters<HostClient["changeGuidance"]>[0], agent: string | undefined, ops?: RemoteHostOps) => pairedClient(name, ops).changeGuidance(action, agent);
export const installRemoteCli = (name: string, ops?: RemoteHostOps) => new PairedAccess(name, ops).installCli();
