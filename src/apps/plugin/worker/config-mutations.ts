import { clearDelegationProbeCache } from "../../../adapters/probe/index.js";
import { parseHostKey } from "../host-key.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import { normRepoPathKey } from "../orca-env.js";
import { parsePolicyObject, saveLocalScopedPolicyPatch, type PolicyScope } from "../policy-scope-store.js";
import { patchedPolicyKeys } from "../policy-utils.js";
import { saveRemotePolicyPatch, type RemoteConfigMutationResult } from "../remote-host-service.js";
import {
  policyHasRepoOverride,
  type PolicyFieldSource, type PolicySavePatch, type PolicySummaryView, type V1ActionResult, type V1PanelSnapshot,
} from "../v1-panel-service.js";
import {
  GLOBAL_SCOPE_KEY, type ConfigCtxReq, type ConfigMutation, type ConfigWriteLane, type ResolvedConfigCtx,
  type WorkerContext,
} from "./types.js";
import { mergeGlobalIntoRepoPolicy, nonEmptyStr } from "./utils.js";

export function createConfigMutationHelpers(ctx: WorkerContext) {
  const resolveConfigContext = async (req?: ConfigCtxReq): Promise<ResolvedConfigCtx> => {
    const targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
    await ctx.hosts.ensurePairedHostIdentity(parsed);
    const scope: PolicyScope = req?.scope === "global" ? "global" : "repo";
    const repoRoot = scope === "global" ? null : (req?.repoRoot ?? ctx.selectedRepoByHost.get(targetHost) ?? (parsed.kind === "local" ? await ctx.hosts.resolveCurrentRepoRoot() : null));
    return { targetHost, parsed, scope, repoRoot };
  };

  const configLaneKey = (h: string, s: PolicyScope, rr: string | null) => `${h}\0${s}\0${s === "repo" ? (rr ?? "") : ""}`;
  const getConfigWriteLane = (key: string): ConfigWriteLane =>
    ctx.configWriteLanes.get(key) ?? (ctx.configWriteLanes.set(key, { inFlight: false, latestKnownHash: null, pendingSaves: [] }), ctx.configWriteLanes.get(key)!);
  const waitConfigLaneIdle = async (key: string) => {
    while (ctx.configWriteLanes.get(key)?.inFlight && ctx.configWriteLanes.get(key)?.idlePromise) {
      await ctx.configWriteLanes.get(key)!.idlePromise;
    }
  };

  const invalidateHostRepoPolicyCaches = (hostId: string, exceptRepoRoot?: string | null): void => {
    ctx.storage.invalidatePolicyTestCache(hostId);
    const prefix = `${hostId}\0`, keepKey = exceptRepoRoot ? `${prefix}${exceptRepoRoot}` : null, globalKey = `${prefix}${GLOBAL_SCOPE_KEY}`;
    for (const k of [...ctx.goodRepoSnap.keys()]) if (k.startsWith(prefix) && k !== keepKey) ctx.goodRepoSnap.delete(k);
    let deleted = false;
    for (const k of [...ctx.lastScopedPolicyByHostRepo.keys()]) if (k.startsWith(prefix) && k !== globalKey && k !== keepKey) { ctx.lastScopedPolicyByHostRepo.delete(k); deleted = true; }
    if (deleted) ctx.storage.persistScopedPolicyCache();
  };

  const commitGlobalMutationSnap = (
    targetHost: string, baseSnap: V1PanelSnapshot, nextRepoPolicy: PolicySummaryView, nextGlobalPolicy: PolicySummaryView, repoRootToCache: string | null, nowIso: string,
  ): V1PanelSnapshot => {
    const nextSnap = ctx.snapshots.decorateSnapshot({ ...baseSnap, policy: nextRepoPolicy, globalPolicy: nextGlobalPolicy, ...ctx.freshMeta(nowIso) }, true);
    invalidateHostRepoPolicyCaches(targetHost, baseSnap.repoRoot);
    ctx.storage.storeScopedPolicyCache(targetHost, "global", null, nextGlobalPolicy, false);
    if (repoRootToCache) ctx.storage.storeScopedPolicyCache(targetHost, "repo", repoRootToCache, nextRepoPolicy, false);
    ctx.storage.persistScopedPolicyCache();
    return nextSnap;
  };

  const commitRepoMutationSnap = (
    targetHost: string, baseSnap: V1PanelSnapshot, targetRepoRoot: string | null, nextRepoPolicy: PolicySummaryView,
    isPromote: boolean, invalidateKeepRepo: string | null, nowIso: string,
    opts?: { readonly mutatedPolicyPath?: string | null; readonly prevTargetRepoLayer?: string | null },
  ): V1PanelSnapshot => {
    const repoPolicyFileOf = (repoPath: string): string =>
      normRepoPathKey(`${repoPath.replace(/[\\/]+$/, "")}/.owlgate/policy.yaml`);
    ctx.storage.recordRepoOverride(targetHost, targetRepoRoot, nextRepoPolicy);
    const hasNextOv = policyHasRepoOverride(nextRepoPolicy);
    const normTarget = targetRepoRoot ? normRepoPathKey(targetRepoRoot) : "";
    const normBase = baseSnap.repoRoot ? normRepoPathKey(baseSnap.repoRoot) : "";
    const baseInFamily = Boolean(
      targetRepoRoot &&
      baseSnap.repoRoot &&
      ctx.storage.relatedRepoRootsFor(targetHost, targetRepoRoot, baseSnap.repos).some((p) => normRepoPathKey(p) === normBase),
    );
    const baseLayer = baseSnap.policy.layers?.repo ?? (baseSnap.policy.source === "repo" ? baseSnap.policy.path : null);
    const normBaseLayer = baseLayer ? normRepoPathKey(baseLayer) : "";
    const nextLayer = nextRepoPolicy.layers?.repo ?? (nextRepoPolicy.source === "repo" ? nextRepoPolicy.path : null);
    const effectiveMutatedFile =
      normRepoPathKey(opts?.mutatedPolicyPath ?? nextLayer ?? "") || (targetRepoRoot ? repoPolicyFileOf(targetRepoRoot) : "");
    const normBaseNominal = baseSnap.repoRoot ? repoPolicyFileOf(baseSnap.repoRoot) : "";
    const ownerOfMutatedFile = effectiveMutatedFile
      ? baseSnap.repos.find((r) => repoPolicyFileOf(r.path) === effectiveMutatedFile)
      : undefined;
    const directLayerMatch = Boolean(
      effectiveMutatedFile &&
      (effectiveMutatedFile === normBaseNominal || (normBaseLayer && normBaseLayer === effectiveMutatedFile)),
    );
    const ownerToInheritingChild = Boolean(
      !normBaseLayer &&
      ownerOfMutatedFile &&
      normRepoPathKey(ownerOfMutatedFile.path) !== normBase &&
      ownerOfMutatedFile.aliasPaths?.some((a) => normRepoPathKey(a) === normBase) &&
      ownerOfMutatedFile.hasOverride !== true &&
      !opts?.prevTargetRepoLayer,
    );
    const baseSharesTargetLayer = Boolean(baseInFamily && normBase !== normTarget && (directLayerMatch || ownerToInheritingChild));
    const updatedRepos =
      hasNextOv !== undefined && effectiveMutatedFile
        ? baseSnap.repos.map((r) => (repoPolicyFileOf(r.path) === effectiveMutatedFile ? { ...r, hasOverride: hasNextOv } : r))
        : baseSnap.repos;
    if (ownerOfMutatedFile && normRepoPathKey(ownerOfMutatedFile.path) !== normTarget) {
      ctx.storage.recordRepoOverride(targetHost, ownerOfMutatedFile.path, nextRepoPolicy);
    }
    const { globalPolicy: prevGlobalPol, ...baseWithoutGlobal } = baseSnap;
    const promoteCrossRepo = Boolean(isPromote && targetRepoRoot && baseSnap.repoRoot !== targetRepoRoot && !baseSharesTargetLayer);
    const nextSnap = ctx.snapshots.decorateSnapshot({
      ...baseWithoutGlobal,
      repos: updatedRepos,
      ...(promoteCrossRepo
        ? { repoRoot: targetRepoRoot, policy: nextRepoPolicy }
        : (targetRepoRoot && baseSnap.repoRoot === targetRepoRoot) || baseSharesTargetLayer
          ? { policy: nextRepoPolicy }
          : {}),
      ...(!isPromote && prevGlobalPol ? { globalPolicy: prevGlobalPol } : {}),
      ...ctx.freshMeta(nowIso),
    }, true);
    ctx.storage.invalidateRelatedRepoPolicyCaches(targetHost, targetRepoRoot, true);
    if (isPromote) {
      ctx.lastScopedPolicyByHostRepo.delete(`${targetHost}\0${GLOBAL_SCOPE_KEY}`);
      invalidateHostRepoPolicyCaches(targetHost, invalidateKeepRepo);
    }
    if (targetRepoRoot) ctx.storage.storeScopedPolicyCache(targetHost, "repo", targetRepoRoot, nextRepoPolicy, false);
    if (ownerOfMutatedFile && normRepoPathKey(ownerOfMutatedFile.path) !== normTarget) {
      ctx.storage.storeScopedPolicyCache(targetHost, "repo", ownerOfMutatedFile.path, nextRepoPolicy, false);
    }
    if (baseSharesTargetLayer && baseSnap.repoRoot) {
      ctx.storage.recordRepoOverride(targetHost, baseSnap.repoRoot, nextRepoPolicy);
      ctx.storage.storeScopedPolicyCache(targetHost, "repo", baseSnap.repoRoot, nextRepoPolicy, false);
    } else if (!isPromote && baseInFamily && baseSnap.repoRoot && normBase !== normTarget && baseSnap.policy.source !== "error") {
      ctx.storage.storeScopedPolicyCache(targetHost, "repo", baseSnap.repoRoot, baseSnap.policy, false);
    }
    ctx.storage.persistScopedPolicyCache();
    if (targetRepoRoot && baseSnap.repoRoot !== targetRepoRoot && !promoteCrossRepo) {
      ctx.goodRepoSnap.set(`${targetHost}\0${targetRepoRoot}`, { snap: { ...nextSnap, repoRoot: targetRepoRoot, policy: nextRepoPolicy }, liveAt: ctx.nowFn() });
    }
    return nextSnap;
  };

  const buildInPlaceUpdatedPolicy = (
    cCtx: { readonly targetHost: string; readonly scope: PolicyScope; readonly repoRoot: string | null },
    res: RemoteConfigMutationResult, mutation: ConfigMutation, baseSnap: V1PanelSnapshot,
  ): { readonly policy: PolicySummaryView; readonly snapshot: V1PanelSnapshot } | null => {
    if (!res.policy) return null;
    const nowIso = new Date(ctx.nowFn()).toISOString();
    if (cCtx.scope === "global") {
      const prevGlobal = baseSnap.globalPolicy ?? baseSnap.policy;
      const nextHash = res.hash !== undefined ? nonEmptyStr(res.hash) : nonEmptyStr(prevGlobal?.hashes?.global);
      const nextPath = res.path ?? prevGlobal?.layers?.global ?? prevGlobal?.path ?? "~/.config/owlgate/policy.yaml";
      const fieldSources: Record<string, PolicyFieldSource> = { ...(prevGlobal?.fieldSources ?? {}) };
      if (mutation.kind === "save") for (const k of patchedPolicyKeys(mutation.patch)) fieldSources[k] = "global";
      else if (mutation.kind === "unset") for (const k of mutation.keys) fieldSources[k] = "default";
      const parsedGlobal = parsePolicyObject(res.policy, nextHash ? "global" : "default", nextPath, {
        layers: { global: nextHash ? nextPath : null, repo: null }, ...(Object.keys(fieldSources).length ? { fieldSources } : {}), hashes: { global: nextHash, repo: null },
      });
      if (!parsedGlobal) return null;
      const nextRepoPolicy = baseSnap.policy.source === "repo" ? mergeGlobalIntoRepoPolicy(baseSnap.policy, parsedGlobal) : parsedGlobal;
      if (!nextRepoPolicy) return null;
      return { policy: parsedGlobal, snapshot: commitGlobalMutationSnap(cCtx.targetHost, baseSnap, nextRepoPolicy, parsedGlobal, baseSnap.repoRoot, nowIso) };
    }

    const repoKey = cCtx.repoRoot ? `${cCtx.targetHost}\0${cCtx.repoRoot}` : null;
    const prevRepoSnap = cCtx.repoRoot && baseSnap.repoRoot === cCtx.repoRoot ? baseSnap : repoKey ? ctx.goodRepoSnap.get(repoKey)?.snap : undefined;
    const prevPol = prevRepoSnap?.policy ?? (repoKey ? ctx.lastScopedPolicyByHostRepo.get(repoKey)?.policy : undefined) ?? (!cCtx.repoRoot ? baseSnap.policy : undefined);
    if (!prevPol) return null;
    const nextGlobalHash = res.globalHash !== undefined ? nonEmptyStr(res.globalHash) : nonEmptyStr(prevPol.hashes?.global ?? baseSnap.globalPolicy?.hashes?.global);
    const nextRepoHash = res.repoHash !== undefined ? nonEmptyStr(res.repoHash) : res.hash !== undefined ? nonEmptyStr(res.hash) : nonEmptyStr(prevPol.hashes?.repo);
    const nextGlobalPath = res.globalPath ?? prevPol.layers?.global ?? baseSnap.globalPolicy?.layers?.global ?? null;
    const nextRepoPath = res.repoPath ?? res.path ?? prevPol.layers?.repo ?? (cCtx.repoRoot ? `${cCtx.repoRoot}/.owlgate/policy.yaml` : prevPol.path ?? ".owlgate/policy.yaml");
    const fieldSources: Record<string, PolicyFieldSource> = { ...(prevPol.fieldSources ?? {}) };
    if (mutation.kind === "save") for (const k of patchedPolicyKeys(mutation.patch)) fieldSources[k] = "repo";
    else if (mutation.kind === "unset") for (const k of mutation.keys) fieldSources[k] = baseSnap.globalPolicy?.fieldSources?.[k] ?? (nextGlobalPath ? "global" : "default");
    else if (mutation.kind === "promote") for (const k of mutation.keys) fieldSources[k] = "global";
    const source: "repo" | "global" | "default" = nextRepoHash ? "repo" : nextGlobalPath ? "global" : "default";
    const parsedRepo = parsePolicyObject(res.policy, source, source === "repo" ? nextRepoPath : (nextGlobalPath ?? nextRepoPath), {
      layers: { global: nextGlobalPath, repo: nextRepoHash ? nextRepoPath : null }, ...(Object.keys(fieldSources).length ? { fieldSources } : {}), hashes: { global: nextGlobalHash, repo: nextRepoHash },
    });
    if (!parsedRepo) return null;
    const prevTargetRepoLayer = prevPol.layers?.repo ?? (prevPol.source === "repo" ? prevPol.path : null);
    const mutatedPolicyPath = res.repoPath ?? res.path ?? prevTargetRepoLayer ?? nextRepoPath;
    return {
      policy: parsedRepo,
      snapshot: commitRepoMutationSnap(cCtx.targetHost, baseSnap, cCtx.repoRoot, parsedRepo, mutation.kind === "promote", cCtx.repoRoot, nowIso, {
        mutatedPolicyPath,
        prevTargetRepoLayer,
      }),
    };
  };

  const conflictResult = (res: RemoteConfigMutationResult, snapshot: V1PanelSnapshot, policy?: PolicySummaryView): V1ActionResult => ({
    ok: false, conflict: true, ...(res.conflictKind ? { conflictKind: res.conflictKind } : {}),
    error: res.error ?? m.notice_conflict_reloaded({}, ctx.lo()), ...(policy ? { policy } : {}), snapshot,
  });

  const mutationTouchesDelegation = (mutation: ConfigMutation | undefined): boolean => {
    if (!mutation) return false;
    const keys = mutation.kind === "save" ? patchedPolicyKeys(mutation.patch) : mutation.keys;
    return keys.some((k) => k === "delegation" || k.startsWith("delegation."));
  };

  const finishConfigMutation = async (
    cCtx: ResolvedConfigCtx, res: RemoteConfigMutationResult, okMsg: string, failMsg: string, mutation?: ConfigMutation,
  ): Promise<V1ActionResult> => {
    if (!res.ok && !res.conflict) return { ok: false, error: res.error ?? failMsg };
    if (cCtx.parsed.kind === "local" && mutationTouchesDelegation(mutation)) {
      clearDelegationProbeCache();
    }
    const emitOk = (policy: PolicySummaryView, snapshot: V1PanelSnapshot): V1ActionResult => {
      ctx.orca.panels.post("v1.snapshot.updated", snapshot);
      return { ok: true, message: okMsg, policy, snapshot };
    };
    const cachedBase = ctx.lastSnapshotByHost.get(cCtx.targetHost) ?? ctx.goodHostSnap.get(cCtx.targetHost)?.snap;
    const hasLiveBase = Boolean(cachedBase && !cachedBase.cliMissing);

    if (cCtx.parsed.kind === "paired" && res.ok && mutation && hasLiveBase && !mutationTouchesDelegation(mutation)) {
      const baseSnap = cachedBase!, inPlace = buildInPlaceUpdatedPolicy(cCtx, res, mutation, baseSnap);
      if (inPlace) return emitOk(inPlace.policy, inPlace.snapshot);
      const reloadTargetRepo = res.policy ? (cCtx.scope === "repo" ? cCtx.repoRoot : baseSnap.repoRoot) : null;
      if (reloadTargetRepo) {
        const prevTargetKey = `${cCtx.targetHost}\0${reloadTargetRepo}`;
        const prevTargetPol =
          (baseSnap.repoRoot === reloadTargetRepo ? baseSnap.policy : undefined) ??
          ctx.goodRepoSnap.get(prevTargetKey)?.snap.policy ??
          ctx.lastScopedPolicyByHostRepo.get(prevTargetKey)?.policy;
        const reloadedRepo = await ctx.snapshots.loadScopedPolicyForHost(cCtx.parsed, "repo", reloadTargetRepo);
        if (reloadedRepo.ok && reloadedRepo.policy.source !== "error") {
          const nowIso = new Date(ctx.nowFn()).toISOString();
          if (cCtx.scope === "repo") {
            return emitOk(
              reloadedRepo.policy,
              commitRepoMutationSnap(cCtx.targetHost, baseSnap, reloadTargetRepo, reloadedRepo.policy, mutation.kind === "promote", cCtx.repoRoot, nowIso, {
                mutatedPolicyPath: res.repoPath ?? res.path ?? reloadedRepo.policy.layers?.repo ?? (reloadedRepo.policy.source === "repo" ? reloadedRepo.policy.path : null),
                prevTargetRepoLayer: prevTargetPol?.layers?.repo ?? (prevTargetPol?.source === "repo" ? prevTargetPol.path : null),
              }),
            );
          }
          const reloadedGlobal = await ctx.snapshots.loadScopedPolicyForHost(cCtx.parsed, "global", null);
          if (reloadedGlobal.ok && reloadedGlobal.policy.source !== "error") {
            return emitOk(reloadedGlobal.policy, commitGlobalMutationSnap(cCtx.targetHost, baseSnap, reloadedRepo.policy, reloadedGlobal.policy, reloadTargetRepo, nowIso));
          }
        }
      }
    }

    if (cCtx.parsed.kind === "paired" && res.conflict && res.conflictKind !== "target_path" && hasLiveBase) {
      const baseSnap = cachedBase!, reloaded = await ctx.snapshots.loadScopedPolicyForHost(cCtx.parsed, cCtx.scope, cCtx.repoRoot);
      if (reloaded.ok && reloaded.policy.source !== "error") {
        const nextSnap = ctx.snapshots.decorateSnapshot(
          cCtx.scope === "global" ? { ...baseSnap, globalPolicy: reloaded.policy } : cCtx.repoRoot && baseSnap.repoRoot === cCtx.repoRoot ? { ...baseSnap, policy: reloaded.policy } : baseSnap, true,
        );
        return conflictResult(res, nextSnap, reloaded.policy);
      }
    }

    const snapshot = await ctx.snapshots.buildSnapshotForHost({ hostId: cCtx.targetHost, force: true });
    const snapshotFresh = !snapshot.dataStale && !snapshot.cliMissing;
    let resolvedPolicy: PolicySummaryView | undefined, effectiveSnapshot: V1PanelSnapshot = snapshot;
    if (snapshotFresh && cCtx.scope === "global" && snapshot.globalPolicy) resolvedPolicy = snapshot.globalPolicy;
    else if (snapshotFresh && cCtx.scope === "repo" && cCtx.repoRoot && snapshot.repoRoot === cCtx.repoRoot) resolvedPolicy = snapshot.policy;
    else {
      const reloaded = await ctx.snapshots.loadScopedPolicyForHost(cCtx.parsed, cCtx.scope, cCtx.repoRoot);
      if (reloaded.ok && reloaded.policy.source !== "error") {
        resolvedPolicy = reloaded.policy;
        if (cCtx.scope === "repo" && cCtx.repoRoot) {
          ctx.storage.recordRepoOverride(cCtx.targetHost, cCtx.repoRoot, reloaded.policy);
          const hasOv = policyHasRepoOverride(reloaded.policy);
          if (hasOv !== undefined) effectiveSnapshot = { ...effectiveSnapshot, repos: effectiveSnapshot.repos.map((r) => (r.path === cCtx.repoRoot ? { ...r, hasOverride: hasOv } : r)) };
        }
        if (cCtx.scope === "global") effectiveSnapshot = { ...effectiveSnapshot, globalPolicy: reloaded.policy };
        else if (!snapshotFresh && cCtx.repoRoot && effectiveSnapshot.repoRoot === cCtx.repoRoot) effectiveSnapshot = { ...effectiveSnapshot, policy: reloaded.policy };
      } else if (!snapshotFresh && snapshot.globalPolicy) {
        const { globalPolicy: _staleGlobal, ...rest } = snapshot;
        effectiveSnapshot = rest;
      }
    }
    if (!res.ok) return conflictResult(res, effectiveSnapshot, resolvedPolicy);
    if (cCtx.scope === "global" || mutation?.kind === "promote") invalidateHostRepoPolicyCaches(cCtx.targetHost, cCtx.scope === "repo" ? cCtx.repoRoot : effectiveSnapshot.repoRoot);
    else if (cCtx.repoRoot) ctx.storage.invalidateRelatedRepoPolicyCaches(cCtx.targetHost, cCtx.repoRoot, true);
    if (effectiveSnapshot.globalPolicy && effectiveSnapshot.globalPolicy.source !== "error") ctx.storage.storeScopedPolicyCache(cCtx.targetHost, "global", null, effectiveSnapshot.globalPolicy, false);
    if (resolvedPolicy && resolvedPolicy.source !== "error") ctx.storage.storeScopedPolicyCache(cCtx.targetHost, cCtx.scope, cCtx.repoRoot, resolvedPolicy, false);
    ctx.storage.persistScopedPolicyCache();
    if (snapshotFresh || resolvedPolicy) ctx.orca.panels.post("v1.snapshot.updated", effectiveSnapshot);
    return { ok: true, message: okMsg, ...(resolvedPolicy ? { policy: resolvedPolicy } : {}), snapshot: effectiveSnapshot };
  };

  const executeConfigSaveOnce = async (
    cCtx: ResolvedConfigCtx, reqScope: PolicyScope | undefined, patch: PolicySavePatch, expectHash: string | undefined, expectPath: string | undefined, locale: SupportedLocale = ctx.state.currentLocale,
  ) => {
    const startedAt = ctx.nowFn();
    const expectOpts = { ...(expectHash !== undefined ? { expectHash } : {}), ...(cCtx.scope === "repo" && expectPath !== undefined ? { expectPath } : {}) };
    const saved: RemoteConfigMutationResult = cCtx.parsed.kind === "local"
      ? saveLocalScopedPolicyPatch({ scope: cCtx.scope, repoRoot: cCtx.repoRoot, patch, locale, ...expectOpts })
      : await saveRemotePolicyPatch(cCtx.parsed.envName, cCtx.repoRoot, patch, ctx.hosts.remoteOpsFor(locale), { ...(reqScope ? { scope: cCtx.scope } : {}), ...expectOpts });
    ctx.storage.logDiag({ level: saved.ok ? "info" : "error", event: "v1.config.save", hostId: cCtx.targetHost, durationMs: ctx.nowFn() - startedAt, detail: saved.ok ? `saved ${cCtx.scope} policy` : (saved.error ?? "failed") });
    const okMsg = cCtx.scope === "global"
      ? m.worker_config_saved_global({}, ctx.lo(locale))
      : cCtx.parsed.kind === "local"
        ? m.worker_config_saved_local({}, ctx.lo(locale))
        : m.worker_config_saved_remote({ envName: cCtx.parsed.envName }, ctx.lo(locale));
    const result = await finishConfigMutation(cCtx, saved, okMsg, m.worker_config_save_failed({}, ctx.lo(locale)), { kind: "save", patch });
    const writtenPath = saved.ok && cCtx.scope === "repo" ? (saved.repoPath ?? saved.path ?? undefined) : undefined;
    return { result, writtenHash: saved.ok ? nonEmptyStr(saved.hash) : null, ...(writtenPath !== undefined ? { writtenPath } : {}), ...(saved.conflict ? { conflict: true } : {}) };
  };

  return {
    resolveConfigContext, configLaneKey, getConfigWriteLane, waitConfigLaneIdle,
    invalidateHostRepoPolicyCaches, finishConfigMutation, executeConfigSaveOnce,
  };
}
