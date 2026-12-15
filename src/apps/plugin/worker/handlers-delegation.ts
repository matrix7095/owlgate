import { loadPolicy } from "../../../adapters/fs/policy.js";
import { parseRepoSlugFromUrl, resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot } from "../../../adapters/git/index.js";
import { OrcaCliPort } from "../../../adapters/orca-cli/index.js";
import { runDelegationScriptProbe } from "../../../adapters/probe/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { DEFAULT_DELEGATION_TIMEZONE, isValidDelegationRouteState, resolveDelegationConfig } from "../../../kernel/delegation.js";
import { isWorktreeBadgeStyle, type WorktreeBadgeConfig, type WorktreeBadgeStyle } from "../../../kernel/worktree-badge.js";
import { executeDecideReview } from "../../shared/delegation-ops.js";
import { grantBoundedDelegationLease, returnOnlineDelegation } from "../../shared/delegation-state.js";
import {
  loadWorktreeBadgeConfig, reconcileWorktreeBadges, refreshActiveWorktreeBadgesForStyle, saveWorktreeBadgeConfig,
} from "../../shared/worktree-badge-service.js";
import { parseHostKey } from "../host-key.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import { PLUGIN_VERSION } from "../orca-env.js";
import {
  formatDecisionReviewOutcome, grantRemoteDelegationLease, reviewRemoteDelegationDecision,
  revokeRemoteDelegationLease, setRemotePaused, setRemoteWorktreeBadge, testRemoteDelegationScript,
} from "../remote-host-service.js";
import type {
  PolicyDelegationQuietWindowView, V1ActionResult, V1DelegationLeaseActionResult, V1DelegationTestScriptResponse, V1PanelSnapshot,
} from "../v1-panel-service.js";
import type { SwitchWriteLane, WorkerContext } from "./types.js";
import { withLocalStore } from "./utils.js";

