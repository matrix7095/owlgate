import { loadPolicy } from "../../../adapters/fs/policy.js";
import { parseRepoSlugFromUrl, resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot } from "../../../adapters/git/index.js";
import { OrcaCliPort } from "../../../adapters/orca-cli/index.js";
import { runDelegationScriptProbe } from "../../../adapters/probe/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { isValidDelegationRouteState, resolveDelegationConfig } from "../../../kernel/delegation.js";
import { isWorktreeBadgeStyle, type WorktreeBadgeConfig, type WorktreeBadgeStyle } from "../../../kernel/worktree-badge.js";
import { executeDecideReview } from "../../shared/delegation-ops.js";
import { grantBoundedDelegationLease, revokeBoundedDelegationLeases } from "../../shared/delegation-state.js";
import {
  loadWorktreeBadgeConfig, reconcileWorktreeBadges, refreshActiveWorktreeBadgesForStyle, saveWorktreeBadgeConfig,
} from "../../shared/worktree-badge-service.js";
import { parseHostKey, toHostKey } from "../host-key.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import { PLUGIN_VERSION } from "../orca-env.js";
import {
  defaultRunRemote, formatDecisionReviewOutcome, grantRemoteDelegationLease, reviewRemoteDelegationDecision,
  revokeRemoteDelegationLease, setRemotePaused, setRemoteWorktreeBadge, testRemoteDelegationScript,
} from "../remote-host-service.js";
import type {
  V1ActionResult, V1DelegationLeaseActionResult, V1DelegationTestScriptResponse, V1PanelSnapshot,
} from "../v1-panel-service.js";
import type { SwitchWriteLane, WorkerContext } from "./types.js";
import { errText, withLocalStore } from "./utils.js";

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

  const resolveLocalRepoSlug = (repoRoot: string | null | undefined, verifiedOnly = false): string | null => {
    if (!repoRoot) return null;
    try {
      const root = resolveRepoRoot(repoRoot);
      const originUrl = resolveOriginUrl(root);
      if (verifiedOnly && !originUrl) return null;
      const slug = parseRepoSlugFromUrl(originUrl, resolvePrimaryRepoName(root));
      return !verifiedOnly || (/^[^/\s]+\/[^/\s]+$/.test(slug) && !/^local\//i.test(slug)) ? slug : null;
    } catch {
      return null;
    }
  };

  const refreshAndBroadcastHost = async (
    hk: string, repoRootArg: string | null | undefined,
    patchFn?: (snap: V1PanelSnapshot) => { readonly presence?: "online" | "resting"; readonly paused?: boolean; readonly worktreeBadge?: WorktreeBadgeConfig },
    swallowError = false,
    rememberRepo = true,
  ): Promise<V1PanelSnapshot | undefined> => {
    const p = ctx.snapshots.buildSnapshotForHost({ hostId: hk, ...(repoRootArg !== undefined ? { repoRoot: repoRootArg } : {}), force: true, rememberRepo });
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
    readonly syncRemoteHosts?: boolean; readonly locale?: SupportedLocale;
  } | undefined): Promise<V1DelegationLeaseActionResult> => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId);
    const scopeType = req?.scopeType === "repo" ? "repo" : "global";
    const skippedHosts: Array<{ readonly hostId: string; readonly label: string; readonly reason: string }> = [];

    const grantOneHost = async (hk: string, sType: "repo" | "global", repoRootArg: string | null | undefined, rememberRepo = true) => {
      const p = parseHostKey(hk);
      if (p.kind === "local") {
        const loadedPol = repoRootArg ? loadPolicy(repoRootArg) : loadPolicy(process.cwd(), { repoPolicyOverride: null });
        if (!loadedPol.ok) return { ok: false as const, error: loadedPol.error };
        const repoSlug = sType === "repo" ? resolveLocalRepoSlug(repoRootArg) : null;
        const res = withLocalStore(ctx.deps.v1DbPath, (store) => grantBoundedDelegationLease({
          store, policy: loadedPol.policy, scopeType: sType, repo: repoSlug,
          ...(req?.forDuration ? { forDuration: req.forDuration } : {}),
          ...(req?.untilClock ? { untilClock: req.untilClock } : {}),
          ...(req?.maxDecisions !== undefined ? { maxDecisions: req.maxDecisions } : {}),
          nowMs: ctx.nowFn(),
        }));
        if (!res.ok) return { ok: false as const, error: res.error };
        const snapshot = await refreshAndBroadcastHost(hk, repoRootArg, (s) => ({ presence: s.presence }), false, rememberRepo);
        return { ok: true as const, lease: res.lease, snapshot: snapshot! };
      }
      if (!ctx.state.cacheHydrated) await ctx.storage.ensureCacheHydrated();
      await ctx.hosts.ensurePairedHostIdentity(p);
      const cap = await ensureRemoteDelegationCapable(hk, p.envName);
      if (!cap.supported) return { ok: false as const, error: cap.error };
      const remoteRes = await grantRemoteDelegationLease(p.envName, {
        scopeType: sType, repoRoot: repoRootArg ?? null, forDuration: req?.forDuration ?? null,
        untilClock: req?.untilClock ?? null, maxDecisions: req?.maxDecisions ?? null,
      }, ctx.hosts.remoteOpsFor(locale));
      if (!remoteRes.ok || !remoteRes.lease) return { ok: false as const, error: remoteRes.error ?? m.worker_lease_remote_failed({}, ctx.lo(locale)) };
      const snapshot = await refreshAndBroadcastHost(hk, repoRootArg, (s) => ({ presence: s.presence }), true, rememberRepo);
      return { ok: true as const, lease: remoteRes.lease, ...(snapshot ? { snapshot } : {}) };
    };

    const primary = await grantOneHost(targetHost, scopeType, req?.repoRoot);
    if (!primary.ok) return { ok: false, error: primary.error, ...(skippedHosts.length > 0 ? { skippedHosts } : {}) };

    if (req?.syncRemoteHosts) {
      const discoveredHosts = await ctx.hosts.discoverHostEntries(false).catch(() => []);
      const isVerifiedOriginSlug = (s: unknown): s is string => typeof s === "string" && /^[^/\s]+\/[^/\s]+$/.test(s.trim()) && !/^local\//i.test(s.trim());
      const normalizeSlug = (s: string): string => s.trim().toLowerCase();
      const resolveRemoteOriginSlug = async (envName: string, repoPath: string): Promise<string | null> => {
        const stRes = await defaultRunRemote(ctx.hosts.effectiveRemoteOps)(envName, ["status", "--repo-root", repoPath]).catch(() => null);
        const data = stRes?.ok ? stRes.output?.data : null;
        if (!data) return null;
        if ("verifiedOriginRepo" in data) return isVerifiedOriginSlug(data["verifiedOriginRepo"]) ? data["verifiedOriginRepo"].trim() : null;
        return isVerifiedOriginSlug(data["repo"]) ? data["repo"].trim() : null;
      };
      const resolvePrimaryRepoSlug = async (): Promise<string | null> => {
        if (scopeType !== "repo") return null;
        const parsedPrimary = parseHostKey(targetHost);
        if (parsedPrimary.kind === "local") return resolveLocalRepoSlug(req.repoRoot, true);
        if (req.repoRoot) { const liveSlug = await resolveRemoteOriginSlug(parsedPrimary.envName, req.repoRoot); if (liveSlug) return liveSlug; }
        return isVerifiedOriginSlug(primary.lease?.repo) ? primary.lease!.repo!.trim() : null;
      };
      const primaryRepoSlug = await resolvePrimaryRepoSlug();
      const seenRemoteLower = new Set<string>([toHostKey(targetHost).toLowerCase()]);
      const allRemoteHostIds: string[] = [];
      for (const rawHk of [
        ...discoveredHosts.map((h) => toHostKey(h.hostId)),
        ...Array.from(ctx.knownHostEntryByKey.keys()).map((k) => toHostKey(k)),
        ...Array.from(ctx.discoveredEnvNames).map((n) => toHostKey(`env:${n}`)),
      ]) {
        const low = rawHk.toLowerCase();
        if (seenRemoteLower.has(low) || parseHostKey(rawHk).kind !== "paired") continue;
        seenRemoteLower.add(low);
        allRemoteHostIds.push(rawHk);
      }
      const syncOneRemote = async (remoteHk: string) => {
        const parsedRemote = parseHostKey(remoteHk);
        const lbl = ctx.knownHostEntryByKey.get(remoteHk)?.label ?? remoteHk.replace(/^env:/, "");
        let remoteRepoRoot: string | null = null;
        if (scopeType === "repo") {
          if (!primaryRepoSlug) return { hostId: remoteHk, label: lbl, reason: m.worker_lease_no_slug({}, ctx.lo(locale)) };
          if (parsedRemote.kind === "paired") {
            if (!ctx.state.cacheHydrated) await ctx.storage.ensureCacheHydrated();
            await ctx.hosts.ensurePairedHostIdentity(parsedRemote);
            const cap = await ensureRemoteDelegationCapable(remoteHk, parsedRemote.envName);
            if (!cap.supported) return { hostId: remoteHk, label: lbl, reason: cap.error };
          }
          const existingSnap = ctx.lastSnapshotByHost.get(remoteHk) ?? ctx.goodHostSnap.get(remoteHk)?.snap ?? null;
          let remoteRepos = existingSnap?.repos ?? [];
          if (remoteRepos.length === 0 && parsedRemote.kind === "paired") {
            remoteRepos = (await ctx.hosts.effectiveRemoteOps.listRepos?.(parsedRemote.envName).catch(() => []) ?? []).map((r) => ({ path: r.path, name: r.name }));
          }
          const matches: string[] = [];
          if (parsedRemote.kind === "paired") {
            await ctx.hosts.ensurePairedHostIdentity(parsedRemote);
            const wantSlug = normalizeSlug(primaryRepoSlug);
            for (const r of remoteRepos) {
              const slug = await resolveRemoteOriginSlug(parsedRemote.envName, r.path);
              if (slug && normalizeSlug(slug) === wantSlug) matches.push(r.path);
            }
          }
          if (matches.length !== 1) {
            const detail = matches.length === 0
              ? m.worker_lease_remote_missing_repo({ label: lbl, slug: primaryRepoSlug }, ctx.lo(locale))
              : m.worker_lease_remote_ambiguous({ label: lbl, slug: primaryRepoSlug }, ctx.lo(locale));
            return { hostId: remoteHk, label: lbl, reason: detail };
          }
          remoteRepoRoot = matches[0]!;
        }
        const synced = await grantOneHost(remoteHk, scopeType, scopeType === "repo" ? remoteRepoRoot : null, false);
        return synced.ok ? null : { hostId: remoteHk, label: lbl, reason: synced.error };
      };
      const remoteSkips = await Promise.all(
        allRemoteHostIds.map((remoteHk) => syncOneRemote(remoteHk).catch((err) => ({
          hostId: remoteHk, label: ctx.knownHostEntryByKey.get(remoteHk)?.label ?? remoteHk.replace(/^env:/, ""), reason: errText(err),
        }))),
      );
      for (const skipped of remoteSkips) if (skipped) skippedHosts.push(skipped);
    }

    const sep = locale === "zh-CN" ? "、" : ", ";
    return {
      ok: true, lease: primary.lease,
      message: skippedHosts.length > 0
        ? m.delegation_granted_with_skips({ count: skippedHosts.length, hosts: skippedHosts.map((s) => s.label).join(sep) }, ctx.lo(locale))
        : m.delegation_granted({}, ctx.lo(locale)),
      ...(primary.snapshot ? { snapshot: primary.snapshot } : {}),
      ...(skippedHosts.length > 0 ? { skippedHosts } : {}),
    };
  };

  const handleRevokeDelegationLease = async (req: { readonly hostId?: string; readonly repoRoot?: string | null; readonly repoOnly?: boolean; readonly locale?: SupportedLocale } | undefined): Promise<V1ActionResult> => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
    if (parsed.kind === "local") {
      const repoSlug = req?.repoOnly ? resolveLocalRepoSlug(req?.repoRoot) : null;
      withLocalStore(ctx.deps.v1DbPath, (store) => revokeBoundedDelegationLeases(store, repoSlug, ctx.nowFn()));
      const snapshot = await refreshAndBroadcastHost(targetHost, req?.repoRoot, (s) => ({ presence: s.presence }));
      return { ok: true, message: m.delegation_revoked({}, ctx.lo(locale)), snapshot: snapshot! };
    }
    if (!ctx.state.cacheHydrated) await ctx.storage.ensureCacheHydrated();
    await ctx.hosts.ensurePairedHostIdentity(parsed);
    const res = await revokeRemoteDelegationLease(parsed.envName, req?.repoOnly ? (req?.repoRoot ?? null) : null, ctx.hosts.remoteOpsFor(locale));
    if (!res.ok) return { ok: false, error: res.error ?? m.delegation_revoke_failed({}, ctx.lo(locale)) };
    const snapshot = await refreshAndBroadcastHost(targetHost, req?.repoRoot, (s) => ({ presence: s.presence }), true);
    return { ok: true, message: m.delegation_revoked({}, ctx.lo(locale)), ...(snapshot ? { snapshot } : {}) };
  };

  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly scopeType?: "repo" | "global"; readonly forDuration?: string | null; readonly untilClock?: string | null; readonly maxDecisions?: number | null; readonly syncRemoteHosts?: boolean; readonly locale?: SupportedLocale }, V1DelegationLeaseActionResult>("v1.delegation.grantLease", (req) => handleGrantDelegationLease(req));
  ctx.on<{ readonly hostId?: string; readonly repoRoot?: string | null; readonly repoOnly?: boolean; readonly locale?: SupportedLocale }, V1ActionResult>("v1.delegation.revokeLease", (req) => handleRevokeDelegationLease(req));
  ctx.on<{ readonly hostId?: string; readonly script?: string | null; readonly timezone?: string | null; readonly locale?: SupportedLocale }, V1DelegationTestScriptResponse>("v1.delegation.testScript", async (req) => {
    const locale = ctx.reqLocale(req);
    const targetHost = ctx.resolveTargetHost(req?.hostId), parsed = parseHostKey(targetHost);
    if (parsed.kind === "local") {
      const loaded = loadPolicy(process.cwd(), { repoPolicyOverride: null });
      const cfg = loaded.ok ? resolveDelegationConfig(loaded.policy) : null;
      const scriptPath = req?.script?.trim() || cfg?.script;
      if (!scriptPath) return { ok: false, error: m.worker_script_missing({}, ctx.lo(locale)) };
      const res = await runDelegationScriptProbe({ script: scriptPath, timezone: req?.timezone?.trim() || cfg?.quiet_window?.timezone || "Asia/Shanghai", bypassCache: true });
      return { script: scriptPath, ...res };
    }
    if (!ctx.state.cacheHydrated) await ctx.storage.ensureCacheHydrated();
    await ctx.hosts.ensurePairedHostIdentity(parsed);
    return testRemoteDelegationScript(parsed.envName, req?.script, ctx.hosts.remoteOpsFor(locale));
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
