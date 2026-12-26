import { envNameOf } from "../host-key.js";
import type { HostClient, PolicyChange } from "../hosts/client.js";
import type { RepoOptionView } from "../hosts/types.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import type { SnapshotReader } from "../snapshots/reader.js";
import type { PolicySavePatch, PolicySummaryView } from "../views/policy.js";
import type { V1ActionResult, V1ConfigShowResponse } from "../views/replies.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import type { DiagnosticsLog } from "../worker/diagnostics-log.js";
import type { HostClients } from "../worker/host-clients.js";
import type { WorkerSession } from "../worker/session.js";
import type { WorkspaceLocator } from "../worker/workspace-locator.js";
import { changedFile, globalAfter, mergeGlobalIntoRepoPolicy, type PolicyEditKeys, repoAfter, touchesDelegation } from "./after-change.js";
import { KnownPolicies, type Parts as KnownParts } from "./known.js";
import { patchedPolicyKeys } from "./patch.js";
import { type PolicyEdit, SaveLane, type Written } from "./save-lane.js";
import type { PolicyScope } from "./scoped.js";
import { emptyPolicySummary, policyHasRepoOverride, repoPolicyPathOf } from "./summary.js";

export interface PolicyRequest { readonly hostId?: string; readonly scope?: PolicyScope; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }
export interface ShowRequest extends PolicyRequest { readonly cachedOnly?: boolean; readonly maxAgeMs?: number }
interface Seen { readonly expectHash?: string; readonly expectPath?: string }
export interface SaveRequest extends PolicyRequest, Seen { readonly patch: PolicySavePatch }
export interface UnsetRequest extends PolicyRequest, Seen { readonly keys: readonly string[] }
export interface PromoteRequest extends Omit<PolicyRequest, "scope"> { readonly keys: readonly string[]; readonly expectRepoHash?: string; readonly expectGlobalHash?: string; readonly expectRepoPath?: string }

interface SaveContext { readonly locale: SupportedLocale; readonly isScopeImplied: boolean }
/** The policy that a request is about. The global one has no repository. */
type Target = { readonly hostId: string; readonly scope: "global"; readonly repoRoot: null } | { readonly hostId: string; readonly scope: "repo"; readonly repoRoot: string };
interface Words { readonly done: string; readonly failed: string }
interface Parts extends KnownParts { readonly session: WorkerSession; readonly locator: WorkspaceLocator; readonly clients: HostClients; readonly reader: SnapshotReader; readonly log: DiagnosticsLog }

/** Shows and changes the policy of the owner and of the repositories, on any host. */
export class PolicyEditor {
  readonly known: KnownPolicies;
  private readonly lanes = new Map<string, SaveLane<SaveContext, V1ActionResult>>();
  constructor(private readonly parts: Parts) { this.known = new KnownPolicies(parts); }

  /** Whether a save is on its way that this repository depends on. */
  isWriting(hostId: string, repoRoot: string, repos?: readonly RepoOptionView[]): boolean {
    return [null, ...this.known.familyOf(hostId, repoRoot, repos)].some((path) => this.lanes.get(laneKey(hostId, path))?.isBusy);
  }

  async show(request: ShowRequest = {}): Promise<V1ConfigShowResponse> {
    const { policies, clients, now } = this.parts, { hostId, scope, repoRoot } = await this.find(request), { cachedOnly, maxAgeMs = 0 } = request, globalLane = this.lanes.get(laneKey(hostId, null)), isGlobalBusy = globalLane?.isBusy ?? false;
    const entry = scope === "global" ? policies.get(hostId, null) ?? this.globalFromSnapshot(hostId) : isGlobalBusy || !repoRoot ? undefined : policies.get(hostId, repoRoot), ageMs = entry ? now() - entry.fetchedAtMs : -1;
    if (entry && (cachedOnly || (!isGlobalBusy && ageMs >= 0 && ageMs < maxAgeMs))) return { ok: true, scope, policy: entry.policy, cached: true };
    if (cachedOnly) return { ok: false, scope, policy: emptyPolicySummary("default", ""), cached: false };
    if (scope === "repo") await globalLane?.whenIdle();
    const { ok, policy } = await (await clients.for(hostId)).showPolicy(scope, repoRoot), isGood = ok && policy.source !== "error";
    if (scope === "repo") policies.noteOverride(hostId, repoRoot, policy);
    if (isGood && (scope === "global" || repoRoot)) {
      policies.put(hostId, repoRoot, policy);
      policies.save();
    }
    return { ok: isGood, scope, policy, ...(policy.error ? { error: policy.error } : {}) };
  }
  private globalFromSnapshot(hostId: string) {
    const { snap, liveAt } = this.parts.snapshots.good(hostId) ?? {}, policy = snap?.globalPolicy;
    return snap && policy && policy.source !== "error" ? { policy, fetchedAtMs: liveAt ?? (Date.parse(snap.lastSuccessAt ?? snap.refreshedAt) || 0) } : undefined;
  }

