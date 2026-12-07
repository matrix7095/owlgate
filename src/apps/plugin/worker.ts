import type {
  OrcaToolBeforeEvent,
  OrcaWorkerApi,
  OrcaWorkspaceContext,
} from "orca/worker";
import { evaluateToolBeforeHook } from "./hook.js";
import {
  buildV1PanelSnapshot,
  jumpToV1Session,
  runV1PolicyTest,
  type PolicyTestView,
  type V1JumpRequest,
  type V1JumpResult,
  type V1PanelSnapshot,
} from "./v1-panel-service.js";

export interface PluginWorkerDeps {
  readonly v1DbPath?: string;
}

export function createPluginWorker(deps: PluginWorkerDeps = {}): (orca: OrcaWorkerApi) => void {
  return (orca: OrcaWorkerApi): void => {
    const workspacePathById = new Map<string, string>();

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

    const pushSnapshotUpdate = async (): Promise<void> => {
      try {
        const repoRoot = await resolveCurrentRepoRoot();
        const snap = await buildV1PanelSnapshot(orca, {
          repoRoot,
          ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
        });
        orca.panels.post("v1.snapshot.updated", snap);
      } catch {
      }
    };

    void refreshWorkspaceIndex();

    orca.hooks.on("agent.tool.before", (event: OrcaToolBeforeEvent) =>
      evaluateToolBeforeHook(event, {
        ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
        resolveWorkspacePath: (wsId) => workspacePathById.get(wsId),
        onNotify: (title, body) => {
          void orca.host.call("notifications.show", { title, body }).catch(() => {});
        },
      }),
    );

    orca.panels.handle<{ readonly repoRoot?: string }, V1PanelSnapshot>("v1.snapshot", async (req) => {
      const repoRoot = req?.repoRoot ?? (await resolveCurrentRepoRoot());
      return buildV1PanelSnapshot(orca, {
        repoRoot,
        ...(deps.v1DbPath ? { v1DbPath: deps.v1DbPath } : {}),
      });
    });

    orca.panels.handle<V1JumpRequest, V1JumpResult>("v1.jump", async (req) =>
      jumpToV1Session(orca, req),
    );

    orca.panels.handle<{ readonly repoRoot?: string }, PolicyTestView>("v1.policyTest", async (req) => {
      const repoRoot = req?.repoRoot ?? (await resolveCurrentRepoRoot());
      if (!repoRoot) return { ok: false, error: "当前没有打开的仓库工作区。" };
      return runV1PolicyTest(repoRoot);
    });

    orca.events?.on("agent.status.changed", pushSnapshotUpdate);
    orca.events?.on("workspace.changed", async () => {
      await refreshWorkspaceIndex();
      await pushSnapshotUpdate();
    });
  };
}

export default createPluginWorker();
