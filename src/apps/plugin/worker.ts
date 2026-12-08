import type {
  OrcaToolBeforeEvent,
  OrcaWorkerApi,
  OrcaWorkspaceContext,
} from "orca/worker";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import { hostKeyLabel, parseHostKey, toHostKey } from "./host-key.js";
import { evaluateToolBeforeHook } from "./hook.js";
import {
  clearOrcaEnvCaches,
  DEFAULT_RELEASE_TAG,
  discoverOrcaCliHostsAsync,
  ensureLocalCliAutoInstalled,
  listModelsViaOrca,
  type ModelOptionView,
  type OrcaCliHostEntry,
} from "./orca-env.js";
import {
  buildPairedEnvSnapshot,
  installRemoteCli,
  runRemotePolicyTest,
  saveRemotePolicyPatch,
  setRemotePaused,
  setRemotePresence,
  type RemoteHostOps,
} from "./remote-host-service.js";
import {
  buildV1PanelSnapshot,
  jumpToV1Session,
  runV1PolicyTest,
  saveLocalPolicyPatch,
  type HostOptionView,
  type PolicySavePatch,
  type PolicyTestView,
  type V1ActionResult,
  type V1JumpRequest,
  type V1JumpResult,
  type V1ModelsListResponse,
  type V1PanelSnapshot,
} from "./v1-panel-service.js";

const ACTIVE_HOST_STORAGE_KEY = "activeHost";
const MODEL_CACHE_TTL_MS = 10 * 60_000;

export interface PluginWorkerDeps {
  readonly v1DbPath?: string;
  readonly discoverHosts?: (opts?: { readonly force?: boolean }) => Promise<{
    readonly hosts: readonly OrcaCliHostEntry[];
    readonly error?: string;
  }>;
  readonly listModels?: (environment: string | null) => Promise<{
    readonly models: readonly ModelOptionView[];
    readonly error?: string;
  }>;
  readonly remoteOps?: RemoteHostOps;
  readonly installLocalCli?: () => {
    readonly installedPath: string | null;
    readonly created: boolean;
    readonly error?: string;
  };
}

function buildHostOptions(
  entries: readonly OrcaCliHostEntry[],
  activeHostId: string,
): HostOptionView[] {
  const out: HostOptionView[] = [];
  const seen = new Set<string>();
  const add = (host: HostOptionView) => {
    if (seen.has(host.hostId)) return;
    seen.add(host.hostId);
    out.push(host);
  };

  const localEntry = entries.find((e) => e.hostId === "local");
  add({
    hostId: "local",
    label: localEntry?.label ?? "本地",
    kind: "local",
    reachable: true,
    stale: false,
  });

  for (const e of entries) {
    if (e.hostId === "local") continue;
    add({
      hostId: e.hostId,
      label: e.label,
      kind: "environment",
      reachable: true,
      stale: false,
    });
  }

  if (activeHostId !== "local" && !seen.has(activeHostId)) {
    add({
      hostId: activeHostId,
      label: hostKeyLabel(activeHostId),
      kind: "environment",
      reachable: true,
      stale: false,
    });
  }

  return out;
}