  async save(request: SaveRequest): Promise<V1ActionResult> {
    const locale = this.parts.session.localeOf(request), target = await this.target(request), { patch, expectHash } = request, expectPath = request.expectPath?.trim() || undefined;
    if (!target) return { ok: false, error: m.worker_config_missing_repo_save({}, { locale }) };
    if (!patch || typeof patch !== "object") return { ok: false, error: m.worker_config_empty({}, { locale }) };
    this.forgetBefore(target);
    return this.lane(target).save({ patch, expectHash, expectPath: target.scope === "repo" ? expectPath : undefined, context: { locale, isScopeImplied: request.scope === undefined } });
  }
  private lane(target: Target): SaveLane<SaveContext, V1ActionResult> {
    const key = laneKey(target.hostId, target.repoRoot), lane = this.lanes.get(key) ?? new SaveLane((edit) => this.write(target, edit), (a, b) => a.isScopeImplied === b.isScopeImplied);
    this.lanes.set(key, lane);
    return lane;
  }
  private async write(target: Target, { patch, expectHash, expectPath, context: { locale, isScopeImplied } }: PolicyEdit<SaveContext>): Promise<Written<V1ActionResult>> {
    const { clients, log, now } = this.parts, { hostId, scope, repoRoot } = target, startedAt = now(), envName = envNameOf(hostId), lo = { locale };
    const change = await (await clients.for(hostId, locale)).savePolicy({ scope, repoRoot, patch, expectHash, expectPath, isScopeImplied });
    log.add({ level: change.ok ? "info" : "error", event: "v1.config.save", hostId, durationMs: now() - startedAt, detail: change.ok ? `saved ${scope} policy` : (change.error ?? "failed") });
    const done = scope === "global" ? m.worker_config_saved_global({}, lo) : envName ? m.worker_config_saved_remote({ envName }, lo) : m.worker_config_saved_local({}, lo);
    const expected = expectHash !== undefined || (scope === "repo" && expectPath) ? { hash: expectHash, path: scope === "repo" ? expectPath : undefined } : undefined;
    const result = await this.finish(target, change, { kind: "save", keys: patchedPolicyKeys(patch), patch, ...(expected ? { expected } : {}) }, { done, failed: m.worker_config_save_failed({}, lo) });
    return { result, isOk: change.ok, isConflict: change.conflict === true, hash: change.ok ? change.hash?.trim() || null : null, path: change.ok && scope === "repo" ? change.repoPath ?? change.path ?? undefined : undefined };
  }

  unset({ keys, expectHash, expectPath, ...request }: UnsetRequest): Promise<V1ActionResult> {
    const lo = { locale: this.parts.session.localeOf(request) }, isRepo = request.scope !== "global", expected = expectHash !== undefined || (isRepo && expectPath) ? { hash: expectHash, path: isRepo ? expectPath : undefined } : undefined;
    return this.changeKeys(request, { kind: "unset", keys, ...(expected ? { expected } : {}) }, { empty: m.worker_config_unset_empty({}, lo), done: m.settings_unset_ok({}, lo), failed: m.worker_config_unset_failed({}, lo) }, (client, { scope, repoRoot }) =>
      client.unsetPolicy({ scope, repoRoot, keys, expectHash, expectPath: scope === "repo" ? expectPath : undefined }));
  }
  promote({ keys, expectRepoHash, expectGlobalHash, expectRepoPath, ...request }: PromoteRequest): Promise<V1ActionResult> {
    const lo = { locale: this.parts.session.localeOf(request) }, expected = expectRepoHash !== undefined || expectRepoPath ? { hash: expectRepoHash, path: expectRepoPath } : undefined;
    return this.changeKeys({ ...request, scope: "repo" }, { kind: "promote", keys, ...(expected ? { expected } : {}) }, { empty: m.worker_config_promote_empty({}, lo), done: m.settings_promoted_ok({}, lo), failed: m.worker_config_promote_failed({}, lo) }, (client, { repoRoot }) =>
      client.promotePolicy({ repoRoot: repoRoot ?? "", keys, expectRepoHash, expectGlobalHash, expectRepoPath }));
  }
  private async changeKeys(request: PolicyRequest, edit: PolicyEditKeys, words: Words & { readonly empty: string }, run: (client: HostClient, target: Target) => Promise<PolicyChange>): Promise<V1ActionResult> {
    const locale = this.parts.session.localeOf(request), target = await this.target(request), isPromoted = edit.kind === "promote";
    if (!target) return { ok: false, error: m.worker_config_missing_repo({}, { locale }) };
    if (!Array.isArray(edit.keys) || edit.keys.length === 0) return { ok: false, error: words.empty };
    const { hostId, repoRoot } = target;
    if (isPromoted) this.known.forgetRepos(hostId, repoRoot);
    else this.forgetBefore(target);
    await Promise.all([repoRoot, ...(isPromoted ? [null] : [])].map((path) => this.lanes.get(laneKey(hostId, path))?.whenIdle()));
    return this.finish(target, await run(await this.parts.clients.for(hostId, locale), target), edit, words);
  }

