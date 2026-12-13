import { m, type SupportedLocale } from "../i18n/index.js";
import { promoteLocalPolicyKeys, unsetLocalPolicyKeys } from "../policy-scope-store.js";
import { mergePolicySavePatch } from "../policy-utils.js";
import { promoteRemotePolicyKeys, unsetRemotePolicyKeys, type RemoteConfigMutationResult } from "../remote-host-service.js";
import {
  emptyPolicySummary, type PolicySavePatch, type V1ActionResult, type V1ConfigShowResponse,
} from "../v1-panel-service.js";
import { normalizeWorktreePath } from "../worktree-path.js";
import { createConfigMutationHelpers } from "./config-mutations.js";
import type { ConfigCtxReq, ResolvedConfigCtx, WorkerContext } from "./types.js";
import { scopedPolicyKey } from "./utils.js";

export function registerConfigHandlers(ctx: WorkerContext): void {
  const {
    resolveConfigContext, configLaneKey, getConfigWriteLane, waitConfigLaneIdle,
    invalidateHostRepoPolicyCaches, finishConfigMutation, executeConfigSaveOnce,
  } = createConfigMutationHelpers(ctx);

  ctx.on<ConfigCtxReq & { readonly cachedOnly?: boolean; readonly maxAgeMs?: number }, V1ConfigShowResponse>("v1.config.show", async (req) => {
    await ctx.storage.ensureCacheHydrated();
    const cCtx = await resolveConfigContext(req), globalLaneKey = configLaneKey(cCtx.targetHost, "global", null);
    const globalLaneInFlight = Boolean(ctx.configWriteLanes.get(globalLaneKey)?.inFlight);
    const cacheKey = scopedPolicyKey(cCtx.targetHost, cCtx.scope, cCtx.repoRoot);
    let cachedEntry = cacheKey ? ctx.lastScopedPolicyByHostRepo.get(cacheKey) : undefined;
    if (!cachedEntry && cCtx.scope === "global") {
      const good = ctx.goodHostSnap.get(cCtx.targetHost);
      if (good?.snap.globalPolicy && good.snap.globalPolicy.source !== "error") {
        const parsedAt = Date.parse(good.snap.lastSuccessAt ?? good.snap.refreshedAt ?? "");
        cachedEntry = { policy: good.snap.globalPolicy, fetchedAtMs: good.liveAt ?? (Number.isFinite(parsedAt) ? parsedAt : 0) };
      }
    }
    if (cCtx.scope === "repo" && globalLaneInFlight) cachedEntry = undefined;
    if (req?.cachedOnly) {
      return cachedEntry ? { ok: true, scope: cCtx.scope, policy: cachedEntry.policy, cached: true } : { ok: false, scope: cCtx.scope, policy: emptyPolicySummary("default", ""), cached: false };
    }
    if (!globalLaneInFlight && typeof req?.maxAgeMs === "number" && req.maxAgeMs > 0 && cachedEntry && ctx.isFresh(cachedEntry.fetchedAtMs, req.maxAgeMs)) {
      return { ok: true, scope: cCtx.scope, policy: cachedEntry.policy, cached: true };
    }
    if (cCtx.scope === "repo" && globalLaneInFlight) await waitConfigLaneIdle(globalLaneKey);
    const res = await ctx.snapshots.loadScopedPolicyForHost(cCtx.parsed, cCtx.scope, cCtx.repoRoot);
    if (cCtx.scope === "repo") ctx.storage.recordRepoOverride(cCtx.targetHost, cCtx.repoRoot, res.policy);
    if (res.ok && res.policy.source !== "error") ctx.storage.storeScopedPolicyCache(cCtx.targetHost, cCtx.scope, cCtx.repoRoot, res.policy);
    const h = cCtx.scope === "global" ? res.policy.hashes?.global : res.policy.hashes?.repo;
    if (res.ok && h) getConfigWriteLane(configLaneKey(cCtx.targetHost, cCtx.scope, cCtx.repoRoot)).latestKnownHash = h;
    return { ok: res.ok && res.policy.source !== "error", scope: cCtx.scope, policy: res.policy, ...(res.policy.error ? { error: res.policy.error } : {}) };
  });

  ctx.on<ConfigCtxReq & { readonly expectHash?: string; readonly expectPath?: string; readonly patch: PolicySavePatch }, V1ActionResult>("v1.config.save", async (req) => {
    const locale = ctx.reqLocale(req);
    const cCtx = await resolveConfigContext(req);
    if (cCtx.scope === "repo" && !cCtx.repoRoot) return { ok: false, error: m.worker_config_missing_repo_save({}, ctx.lo(locale)) };
    if (!req?.patch || typeof req.patch !== "object") return { ok: false, error: m.worker_config_empty({}, ctx.lo(locale)) };
    const lane = getConfigWriteLane(configLaneKey(cCtx.targetHost, cCtx.scope, cCtx.repoRoot));
    const reqExpectPath = cCtx.scope === "repo" && typeof req.expectPath === "string" && req.expectPath.trim() ? req.expectPath.trim() : undefined;
    const sameExpectPath = (a: string | undefined, b: string | undefined) =>
      cCtx.scope !== "repo" || a === b || (a !== undefined && b !== undefined && normalizeWorktreePath(a) === normalizeWorktreePath(b));

    if (cCtx.scope === "global") invalidateHostRepoPolicyCaches(cCtx.targetHost);
    else if (cCtx.repoRoot) ctx.storage.invalidateRelatedRepoPolicyCaches(cCtx.targetHost, cCtx.repoRoot, true);
    if (lane.inFlight) {
      return new Promise<V1ActionResult>((resolve) => {
        const tail = lane.pendingSaves[lane.pendingSaves.length - 1];
        if (tail && tail.reqScope === req.scope && tail.expectHash === req.expectHash && sameExpectPath(tail.expectPath, reqExpectPath)) {
          tail.patch = mergePolicySavePatch(tail.patch, req.patch);
          tail.resolveList.push(resolve);
        } else {
          lane.pendingSaves.push({ patch: req.patch, reqScope: req.scope, expectHash: req.expectHash, expectPath: reqExpectPath, locale, resolveList: [resolve] });
        }
      });
    }

    lane.inFlight = true; lane.inFlightBaseHash = req.expectHash;
    lane.idlePromise = new Promise<void>((resolve) => { lane.resolveIdle = resolve; });
    let firstResult: V1ActionResult;
    try {
      let activeChainHash: string | null = null, brokenChainResult: V1ActionResult | null = null, brokenChainPath: string | undefined;
      const chainBaseHashes = new Set<string>(), chainPaths = new Set<string>(), brokenChainHashes = new Set<string>();
      const clearChain = () => { activeChainHash = null; chainBaseHashes.clear(); chainPaths.clear(); };
      const recordChain = (writtenHash: string, reset: boolean, hashes: ReadonlyArray<string | undefined>, paths: ReadonlyArray<string | undefined>) => {
        lane.latestKnownHash = writtenHash;
        if (reset) clearChain();
        activeChainHash = writtenHash;
        for (const h of hashes) if (h !== undefined) chainBaseHashes.add(h);
        chainBaseHashes.add(writtenHash);
        if (cCtx.scope === "repo") for (const p of paths) { const norm = p ? normalizeWorktreePath(p) : null; if (norm) chainPaths.add(norm); }
      };
      const first = await executeConfigSaveOnce(cCtx, req.scope, req.patch, req.expectHash, reqExpectPath, locale);
      firstResult = first.result;
      if (first.result.ok) { if (first.writtenHash) recordChain(first.writtenHash, false, [req.expectHash], [reqExpectPath, first.writtenPath]); }
      else if (first.conflict && req.expectHash !== undefined) { brokenChainResult = firstResult; brokenChainHashes.add(req.expectHash); brokenChainPath = reqExpectPath; }
      while (lane.pendingSaves.length > 0) {
        const pending = lane.pendingSaves.shift()!;
        if (brokenChainResult && pending.expectHash !== undefined && brokenChainHashes.has(pending.expectHash) && sameExpectPath(pending.expectPath, brokenChainPath)) {
          for (const r of pending.resolveList) r(brokenChainResult);
          continue;
        }
        const normReqPath = pending.expectPath ? normalizeWorktreePath(pending.expectPath) : null;
        const canChain = Boolean(activeChainHash && pending.expectHash !== undefined && (chainBaseHashes.has(pending.expectHash) || pending.expectHash === activeChainHash) && (cCtx.scope !== "repo" || pending.expectPath === undefined || (normReqPath && chainPaths.has(normReqPath))));
        const effectiveExpectHash = canChain ? activeChainHash! : pending.expectHash;
        lane.inFlightBaseHash = effectiveExpectHash;
        const next = await executeConfigSaveOnce(cCtx, pending.reqScope, pending.patch, effectiveExpectHash, pending.expectPath, pending.locale);
        if (next.result.ok) {
          if (next.writtenHash) { const ext = canChain || activeChainHash === null; recordChain(next.writtenHash, !ext, ext ? [pending.expectHash, effectiveExpectHash] : [pending.expectHash], [pending.expectPath, next.writtenPath]); }
          else clearChain();
          brokenChainResult = null; brokenChainHashes.clear(); brokenChainPath = undefined;
        } else if (next.conflict && canChain) {
          brokenChainResult = next.result; brokenChainHashes.clear();
          for (const h of chainBaseHashes) brokenChainHashes.add(h);
          if (pending.expectHash !== undefined) brokenChainHashes.add(pending.expectHash);
          brokenChainPath = pending.expectPath; clearChain();
        }
        for (const r of pending.resolveList) r(next.result);
      }
    } finally {
      const done = lane.resolveIdle;
      lane.inFlight = false; lane.inFlightBaseHash = undefined; lane.idlePromise = undefined; lane.resolveIdle = undefined;
      done?.();
    }
    return firstResult;
  });

  const runLayeredKeyMutation = async (
    req: (ConfigCtxReq & { readonly keys?: readonly string[] }) | undefined, emptyKeysErr: string, okMsg: string, failMsg: string,
    kind: "unset" | "promote", exec: (cCtx: ResolvedConfigCtx, keys: readonly string[]) => Promise<RemoteConfigMutationResult>,
  ): Promise<V1ActionResult> => {
    const locale = ctx.reqLocale(req);
    const cCtx = await resolveConfigContext(req);
    if (cCtx.scope === "repo" && !cCtx.repoRoot) return { ok: false, error: m.worker_config_missing_repo({}, ctx.lo(locale)) };
    if (!Array.isArray(req?.keys) || req.keys.length === 0) return { ok: false, error: emptyKeysErr };
    const laneKey = configLaneKey(cCtx.targetHost, cCtx.scope, cCtx.repoRoot), globalLaneKey = configLaneKey(cCtx.targetHost, "global", null);
    if (kind === "promote") { invalidateHostRepoPolicyCaches(cCtx.targetHost, cCtx.repoRoot); await Promise.all([waitConfigLaneIdle(laneKey), waitConfigLaneIdle(globalLaneKey)]); }
    else {
      if (cCtx.scope === "global") invalidateHostRepoPolicyCaches(cCtx.targetHost);
      else if (cCtx.repoRoot) ctx.storage.invalidateRelatedRepoPolicyCaches(cCtx.targetHost, cCtx.repoRoot, true);
      await waitConfigLaneIdle(laneKey);
    }
    const res = await exec(cCtx, req.keys);
    const result = await finishConfigMutation(cCtx, res, okMsg, failMsg, { kind, keys: req.keys });
    if (res.ok) {
      if (kind === "promote") {
        getConfigWriteLane(laneKey).latestKnownHash = res.repoHash !== undefined ? (res.repoHash || null) : (result.policy?.hashes?.repo ?? null);
        getConfigWriteLane(globalLaneKey).latestKnownHash = res.globalHash !== undefined ? (res.globalHash || null) : (result.policy?.hashes?.global ?? null);
      } else {
        getConfigWriteLane(laneKey).latestKnownHash = res.hash ?? (cCtx.scope === "global" ? result.policy?.hashes?.global : result.policy?.hashes?.repo) ?? null;
      }
    }
    return result;
  };

  ctx.on<ConfigCtxReq & { readonly keys: readonly string[]; readonly expectHash?: string; readonly expectPath?: string }, V1ActionResult>(
    "v1.config.unset",
    (req) => {
      const locale = ctx.reqLocale(req);
      return runLayeredKeyMutation(req, m.worker_config_unset_empty({}, ctx.lo(locale)), m.settings_unset_ok({}, ctx.lo(locale)), m.worker_config_unset_failed({}, ctx.lo(locale)), "unset", async (cCtx, keys) =>
        cCtx.parsed.kind === "local"
          ? unsetLocalPolicyKeys({ scope: cCtx.scope, repoRoot: cCtx.repoRoot, keys, locale, ...(req.expectHash !== undefined ? { expectHash: req.expectHash } : {}), ...(cCtx.scope === "repo" && req.expectPath !== undefined ? { expectPath: req.expectPath } : {}) })
          : unsetRemotePolicyKeys(cCtx.parsed.envName, cCtx.scope, cCtx.repoRoot, keys, req.expectHash, ctx.hosts.remoteOpsFor(locale), cCtx.scope === "repo" ? req.expectPath : undefined),
      );
    },
  );

  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly keys: readonly string[]; readonly expectRepoHash?: string; readonly expectGlobalHash?: string; readonly expectRepoPath?: string; readonly locale?: SupportedLocale }, V1ActionResult>(
    "v1.config.promote",
    (req) => {
      const locale = ctx.reqLocale(req);
      return runLayeredKeyMutation({ ...req, scope: "repo" }, m.worker_config_promote_empty({}, ctx.lo(locale)), m.settings_promoted_ok({}, ctx.lo(locale)), m.worker_config_promote_failed({}, ctx.lo(locale)), "promote", async (cCtx, keys) =>
        cCtx.parsed.kind === "local"
          ? promoteLocalPolicyKeys({ repoRoot: cCtx.repoRoot!, keys, locale, ...(req.expectRepoHash !== undefined ? { expectRepoHash: req.expectRepoHash } : {}), ...(req.expectGlobalHash !== undefined ? { expectGlobalHash: req.expectGlobalHash } : {}), ...(req.expectRepoPath !== undefined ? { expectRepoPath: req.expectRepoPath } : {}) })
          : promoteRemotePolicyKeys(cCtx.parsed.envName, cCtx.repoRoot!, keys, { ...(req.expectRepoHash !== undefined ? { repo: req.expectRepoHash } : {}), ...(req.expectGlobalHash !== undefined ? { global: req.expectGlobalHash } : {}), ...(req.expectRepoPath !== undefined ? { repoPath: req.expectRepoPath } : {}) }, ctx.hosts.remoteOpsFor(locale)),
      );
    },
  );
}
