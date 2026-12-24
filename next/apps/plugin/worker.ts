import { existsSync } from "node:fs";
import type { OrcaWorkerApi } from "orca/worker";
import { copyToSystemClipboard } from "../../adapters/clipboard.js";
import { fetchLatestReleaseTag } from "../../adapters/forge/latest-tag.js";
import { ensureLocalCliAutoInstalled, repairStaleManagedLocalCliShim } from "../../adapters/fs/cli-shim.js";
import { stopStatusWatch } from "../../adapters/host-status/client.js";
import { type InstalledOwlGatePlugin, inspectLocalOwlGatePluginAsync, type PluginUpdateOutcome, updateLocalOwlGatePluginAsync } from "../../adapters/orca-cli/plugin.js";
import { clearDelegationProbeCache } from "../../adapters/probe/index.js";
import { defaultV1DbPath } from "../../adapters/sqlite/store.js";
import { compact } from "../../kernel/compact.js";
import type { OrcaAgentQuotaSnapshot } from "../../ports/orca.js";
import { clearSyncTerminals } from "./hosts/connections.js";
import { discoverOrcaCliHostsAsync } from "./hosts/discovery.js";
import { activateSyncTerminals } from "./hosts/lifetime.js";
import type { LocalAgent } from "./hosts/local/client.js";
import { listInstalledOrcaAgentsAsync, listModelsViaOrca, type ModelCatalog } from "./hosts/models.js";
import type { RemoteHostOps } from "./hosts/paired/access.js";
import type { CliHostsRes } from "./hosts/types.js";
import { PolicyEditor } from "./policy/editor.js";
import { agentsInWorktree, PolicyTests } from "./policy/tests.js";
import { SnapshotBoard } from "./snapshots/board.js";
import { BackoffTable } from "./snapshots/fallback.js";
import { LiveUpdates } from "./snapshots/live-updates.js";
import { SnapshotReader } from "./snapshots/reader.js";
import { StatusBar } from "./status-bar/widget.js";
import { isEnvCliAutoUpdateDisabled } from "./updates/breaker.js";
import { CliUpdater } from "./updates/cli-updater.js";
import { PluginUpdater } from "./updates/plugin-updater.js";
import { ShimRepair, type ShimRepaired } from "./updates/shim-repair.js";
import { UpdateState } from "./updates/state.js";
import { DiagnosticsLog } from "./worker/diagnostics-log.js";
import { DiagnosticsReport } from "./worker/diagnostics-report.js";
import { HostGuidance } from "./worker/guidance.js";
import { HostClients } from "./worker/host-clients.js";
import { HostDirectory } from "./worker/host-directory.js";
import { LiveTerminals } from "./worker/live-terminals.js";
import { LocalAgents } from "./worker/local-agents.js";
import { ModelCatalogs } from "./worker/model-catalogs.js";
import { type JumpByCli, Navigator } from "./worker/navigator.js";
import { OrcaEvents } from "./worker/orca-events.js";
import { PersistQueue } from "./worker/persist-queue.js";
import { PolicyCache } from "./worker/policy-cache.js";
import { Presence } from "./worker/presence.js";
import { HostQuotas } from "./worker/quotas.js";
import { answerPanel } from "./worker/requests.js";
import { WorkerSession } from "./worker/session.js";
import { SnapshotCache } from "./worker/snapshot-cache.js";
import { snapshotHostStorageKey, STORAGE } from "./worker/storage-keys.js";
import { watchTools } from "./worker/tool-hook.js";
import { WorkspaceIndex } from "./worker/workspace-index.js";
import { WorkspaceLocator } from "./worker/workspace-locator.js";

export { mergeGlobalIntoRepoPolicy } from "./policy/after-change.js";
export { mergeModelCatalogWithCache } from "./worker/model-catalogs.js";

/** All that leaves this process. A test replaces what it must not do. The `auto…` fields are on in the released plugin. */
export interface PluginWorkerDeps {
  readonly v1DbPath?: string; readonly exportLogsDir?: string; readonly env?: Readonly<Record<string, string | undefined>>; readonly now?: () => number; readonly agentDebounceMs?: number; readonly existsSync?: (path: string) => boolean;
  readonly discoverHosts?: (options?: { readonly force?: boolean }) => Promise<CliHostsRes>; readonly listModels?: (environment: string | null) => Promise<ModelCatalog>;
  readonly listRateLimits?: () => Promise<readonly OrcaAgentQuotaSnapshot[]>; readonly listInstalledAgents?: () => Promise<readonly LocalAgent[]>;
  readonly remoteOps?: RemoteHostOps; readonly jumpPairedEnv?: JumpByCli; readonly copyToClipboard?: (text: string) => Promise<boolean>;
  readonly installLocalCli?: () => { readonly installedPath: string | null; readonly created: boolean; readonly preserved?: boolean; readonly error?: string }; readonly repairLocalCliShim?: () => ShimRepaired;
  readonly inspectLocalPlugin?: () => Promise<InstalledOwlGatePlugin | null>; readonly updateLocalPlugin?: (pluginKey: string) => Promise<PluginUpdateOutcome>;
  readonly fetchLatestReleaseTag?: () => Promise<{ readonly ok: boolean; readonly tag?: string; readonly error?: string }>;
  readonly autoRepairLocalCliShim?: boolean; readonly autoSyncCli?: boolean; readonly autoCheckLatestRelease?: boolean;
}