  private async find({ hostId: asked, scope, repoRoot }: PolicyRequest): Promise<{ readonly hostId: string; readonly scope: PolicyScope; readonly repoRoot: string | null }> {
    const hostId = this.parts.session.hostOf(asked);
    return scope === "global" ? { hostId, scope, repoRoot: null } : { hostId, scope: "repo", repoRoot: await this.parts.locator.repoFor(hostId, repoRoot) };
  }
  /** Null when no repository is known to which the change could go. */
  private async target(request: PolicyRequest): Promise<Target | null> {
    const { hostId, scope, repoRoot } = await this.find(request);
    return scope === "global" ? { hostId, scope, repoRoot: null } : repoRoot ? { hostId, scope, repoRoot } : null;
  }
  private forgetBefore({ hostId, repoRoot }: Target): void {
    if (repoRoot) this.known.forgetFamily(hostId, repoRoot);
    else this.known.forgetRepos(hostId);
  }

  /** Shows the policy after a change. When another machine told the new policy, nothing is read again. */
  private async finish(target: Target, change: PolicyChange, edit: PolicyEditKeys, { done, failed }: Words): Promise<V1ActionResult> {
    const { snapshots, board, session, clients } = this.parts, known = snapshots.current(target.hostId), isWorkedOut = known && !known.cliMissing && (await clients.for(target.hostId)).isRemote, base = isWorkedOut ? known : undefined;
    if (!change.ok && !change.conflict) return { ok: false, error: change.error ?? failed };
    // Who decides while the owner is away follows from the policy, and only the host works that out.
    const inPlace = !base ? null : change.ok ? (change.policy && !touchesDelegation(edit) ? this.computeAfter(target, base, change, edit) ?? await this.readAfter(target, base, change, edit) : null) : change.conflictKind === "target_path" ? null : await this.readTheirs(target, base);
    const { policy, snapshot, isKnown } = inPlace ? { ...inPlace, isKnown: true } : await this.readAll(target, change.ok ? edit : null);
    const result = { ...(policy ? { policy } : {}), snapshot };
    if (!change.ok) return { ok: false, conflict: true, ...(change.conflictKind ? { conflictKind: change.conflictKind } : {}), error: change.error ?? m.notice_conflict_reloaded({}, { locale: session.locale }), ...result };
    if (isKnown) board.post(snapshot);
    return { ok: true, message: done, ...result };
  }