export function registerDelegationHandlers(ctx: WorkerContext): void {
  const syncHostSwitchInRepoCaches = (targetHost: string, patch: { readonly presence?: "online" | "resting"; readonly paused?: boolean; readonly worktreeBadge?: WorktreeBadgeConfig }, atIso: string) => {
    const prefix = `${targetHost}\0`;
    for (const [k, e] of ctx.goodRepoSnap) if (k.startsWith(prefix)) ctx.goodRepoSnap.set(k, { ...e, snap: { ...e.snap, ...patch, refreshedAt: atIso, lastSuccessAt: atIso } });
  };

  const runCoalescedRemoteSwitch = async <T>(
    targetHost: string, parsed: ReturnType<typeof parseHostKey> & { readonly kind: "paired" }, value: T, repoRoot: string | null | undefined,
    lanes: Map<string, SwitchWriteLane<T>>, isSame: (a: T, b: T) => boolean,
    toPatch: (v: T) => { readonly presence?: "online" | "resting"; readonly paused?: boolean; readonly worktreeBadge?: WorktreeBadgeConfig },
    runRemoteToggle: (envName: string, v: T) => Promise<{ readonly ok: boolean; readonly error?: string }>, failMsg: string, okMsg: (v: T) => string,
  ): Promise<V1ActionResult> => {
    const lane = lanes.get(targetHost) ?? (lanes.set(targetHost, { inFlight: false }), lanes.get(targetHost)!);
    if (lane.inFlight) {
      return new Promise<V1ActionResult>((resolve) => {
        if (lane.pending) { lane.pending.value = value; if (repoRoot !== undefined) lane.pending.repoRoot = repoRoot; lane.pending.resolves.push(resolve); }
        else lane.pending = { value, ...(repoRoot !== undefined ? { repoRoot } : {}), resolves: [resolve] };
      });
    }
    const executeRemote = async (targetValue: T): Promise<V1ActionResult> => {
      if (!ctx.state.cacheHydrated) await ctx.storage.ensureCacheHydrated();
      await ctx.hosts.ensurePairedHostIdentity(parsed);
      const res = await runRemoteToggle(parsed.envName, targetValue);
      if (!res.ok) return { ok: false, error: res.error ?? failMsg };
      const baseSnap = ctx.lastSnapshotByHost.get(targetHost) ?? ctx.goodHostSnap.get(targetHost)?.snap;
      let updatedSnap: V1PanelSnapshot | null = null;
      if (baseSnap && !baseSnap.cliMissing) {
        const nowIso = new Date(ctx.nowFn()).toISOString(), patch = toPatch(targetValue);
        updatedSnap = ctx.snapshots.decorateSnapshot({ ...baseSnap, ...patch, ...ctx.freshMeta(nowIso) }, true);
        syncHostSwitchInRepoCaches(targetHost, patch, nowIso);
        ctx.orca.panels.post("v1.snapshot.updated", updatedSnap);
      }
      return { ok: true, message: okMsg(targetValue), ...(updatedSnap ? { snapshot: updatedSnap } : {}) };
    };
    lane.inFlight = true;
    let firstResult: V1ActionResult;
    try {
      firstResult = await executeRemote(value);
      let lastApplied: T | null = firstResult.ok ? value : null, lastResult = firstResult;
      while (lane.pending) {
        const pending = lane.pending; lane.pending = undefined;
        if (lastApplied !== null && isSame(lastApplied, pending.value)) { for (const r of pending.resolves) r(lastResult); continue; }
        const nextRes = await executeRemote(pending.value);
        if (nextRes.ok) lastApplied = pending.value;
        lastResult = nextRes;
        for (const r of pending.resolves) r(nextRes);
      }
    } finally { lane.inFlight = false; }
    return firstResult;
  };

  const resolveLocalRepoSlug = (repoRoot: string | null | undefined): string | null => {
    if (!repoRoot) return null;
    try {
      const root = resolveRepoRoot(repoRoot);
      const originUrl = resolveOriginUrl(root);
      return parseRepoSlugFromUrl(originUrl, resolvePrimaryRepoName(root));
    } catch {
      return null;
    }
  };

  const refreshAndBroadcastHost = async (
    hk: string, repoRootArg: string | null | undefined,
    patchFn?: (snap: V1PanelSnapshot) => { readonly presence?: "online" | "resting"; readonly paused?: boolean; readonly worktreeBadge?: WorktreeBadgeConfig },
    swallowError = false,
  ): Promise<V1PanelSnapshot | undefined> => {
    const p = ctx.snapshots.buildSnapshotForHost({ hostId: hk, ...(repoRootArg !== undefined ? { repoRoot: repoRootArg } : {}), force: true });
    const snapshot = swallowError ? await p.catch(() => undefined) : await p;
    if (snapshot) {
      if (patchFn) syncHostSwitchInRepoCaches(hk, patchFn(snapshot), snapshot.refreshedAt);
      ctx.orca.panels.post("v1.snapshot.updated", snapshot);
    }
    return snapshot;
  };

  const isDelegationCapableSnapshot = (snap: V1PanelSnapshot | null | undefined): boolean =>
    Boolean(
      snap && !snap.cliMissing && !snap.dataStale && !snap.hostError && snap.cliVersion && snap.delegation
      && isValidDelegationRouteState(snap.delegation.presence, snap.delegation.route, Boolean(snap.delegation.activeLease)),
    );

  const ensureRemoteDelegationCapable = async (
    hk: string,
    envName: string,
  ): Promise<{ readonly supported: true; readonly label: string } | { readonly supported: false; readonly label: string; readonly error: string }> => {
    const label = ctx.knownHostEntryByKey.get(hk)?.label ?? envName;
    const liveEntry = ctx.goodHostSnap.get(hk);
    const liveSnap = typeof liveEntry?.liveAt === "number" && ctx.lastSnapshotByHost.get(hk) === liveEntry.snap ? liveEntry.snap : null;
    if (isDelegationCapableSnapshot(liveSnap)) return { supported: true, label };
    const fresh = await ctx.snapshots.buildSnapshotForHost({ hostId: hk, force: true, rememberRepo: false }).catch(() => null);
    if (isDelegationCapableSnapshot(fresh)) return { supported: true, label };
    const ver = fresh?.cliVersion ?? liveSnap?.cliVersion ?? null;
    const error = fresh?.hostError
      ?? `Remote host ${label} CLI is outdated${ver ? ` (v${ver})` : ""} and does not support bounded delegation leases; upgrade remote owlgate CLI to v${PLUGIN_VERSION}.`;
    return { supported: false, label, error };
  };

  const handleGrantDelegationLease = async (req: {
    readonly hostId?: string; readonly repoRoot?: string | null; readonly scopeType?: "repo" | "global";
    readonly forDuration?: string | null; readonly untilClock?: string | null; readonly maxDecisions?: number | null;
    readonly locale?: SupportedLocale;
  } | undefined): Promise<V1DelegationLeaseActionResult> => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId);
    const scopeType = req?.scopeType === "repo" ? "repo" : "global";
    const parsed = parseHostKey(targetHost);

    if (parsed.kind === "local") {
      const loadedPol = scopeType === "repo" && req?.repoRoot
        ? loadPolicy(req.repoRoot)
        : loadPolicy(req?.repoRoot || process.cwd(), { repoPolicyOverride: null });
      if (!loadedPol.ok) return { ok: false, error: loadedPol.error };
      const repoSlug = scopeType === "repo" ? resolveLocalRepoSlug(req?.repoRoot) : null;
      const res = withLocalStore(ctx.deps.v1DbPath, (store) => grantBoundedDelegationLease({
        store, policy: loadedPol.policy, scopeType, repo: repoSlug,
        ...(req?.forDuration ? { forDuration: req.forDuration } : {}),
        ...(req?.untilClock ? { untilClock: req.untilClock } : {}),
        ...(req?.maxDecisions !== undefined ? { maxDecisions: req.maxDecisions } : {}),
        nowMs: ctx.nowFn(),
      }));
      if (!res.ok) return { ok: false, error: res.error };
      const snapshot = await refreshAndBroadcastHost(targetHost, req?.repoRoot, (s) => ({ presence: s.presence }), false);
      return { ok: true, lease: res.lease, message: m.delegation_granted({}, ctx.lo(locale)), ...(snapshot ? { snapshot } : {}) };
    }

    if (!ctx.state.cacheHydrated) await ctx.storage.ensureCacheHydrated();
    await ctx.hosts.ensurePairedHostIdentity(parsed);
    const cap = await ensureRemoteDelegationCapable(targetHost, parsed.envName);
    if (!cap.supported) return { ok: false, error: cap.error };
    const remoteRes = await grantRemoteDelegationLease(parsed.envName, {
      scopeType, repoRoot: req?.repoRoot ?? null, forDuration: req?.forDuration ?? null,
      untilClock: req?.untilClock ?? null, maxDecisions: req?.maxDecisions ?? null,
    }, ctx.hosts.remoteOpsFor(locale));
    if (!remoteRes.ok || !remoteRes.lease) return { ok: false, error: remoteRes.error ?? m.worker_lease_remote_failed({}, ctx.lo(locale)) };
    const snapshot = await refreshAndBroadcastHost(targetHost, req?.repoRoot, (s) => ({ presence: s.presence }), true);
    return { ok: true, lease: remoteRes.lease, message: m.delegation_granted({}, ctx.lo(locale)), ...(snapshot ? { snapshot } : {}) };
  };

  const handleRevokeDelegationLease = async (req: { readonly hostId?: string; readonly repoRoot?: string | null; readonly repoOnly?: boolean; readonly locale?: SupportedLocale } | undefined): Promise<V1ActionResult> => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
    if (parsed.kind === "local") {
      const repoOnly = req?.repoOnly === true;
      const repoSlug = resolveLocalRepoSlug(req?.repoRoot);
      if (repoOnly && !repoSlug) {
        return { ok: false, error: "Repo scope requires an active repository." };
      }
      const loadedPol = repoOnly && req?.repoRoot
        ? loadPolicy(req.repoRoot)
        : loadPolicy(req?.repoRoot || process.cwd(), { repoPolicyOverride: null });
      const store = new SqliteV1Store(ctx.deps.v1DbPath ?? defaultV1DbPath());
      let res: Awaited<ReturnType<typeof returnOnlineDelegation>>;
      try {
        res = await returnOnlineDelegation({
          store,
          policy: loadedPol.ok ? loadedPol.policy : null,
          repo: repoSlug,
          repoOnly,
          nowMs: ctx.nowFn(),
        });
      } finally {
        store.close();
      }
      if (!res.ok) return { ok: false, error: res.error };
      const snapshot = await refreshAndBroadcastHost(targetHost, req?.repoRoot, (s) => ({ presence: s.presence }));
      if (snapshot?.delegation?.presence === "resting") {
        return { ok: false, error: m.delegation_still_resting({ route: snapshot.delegation.route }, ctx.lo(locale)), snapshot };
      }
      return { ok: true, message: m.delegation_revoked({}, ctx.lo(locale)), snapshot: snapshot! };
    }
    if (!ctx.state.cacheHydrated) await ctx.storage.ensureCacheHydrated();
    await ctx.hosts.ensurePairedHostIdentity(parsed);
    if (req?.repoOnly && !req?.repoRoot) {
      return { ok: false, error: "Repo scope requires an active repository." };
    }
    const res = await revokeRemoteDelegationLease(parsed.envName, req?.repoOnly ? (req?.repoRoot ?? null) : null, ctx.hosts.remoteOpsFor(locale));
    if (!res.ok) return { ok: false, error: res.error ?? m.delegation_revoke_failed({}, ctx.lo(locale)) };
    const snapshot = await refreshAndBroadcastHost(targetHost, req?.repoRoot, (s) => ({ presence: s.presence }), true);
    if (snapshot?.delegation?.presence === "resting") {
      return { ok: false, error: m.delegation_still_resting({ route: snapshot.delegation.route }, ctx.lo(locale)), snapshot };
    }
    return { ok: true, message: m.delegation_revoked({}, ctx.lo(locale)), ...(snapshot ? { snapshot } : {}) };
  };

  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly scopeType?: "repo" | "global"; readonly forDuration?: string | null; readonly untilClock?: string | null; readonly maxDecisions?: number | null; readonly locale?: SupportedLocale }, V1DelegationLeaseActionResult>("v1.delegation.grantLease", (req) => handleGrantDelegationLease(req));
  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly repoOnly?: boolean; readonly locale?: SupportedLocale }, V1ActionResult>("v1.delegation.revokeLease", (req) => handleRevokeDelegationLease(req));
  ctx.on<{ readonly hostId?: string; readonly script?: string | null; readonly timezone?: string | null; readonly quietWindow?: PolicyDelegationQuietWindowView | null; readonly locale?: SupportedLocale }, V1DelegationTestScriptResponse>("v1.delegation.testScript", async (req) => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
    if (parsed.kind === "local") {
      const loaded = loadPolicy(process.cwd(), { repoPolicyOverride: null });
      const cfg = loaded.ok ? resolveDelegationConfig(loaded.policy) : null;
      const scriptPath = req?.script?.trim() || cfg?.script;
      if (!scriptPath) return { ok: false, error: m.worker_script_missing({}, ctx.lo(locale)) };
      const tz = req?.timezone?.trim() || cfg?.quiet_window?.timezone || DEFAULT_DELEGATION_TIMEZONE;
      const quietWindow = req?.quietWindow !== undefined
        ? (req.quietWindow ? { ...req.quietWindow, timezone: req.quietWindow.timezone.trim() || tz } : null)
        : (cfg?.quiet_window ?? null);
      const res = await runDelegationScriptProbe({ script: scriptPath, timezone: tz, quietWindow, bypassCache: true });
      return { script: scriptPath, ...res };
    }
    if (!ctx.state.cacheHydrated) await ctx.storage.ensureCacheHydrated();
    await ctx.hosts.ensurePairedHostIdentity(parsed);
    return testRemoteDelegationScript(parsed.envName, req?.script, ctx.hosts.remoteOpsFor(locale), req?.timezone, req?.quietWindow);
  });
  ctx.on<{ readonly hostId?: string; readonly caseId: string; readonly action: "accept" | "rollback"; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1ActionResult>("v1.delegation.reviewDecision", async (req) => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
    if (!req?.caseId?.trim()) return { ok: false, error: m.worker_decision_missing_id({}, ctx.lo(locale)) };
    const action = req.action === "rollback" ? "rollback" : "accept";
    if (parsed.kind === "local") {
      const reviewRes = executeDecideReview({
        caseId: req.caseId, accept: action === "accept", rollback: action === "rollback",
        ...(ctx.deps.v1DbPath ? { v1DbPath: ctx.deps.v1DbPath } : {}),
      });
      const snapshot = await ctx.snapshots.buildSnapshotForHost({ hostId: targetHost, ...(req.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true });
      ctx.orca.panels.post("v1.snapshot.updated", snapshot);
      const data = reviewRes.ok ? reviewRes.data : null;
      if (data?.["alreadyRolledBack"] === true || data?.["manualRequired"] === true || (action === "rollback" && data?.["executed"] === false) || (reviewRes.ok && reviewRes.exitCode === 0 && (action === "accept" || data?.["executed"] === true))) {
        const formatted = formatDecisionReviewOutcome(req.caseId, action, data, locale);
        if (formatted) return { ...formatted, snapshot };
      }
      if (reviewRes.ok && reviewRes.exitCode === 0) return { ok: true, message: m.worker_decision_updated({}, ctx.lo(locale)), snapshot };
      return { ok: false, error: (!reviewRes.ok ? reviewRes.message : reviewRes.plainText.trim()) || m.delegation_review_failed({}, ctx.lo(locale)), snapshot };
    }
    if (!ctx.state.cacheHydrated) await ctx.storage.ensureCacheHydrated();
    await ctx.hosts.ensurePairedHostIdentity(parsed);
    const res = await reviewRemoteDelegationDecision(parsed.envName, req.caseId, action, ctx.hosts.remoteOpsFor(locale));
    const snapshot = await ctx.snapshots.buildSnapshotForHost({ hostId: targetHost, ...(req.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true }).catch(() => undefined);
    if (snapshot) ctx.orca.panels.post("v1.snapshot.updated", snapshot);
    return res.ok ? { ok: true, ...(res.message ? { message: res.message } : {}), ...(snapshot ? { snapshot } : {}) } : { ok: false, error: res.error ?? m.delegation_review_failed({}, ctx.lo(locale)), ...(snapshot ? { snapshot } : {}) };
  });

  ctx.on<{ readonly hostId?: string; readonly paused: boolean; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1ActionResult>("v1.pause.set", async (req) => {
    const locale = ctx.reqLocale(req), paused = Boolean(req?.paused);
    const targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
    const okMsg = (p: boolean) => (p ? m.worker_pause_on({}, ctx.lo(locale)) : m.worker_pause_off({}, ctx.lo(locale)));
    if (parsed.kind === "local") {
      withLocalStore(ctx.deps.v1DbPath, (store) => store.setSetting("paused", paused ? "1" : "0"));
      const snapshot = await refreshAndBroadcastHost(targetHost, req?.repoRoot, () => ({ paused }));
      return { ok: true, message: okMsg(paused), ...(snapshot ? { snapshot } : {}) };
    }
    return runCoalescedRemoteSwitch(
      targetHost, parsed, paused, req?.repoRoot, ctx.pauseWriteLanes, (a, b) => a === b,
      (p) => ({ paused: p }), (env, p) => setRemotePaused(env, p, ctx.hosts.remoteOpsFor(locale)),
      m.notice_pause_failed({}, ctx.lo(locale)), okMsg,
    );
  });

  ctx.on<{ readonly hostId?: string; readonly enabled?: boolean; readonly style?: WorktreeBadgeStyle; readonly repoRoot?: string | null; readonly locale?: SupportedLocale }, V1ActionResult>("v1.worktreeBadge.set", async (req) => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId);
    const parsed = parseHostKey(targetHost);
    const curCfg = (ctx.lastSnapshotByHost.get(targetHost) ?? ctx.goodHostSnap.get(targetHost)?.snap)?.worktreeBadge ?? { enabled: true, style: "emoji" as const };
    const nextCfg: WorktreeBadgeConfig = {
      enabled: typeof req?.enabled === "boolean" ? req.enabled : curCfg.enabled,
      style: isWorktreeBadgeStyle(req?.style) ? req.style : curCfg.style,
    };
    const okMsg = (cfg: WorktreeBadgeConfig) => (req?.style !== undefined && req?.enabled === undefined ? m.notice_badge_style_updated({}, ctx.lo(locale)) : cfg.enabled ? m.notice_badge_enabled({}, ctx.lo(locale)) : m.notice_badge_disabled({}, ctx.lo(locale)));
    if (parsed.kind === "local") {
      const store = new SqliteV1Store(ctx.deps.v1DbPath ?? defaultV1DbPath());
      let saved: WorktreeBadgeConfig;
      try {
        const prev = loadWorktreeBadgeConfig(store);
        saved = saveWorktreeBadgeConfig(store, nextCfg);
        const localOrca = new OrcaCliPort();
        if (!saved.enabled) await reconcileWorktreeBadges(store, localOrca, { forceClearAll: true }).catch(() => {});
        else if (saved.style !== prev.style) await refreshActiveWorktreeBadgesForStyle(store, localOrca, saved.style).catch(() => {});
      } finally { store.close(); }
      const snapshot = await ctx.snapshots.buildSnapshotForHost({ hostId: targetHost, ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}), force: true });
      syncHostSwitchInRepoCaches(targetHost, { worktreeBadge: saved }, snapshot.refreshedAt);
      ctx.orca.panels.post("v1.snapshot.updated", snapshot);
      return { ok: true, message: okMsg(saved), snapshot };
    }
    return runCoalescedRemoteSwitch(
      targetHost, parsed, nextCfg, req?.repoRoot, ctx.badgeWriteLanes,
      (a, b) => a.enabled === b.enabled && a.style === b.style,
      (cfg) => ({ worktreeBadge: cfg }),
      (env, cfg) => setRemoteWorktreeBadge(env, cfg, ctx.hosts.effectiveRemoteOps),
      m.notice_badge_failed({}, ctx.lo(locale)), okMsg,
    );
  });
}