/** What the released plugin uses where nothing else is given. */
const OUTSIDE = {
  env: process.env, now: () => Date.now(), existsSync, discoverHosts: (options?: { readonly force?: boolean }) => discoverOrcaCliHostsAsync(undefined, options), listInstalledAgents: () => listInstalledOrcaAgentsAsync(), copyToClipboard: (text: string) => copyToSystemClipboard(text),
  installLocalCli: () => ensureLocalCliAutoInstalled(), inspectLocalPlugin: () => inspectLocalOwlGatePluginAsync(), updateLocalPlugin: (key: string) => updateLocalOwlGatePluginAsync(key), fetchLatestReleaseTag: () => fetchLatestReleaseTag(),
} satisfies PluginWorkerDeps;

const running = new Set<() => Promise<void>>();

/** Builds the parts of the worker and connects them. What a part needs is listed here, and nothing else reaches it. */
export function createPluginWorker(given: PluginWorkerDeps = {}): (orca: OrcaWorkerApi) => void {
  const deps = { ...OUTSIDE, ...given };
  return (orca) => {
    activateSyncTerminals();
    const { v1DbPath, now, env } = deps, { storage } = orca;

    // What the worker remembers.
    const session = new WorkerSession(storage), log = new DiagnosticsLog(orca, now), backoff = new BackoffTable(now);
    let stored: Promise<void> | undefined;
    const whenRead = () => stored ??= readStored();
    const queue = new PersistQueue(storage, whenRead, (key, bytes, message) => {
      const size = bytes === null ? "" : ` bytes=${bytes}`;
      log.add({ level: "warn", event: "storage.persist.error", detail: `key=${key}${size} err=${message}` });
      orca.log(`[owlgate] storage.set failed key=${key}${size}: ${message}`);
    });
    const snapshots = new SnapshotCache(queue, now, (hostId) => log.add({ level: "warn", event: "storage.persist.skipped", hostId, detail: `key=${snapshotHostStorageKey(hostId)} reason=exceeds_byte_budget` }));
    const policies = new PolicyCache(queue, now), index = new WorkspaceIndex(() => queue.add(STORAGE.wtIndex, () => index.toStored())), updates = new UpdateState(storage, now, isEnvCliAutoUpdateDisabled(env));
    const readStored = async () => {
      const read = (key: string) => storage.get(key).catch(() => null), [modelRows, policyRows, guidanceRows, indexRows] = await Promise.all([read(STORAGE.model), read(STORAGE.scopedPolicy), read(STORAGE.guidance), read(STORAGE.wtIndex), snapshots.readStored(storage), updates.readSwitch(), updates.readLatest()]);
      models.readStored(modelRows);
      policies.readStored(policyRows);
      guidance.readStored(guidanceRows);
      index.readStored(indexRows);
    };

    // The hosts, and what they answer.
    const directory = new HostDirectory(deps.discoverHosts);
    const listModels = deps.listModels ?? ((envName) => listModelsViaOrca(envName, undefined, undefined, { hostApi: orca.host, envId: envName && directory.envId(envName), runtimeId: envName && directory.runtimeId(envName) }));
    const models = new ModelCatalogs({ queue, log, now, ask: async (envName) => {
      if (envName) await directory.needIds(envName);
      return listModels(envName);
    } });
    const agents = new LocalAgents(models, now, deps.listInstalledAgents);
    const clients: HostClients = new HostClients({
      orca, session, directory, index, snapshots, backoff, log, given: deps.remoteOps,
      local: {
        now, v1DbPath, listAgents: (question) => agents.list(question), listRateLimits: deps.listRateLimits, installCli: deps.installLocalCli, shownGuidance: () => guidance.shown("local"),
        policyTest: (repoRoot) => ({
          ...compact({ availableModels: models.complete("local") }), listModels: () => models.ask("local"), listWorktreeAgents: () => agentsInWorktree(orca, index, repoRoot),
          listRateLimits: async () => (await quotas.list({ hostId: "local", force: false, cachedOnly: false })).agents,
        }),
      },
    });
    const tests: PolicyTests = new PolicyTests(now, async (hostId, repoRoot) => (await clients.for(hostId)).testPolicy(repoRoot));
    const quotas: HostQuotas = new HostQuotas(now, clients, tests), guidance: HostGuidance = new HostGuidance({ queue, now, whenRead, clients });
    const locator = new WorkspaceLocator({ orca, session, directory, index, log, whenRead, listWorktrees: (envName, force) => clients.worktrees(envName, force), exists: deps.existsSync });

    // The state that the panel shows, and the changes that the owner makes.
    const board = new SnapshotBoard({ orca, session, snapshots, policies, directory, updates, log, now, modelsOf: (hostId) => models.summary(hostId), isPolicyWriting: (...place) => editor.isWriting(...place) });
    const reader = new SnapshotReader({
      orca, session, directory, locator, snapshots, policies, board, backoff, log, now, v1DbPath, whenRead, remoteOps: () => clients.remoteOps(), isPolicyWriting: (...place) => editor.isWriting(...place),
      readPolicy: async (hostId, repoRoot) => {
        const { ok, policy } = await (await clients.for(hostId)).showPolicy("repo", repoRoot);
        return ok ? policy : null;
      },
    });
    const editor: PolicyEditor = new PolicyEditor({ session, locator, clients, reader, board, snapshots, policies, tests, log, now });
    const live = new LiveUpdates({ orca, session, board, reader, now }), statusBar = new StatusBar({ orca, session, snapshots, live, now }), presence = new Presence({ session, directory, snapshots, board, reader, clients, now });
    const cli = new CliUpdater({ session, updates, clients, reader, board, log, now }), shim = new ShimRepair({ session, updates, reader, board, log, repair: deps.repairLocalCliShim ?? (deps.autoRepairLocalCliShim ? repairStaleManagedLocalCliShim : null) });
    const plugin = new PluginUpdater({ session, updates, reader, board, log, now, fetchTag: deps.fetchLatestReleaseTag, inspect: deps.inspectLocalPlugin, update: deps.updateLocalPlugin });

    session.onHostChange(stopStatusWatch);
    reader.onForce((hostId) => tests.forget(hostId));
    board.onChange((snap) => statusBar.draw(snap));
    reader.onFresh(({ snap, isReachable }) => {
      if (snap.hostId === "local") void shim.consider(snap).catch(() => {});
      else if (deps.autoSyncCli) cli.consider(snap, isReachable);
    });

    // What Orca and the panel send.
    const disposables: Array<{ dispose(): void }> = [], track = (given: unknown) => { if (isDisposable(given)) disposables.push(given); };
    const terminals = new LiveTerminals(), events = new OrcaEvents({ orca, session, index, locator, terminals, snapshots, reader, live, log, now, agentWaitMs: deps.agentDebounceMs });
    const navigator = new Navigator({ orca, session, locator, terminals, clients, reader, board, log, now, jumpByCli: deps.jumpPairedEnv }), report = new DiagnosticsReport({ log, snapshots, backoff, copy: deps.copyToClipboard, logsDir: deps.exportLogsDir });
    watchTools({ orca, session, index, log, v1DbPath }, track);
    events.listen(track);
    answerPanel(orca, {
      session, locator, reader, statusBar, editor, presence, models, quotas, guidance, tests, navigator, report, log, now, ledgerFile: v1DbPath ?? defaultV1DbPath(),
      ping: { clients, snapshots, board, backoff, log, now }, updates: { state: updates, cli, shim, plugin, board, reader, syncsHosts: deps.autoSyncCli === true }, whenRead,
    });

    running.add(async () => {
      for (const part of [live, events, statusBar]) part.stop();
      clearDelegationProbeCache();
      for (const disposable of disposables.reverse()) try { disposable.dispose(); } catch {}
      await Promise.all([log.flush(), queue.flush()]);
      session.isDisposed = true;
      queue.close();
    });

    // The first reads. Nothing waits for them, and each failure shows itself at the next request.
    const whenShown = session.readStored(), inBackground = (work: () => Promise<void>) => void work().catch((err: unknown) => log.add({ level: "warn", event: "worker.start", hostId: "local", detail: err instanceof Error ? err.message : String(err) }));
    void locator.refresh();
    inBackground(async () => {
      await whenRead();
      if (session.isDisposed) return;
      const hosts = await directory.discover();
      if (session.isDisposed) return;
      void locator.warm(hosts);
      if (deps.autoSyncCli) await cli.checkAll(hosts);
    });
    inBackground(async () => {
      await updates.readSwitch();
      await shim.run();
    });
    if (deps.autoCheckLatestRelease) inBackground(async () => {
      await whenRead();
      if (!session.isDisposed) await plugin.checkAtStart();
    });
    if (orca.host.has?.("statusBar.update")) inBackground(async () => {
      await Promise.all([whenShown, whenRead()]);
      if (session.isDisposed) return;
      statusBar.draw();
      if (session.activeHost === "local") await reader.read({ maxAgeMs: 1_500 }).catch(() => {});
    });
  };
}
const isDisposable = (given: unknown): given is { dispose(): void } => typeof given === "object" && given !== null && "dispose" in given && typeof given.dispose === "function";

export async function deactivate(): Promise<void> {
  const stops = [...running];
  running.clear();
  await Promise.allSettled(stops.map((stop) => stop()));
  await clearSyncTerminals({ deactivate: true });
}

export default createPluginWorker({ autoRepairLocalCliShim: true, autoSyncCli: true, autoCheckLatestRelease: true });