export function createPluginWorker(deps: PluginWorkerDeps = {}): (orca: OrcaWorkerApi) => void {
  return (orca: OrcaWorkerApi): void => {
    const workspacePathById = new Map<string, string>();
    const selectedRepoByHost = new Map<string, string>();
    const modelCacheByHost = new Map<
      string,
      { readonly atMs: number; readonly models: readonly ModelOptionView[]; readonly error?: string }
    >();
    let activeHostId = "local";

    const discoverHostsFn =
      deps.discoverHosts ?? ((opts) => discoverOrcaCliHostsAsync(undefined, opts));
    const listModelsFn = deps.listModels ?? ((env) => listModelsViaOrca(env));
    const installLocalCliFn = deps.installLocalCli ?? (() => ensureLocalCliAutoInstalled());

    const refreshWorkspaceIndex = async (): Promise<void> => {
      try {
        const listed = (await orca.host.call("workspace.list", {})) as {
          readonly workspaces?: readonly { readonly id?: string; readonly path?: string }[];
        } | null;
        for (const ws of listed?.workspaces ?? []) {
          if (ws?.id && ws.path) {
            workspacePathById.set(ws.id, ws.path);
          }
        }
      } catch {
      }
    };

    const resolveCurrentRepoRoot = async (): Promise<string | null> => {
      try {
        const ctx = (await orca.host.call("workspace.readContext", {})) as OrcaWorkspaceContext | null;
        const wsId = ctx?.workspaceId;
        if (wsId) {
          const cached = workspacePathById.get(wsId);
          if (cached) return cached;
          const sep = wsId.indexOf("::");
          if (sep !== -1 && wsId.slice(sep + 2)) return wsId.slice(sep + 2);
          await refreshWorkspaceIndex();
          const refreshed = workspacePathById.get(wsId);
          if (refreshed) return refreshed;
        }
      } catch {
      }
      return null;
    };

    const loadHosts = async (force = false): Promise<readonly HostOptionView[]> => {
      try {
        const discovered = await discoverHostsFn({ force });
        return buildHostOptions(discovered.hosts, activeHostId);
      } catch {
        return buildHostOptions([], activeHostId);
      }
    };

    const buildSnapshotForHost = async (req: {
      readonly hostId?: string;
      readonly repoRoot?: string | null;
      readonly force?: boolean;
    }): Promise<V1PanelSnapshot> => {
      const targetHost = toHostKey(req.hostId ?? activeHostId);
      if (targetHost !== activeHostId) {
        activeHostId = targetHost;
        void orca.storage.set(ACTIVE_HOST_STORAGE_KEY, targetHost).catch(() => {});
      }
      if (req.force) {
        clearOrcaEnvCaches();
      }
      if (req.repoRoot) {
        selectedRepoByHost.set(targetHost, req.repoRoot);
      }
      const hosts = await loadHosts(Boolean(req.force));
      const parsed = parseHostKey(targetHost);

      if (parsed.kind === "local") {
        const repoRoot =
          req.repoRoot ?? selectedRepoByHost.get("local") ?? (await resolveCurrentRepoRoot());
        return buildV1PanelSnapshot(orca, {
          repoRoot,
          hosts,
          ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
        });
      }

      const repoRoot = req.repoRoot ?? selectedRepoByHost.get(targetHost) ?? null;
      return buildPairedEnvSnapshot(parsed.envName, {
        hostId: targetHost,
        hosts,
        repoRoot,
        ...(deps.remoteOps ? { ops: deps.remoteOps } : {}),
      });
    };

    const pushSnapshotUpdate = async (): Promise<void> => {
      if (activeHostId !== "local") return;
      try {
        const snap = await buildSnapshotForHost({ hostId: "local" });
        orca.panels.post("v1.snapshot.updated", snap);
      } catch {
      }
    };

    void refreshWorkspaceIndex();
    void orca.storage
      .get(ACTIVE_HOST_STORAGE_KEY)
      .then((saved) => {
        if (typeof saved === "string" && saved.trim()) {
          activeHostId = toHostKey(saved);
        }
      })
      .catch(() => {});

    orca.hooks.on("agent.tool.before", (event: OrcaToolBeforeEvent) =>
      evaluateToolBeforeHook(event, {
        ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
        resolveWorkspacePath: (wsId) => workspacePathById.get(wsId),
        onNotify: (title, body) => {
          void orca.host.call("notifications.show", { title, body }).catch(() => {});
        },
      }),
    );

    orca.panels.handle<
      { readonly hostId?: string; readonly repoRoot?: string | null; readonly force?: boolean },
      V1PanelSnapshot
    >("v1.snapshot", async (req) => buildSnapshotForHost(req ?? {}));

    orca.panels.handle<{ readonly hostId?: string; readonly force?: boolean }, V1ModelsListResponse>(
      "v1.models.list",
      async (req) => {
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const force = Boolean(req?.force);
        const cached = modelCacheByHost.get(targetHost);
        if (!force && cached && Date.now() - cached.atMs < MODEL_CACHE_TTL_MS) {
          return {
            ok: cached.models.length > 0 || !cached.error,
            hostId: targetHost,
            models: cached.models,
            ...(cached.error ? { error: cached.error } : {}),
          };
        }
        const parsed = parseHostKey(targetHost);
        const res = await listModelsFn(parsed.kind === "paired" ? parsed.envName : null);
        modelCacheByHost.set(targetHost, {
          atMs: Date.now(),
          models: res.models,
          ...(res.error ? { error: res.error } : {}),
        });
        return {
          ok: res.models.length > 0 || !res.error,
          hostId: targetHost,
          models: res.models,
          ...(res.error ? { error: res.error } : {}),
        };
      },
    );

    orca.panels.handle<
      { readonly hostId?: string; readonly repoRoot?: string | null; readonly patch: PolicySavePatch },
      V1ActionResult
    >("v1.config.save", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const parsed = parseHostKey(targetHost);
      const repoRoot =
        req?.repoRoot ??
        selectedRepoByHost.get(targetHost) ??
        (parsed.kind === "local" ? await resolveCurrentRepoRoot() : null);
      if (!repoRoot) {
        return { ok: false, error: "请先选择一个仓库工作区再保存配置。" };
      }
      if (!req?.patch || typeof req.patch !== "object") {
        return { ok: false, error: "配置更新内容为空。" };
      }

      if (parsed.kind === "local") {
        const saved = saveLocalPolicyPatch(repoRoot, req.patch);
        if (!saved.ok) return { ok: false, error: saved.error };
        const snapshot = await buildSnapshotForHost({ hostId: "local", repoRoot });
        orca.panels.post("v1.snapshot.updated", snapshot);
        return { ok: true, message: "策略配置已保存到 .owlgate/policy.yaml", snapshot };
      }

      const saved = await saveRemotePolicyPatch(parsed.envName, repoRoot, req.patch, deps.remoteOps);
      if (!saved.ok) return { ok: false, error: saved.error ?? "远端保存策略失败" };
      const snapshot = await buildSnapshotForHost({ hostId: targetHost, repoRoot });
      orca.panels.post("v1.snapshot.updated", snapshot);
      return { ok: true, message: `${parsed.envName} 策略配置已保存`, snapshot };
    });

    orca.panels.handle<
      { readonly hostId?: string; readonly mode: "online" | "resting"; readonly repoRoot?: string | null },
      V1ActionResult
    >("v1.presence.set", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const mode = req?.mode === "resting" ? "resting" : "online";
      const parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        const store = new SqliteV1Store(deps.v1DbPath ?? defaultV1DbPath());
        try {
          store.setSetting("presence", mode);
        } finally {
          store.close();
        }
      } else {
        const res = await setRemotePresence(parsed.envName, mode, deps.remoteOps);
        if (!res.ok) return { ok: false, error: res.error ?? "切换托管状态失败" };
      }
      const snapshot = await buildSnapshotForHost({
        hostId: targetHost,
        ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
      });
      orca.panels.post("v1.snapshot.updated", snapshot);
      return {
        ok: true,
        message: mode === "resting" ? "已切为托管模式（resting）" : "已切回在线模式（online）",
        snapshot,
      };
    });

    orca.panels.handle<
      { readonly hostId?: string; readonly paused: boolean; readonly repoRoot?: string | null },
      V1ActionResult
    >("v1.pause.set", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const paused = Boolean(req?.paused);
      const parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        const store = new SqliteV1Store(deps.v1DbPath ?? defaultV1DbPath());
        try {
          store.setSetting("paused", paused ? "1" : "0");
        } finally {
          store.close();
        }
      } else {
        const res = await setRemotePaused(parsed.envName, paused, deps.remoteOps);
        if (!res.ok) return { ok: false, error: res.error ?? "切换暂停状态失败" };
      }
      const snapshot = await buildSnapshotForHost({
        hostId: targetHost,
        ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
      });
      orca.panels.post("v1.snapshot.updated", snapshot);
      return {
        ok: true,
        message: paused ? "已暂停新的审查与 Oracle 派发" : "已恢复审查与 Oracle 派发",
        snapshot,
      };
    });

    orca.panels.handle<
      { readonly hostId?: string; readonly versionTag?: string; readonly repoRoot?: string | null },
      V1ActionResult
    >("v1.installCli", async (req) => {
      const targetHost = toHostKey(req?.hostId ?? activeHostId);
      const parsed = parseHostKey(targetHost);
      if (parsed.kind === "local") {
        const installed = installLocalCliFn();
        if (!installed.installedPath) {
          return { ok: false, error: installed.error ?? "本机 CLI 安装失败" };
        }
        const snapshot = await buildSnapshotForHost({
          hostId: "local",
          ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
          force: true,
        });
        return {
          ok: true,
          message: `本机 CLI 已就绪（${installed.installedPath}）`,
          snapshot,
        };
      }

      const tag = req?.versionTag?.trim() || DEFAULT_RELEASE_TAG;
      const res = await installRemoteCli(parsed.envName, tag, deps.remoteOps);
      if (!res.ok) return { ok: false, error: res.message };
      const snapshot = await buildSnapshotForHost({
        hostId: targetHost,
        ...(req?.repoRoot !== undefined ? { repoRoot: req.repoRoot } : {}),
        force: true,
      });
      orca.panels.post("v1.snapshot.updated", snapshot);
      return { ok: true, message: res.message, snapshot };
    });

    orca.panels.handle<V1JumpRequest & { readonly hostId?: string }, V1JumpResult>(
      "v1.jump",
      async (req) => {
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const parsed = parseHostKey(targetHost);
        if (parsed.kind === "paired") {
          return {
            ok: false,
            mode: "workspace_fallback",
            message: `远端主机 ${parsed.envName} 的会话请在对应 Orca 远程工作区中查看。`,
          };
        }
        return jumpToV1Session(orca, req);
      },
    );

    orca.panels.handle<{ readonly hostId?: string; readonly repoRoot?: string }, PolicyTestView>(
      "v1.policyTest",
      async (req) => {
        const targetHost = toHostKey(req?.hostId ?? activeHostId);
        const parsed = parseHostKey(targetHost);
        const repoRoot =
          req?.repoRoot ??
          selectedRepoByHost.get(targetHost) ??
          (parsed.kind === "local" ? await resolveCurrentRepoRoot() : null);
        if (!repoRoot) return { ok: false, error: "当前没有打开的仓库工作区。" };
        if (parsed.kind === "paired") {
          return runRemotePolicyTest(parsed.envName, repoRoot, deps.remoteOps);
        }
        return runV1PolicyTest(repoRoot);
      },
    );

    orca.events?.on("agent.status.changed", pushSnapshotUpdate);
    orca.events?.on("workspace.changed", async () => {
      await refreshWorkspaceIndex();
      await pushSnapshotUpdate();
    });
  };
}

export default createPluginWorker();