  private computeAfter({ scope, repoRoot }: Target, base: V1PanelSnapshot, change: PolicyChange, edit: PolicyEditKeys): { readonly policy: PolicySummaryView; readonly snapshot: V1PanelSnapshot } | null {
    if (scope === "global") {
      const before = this.known.globalPolicyOf(base, edit.expected), policy = before ? globalAfter(before, edit, change) : null;
      const shownRepo = base.repoRoot ? this.known.policyOf(base, base.repoRoot) ?? base.policy : base.policy;
      const shown = policy && (shownRepo.source === "repo" ? mergeGlobalIntoRepoPolicy(shownRepo, policy) : policy);
      return policy && shown ? { policy, snapshot: this.known.changeGlobal(base, shown, policy) } : null;
    }
    const before = this.known.policyOf(base, repoRoot, edit.expected);
    if (!before) return null;
    const globalExpected = before.hashes ? { hash: before.hashes.global ?? "absent" } : undefined;
    const below = this.known.globalPolicyOf(base, globalExpected);
    if (edit.kind === "unset" && base.globalPolicy && globalExpected && !below) return null;
    const policy = repoAfter(before, below, repoRoot, edit, change);
    return policy ? { policy, snapshot: this.known.changeRepo(base, { repoRoot, policy, isPromoted: edit.kind === "promote", file: changedFile(change, before, repoRoot), hadFile: Boolean(repoPolicyPathOf(before)) }) } : null;
  }
  /** Reads only the policies again. */
  private async readAfter({ hostId, scope, repoRoot }: Target, base: V1PanelSnapshot, change: PolicyChange, edit: PolicyEditKeys): Promise<{ readonly policy: PolicySummaryView; readonly snapshot: V1PanelSnapshot } | null> {
    const shown = repoRoot ?? base.repoRoot, before = shown ? this.known.policyOf(base, shown) : undefined, policy = shown ? await this.read(hostId, "repo", shown) : null;
    if (!shown || !policy) return null;
    if (scope === "repo") return { policy, snapshot: this.known.changeRepo(base, { repoRoot: shown, policy, isPromoted: edit.kind === "promote", file: change.repoPath ?? change.path ?? repoPolicyPathOf(policy), hadFile: Boolean(repoPolicyPathOf(before)) }) };
    const global = await this.read(hostId, "global", null);
    return global && { policy: global, snapshot: this.known.changeGlobal(base, policy, global) };
  }
  /** Somebody else changed the file. The panel shows their version, so that the owner can decide again. */
  private async readTheirs({ hostId, scope, repoRoot }: Target, base: V1PanelSnapshot): Promise<{ readonly policy: PolicySummaryView; readonly snapshot: V1PanelSnapshot } | null> {
    const policy = await this.read(hostId, scope, repoRoot);
    return policy && { policy, snapshot: this.parts.board.commit(scope === "global" ? { ...base, globalPolicy: policy } : base.repoRoot === repoRoot ? { ...base, policy } : base) };
  }
  private async read(hostId: string, scope: PolicyScope, repoRoot: string | null): Promise<PolicySummaryView | null> {
    const { ok, policy } = await (await this.parts.clients.for(hostId)).showPolicy(scope, repoRoot);
    return ok && policy.source !== "error" ? policy : null;
  }

  /** `edit` is null after a conflict: then nothing was changed. `isKnown` is false when the new state could not be read. */
  private async readAll({ hostId, scope, repoRoot }: Target, edit: PolicyEditKeys | null): Promise<{ readonly policy?: PolicySummaryView; readonly snapshot: V1PanelSnapshot; readonly isKnown: boolean }> {
    const { policies, reader } = this.parts, snap = await reader.read({ hostId, force: true }), isFresh = !snap.dataStale && !snap.cliMissing;
    const read = isFresh ? (scope === "global" ? snap.globalPolicy : snap.repoRoot === repoRoot ? snap.policy : undefined) : undefined, policy = read ?? await this.read(hostId, scope, repoRoot) ?? undefined;
    const snapshot = read ? snap : withPolicy(snap, isFresh, repoRoot, policy);
    if (!read) policies.noteOverride(hostId, repoRoot, policy);
    if (edit) {
      if (scope === "global" || edit.kind === "promote") this.known.forgetRepos(hostId, repoRoot ?? snapshot.repoRoot);
      else this.known.forgetFamily(hostId, repoRoot);
      policies.put(hostId, null, snapshot.globalPolicy);
      policies.put(hostId, repoRoot, policy);
      policies.save();
    }
    return { ...(policy ? { policy } : {}), snapshot, isKnown: isFresh || policy !== undefined };
  }
}
const laneKey = (hostId: string, repoRoot: string | null): string => `${hostId}\0${repoRoot ?? ""}`;

/** Puts a policy that was read on its own into the snapshot. Without one, a global policy of unknown age is left out. */
function withPolicy(snap: V1PanelSnapshot, isFresh: boolean, repoRoot: string | null, policy: PolicySummaryView | undefined): V1PanelSnapshot {
  if (!policy) {
    const { globalPolicy: _old, ...rest } = snap;
    return isFresh ? snap : rest;
  }
  if (!repoRoot) return { ...snap, globalPolicy: policy };
  const hasOverride = policyHasRepoOverride(policy), repos = hasOverride === undefined ? snap.repos : snap.repos.map((repo) => (repo.path === repoRoot ? { ...repo, hasOverride } : repo));
  return { ...snap, repos, ...(!isFresh && snap.repoRoot === repoRoot ? { policy } : {}) };
}
