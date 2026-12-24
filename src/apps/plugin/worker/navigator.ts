import type { OrcaWorkerApi } from "orca/worker";
import { normalizeFindingPathForEditor } from "../editor-path.js";
import { envNameOf } from "../host-key.js";
import { callHost } from "../host-rpc.js";
import { jumpPairedEnvViaCli, type JumpRequest } from "../hosts/jump.js";
import { jumpToSession } from "../hosts/session-jump.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import type { SnapshotBoard } from "../snapshots/board.js";
import type { SnapshotReader } from "../snapshots/reader.js";
import type { V1JumpRequest, V1JumpResult, V1OpenFileRequest, V1OpenFileResponse } from "../views/replies.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import type { DiagnosticsLog } from "./diagnostics-log.js";
import type { HostClients } from "./host-clients.js";
import type { LiveTerminals } from "./live-terminals.js";
import type { HostRequest } from "./presence.js";
import type { WorkerSession } from "./session.js";
import type { WorkspaceLocator } from "./workspace-locator.js";

export type JumpByCli = (envName: string, request: JumpRequest, options?: { readonly locale?: SupportedLocale }) => Promise<V1JumpResult>;
interface Parts {
  readonly orca: OrcaWorkerApi; readonly session: WorkerSession; readonly locator: WorkspaceLocator; readonly terminals: LiveTerminals; readonly clients: HostClients; readonly reader: SnapshotReader; readonly board: SnapshotBoard;
  readonly log: DiagnosticsLog; readonly now: () => number; readonly jumpByCli?: JumpByCli | undefined;
}
interface RubricReply { readonly ok: boolean; readonly id?: string; readonly path?: string; readonly error?: string; readonly snapshot?: V1PanelSnapshot }

/** Takes the owner from the panel to a place in Orca: a terminal, a workspace or a file. */
export class Navigator {
  constructor(private readonly parts: Parts) {}

  async jump(asked: V1JumpRequest & HostRequest): Promise<V1JumpResult> {
    const { orca, session, locator, terminals, log, now, jumpByCli = jumpPairedEnvViaCli } = this.parts, startedAt = now(), hostId = session.hostOf(asked.hostId), locale = session.localeOf(asked), envName = envNameOf(hostId);
    const terminalHandle = asked.terminalHandle || (asked.running !== false && asked.sessionId ? terminals.find(hostId, asked.sessionId) : null), request = { ...asked, worktreePath: asked.worktreePath ?? "", ...(terminalHandle ? { terminalHandle } : {}) };
    const workspaceIdHint = await locator.workspaceAt(hostId, request.worktreePath, asked.workspaceId), foundMs = now() - startedAt, isByCli = envName !== null && !workspaceIdHint;
    // Orca's interface reaches another host only by a workspace that it lists.
    const res = isByCli ? await jumpByCli(envName, request, { locale }) : await jumpToSession(orca.host, request, { hostId, workspaceIdHint, locale });
    log.add({
      level: res.ok ? "info" : "warn", event: "v1.jump", hostId, durationMs: now() - startedAt,
      detail: `via=${isByCli ? "cli_fallback" : "host_api"} mode=${res.mode} resolveWsMs=${foundMs} running=${Boolean(asked.running)} allowResume=${asked.allowResume !== false}${res.message ? ` msg=${res.message}` : ""}`,
    });
    return res;
  }

  async openFile({ worktreePath, file, ...request }: Partial<V1OpenFileRequest> & HostRequest): Promise<V1OpenFileResponse> {
    const { orca, session, locator, log } = this.parts, hostId = session.hostOf(request.hostId), lo = { locale: session.localeOf(request) };
    if (!this.canDo("editor.open")) return { ok: false, message: m.worker_open_file_unsupported({}, lo) };
    const root = typeof worktreePath === "string" ? worktreePath : "", path = normalizeFindingPathForEditor(root, typeof file === "string" ? file : "");
    if (!path) return { ok: false, message: m.worker_open_file_invalid_path({}, lo) };
    const workspaceId = await locator.workspaceAt(hostId, root);
    if (!workspaceId) return { ok: false, message: m.worker_open_file_no_ws({}, lo) };
    try {
      await orca.host.call("editor.open", { workspaceId, path });
      if (session.focusedWorkspaceId !== workspaceId && this.canDo("workspace.open")) await orca.host.call("workspace.open", { workspaceId }).catch(() => {});
      return { ok: true };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      log.add({ level: "warn", event: "v1.openFile", hostId, detail: `${path}: ${detail}` });
      return { ok: false, message: m.worker_open_file_failed({ detail }, lo) };
    }
  }
  private canDo(method: string): boolean { return this.parts.orca.host.has?.(method) ?? true; }

  async createRubric({ slug, ...request }: HostRequest & { readonly slug?: string }): Promise<RubricReply> {
    const { orca, session, locator, clients, reader, board } = this.parts, hostId = session.hostOf(request.hostId), repoRoot = await locator.repoFor(hostId, request.repoRoot);
    const created = await (await clients.for(hostId, session.localeOf(request))).createRubric(repoRoot, typeof slug === "string" ? slug : "");
    if (!created.ok || !repoRoot) return created;
    if (this.canDo("editor.open")) {
      const workspaceId = await locator.workspaceAt(hostId, repoRoot), path = normalizeFindingPathForEditor(repoRoot, created.path);
      if (workspaceId && path) await callHost(orca.host, "editor.open", { workspaceId, path }).catch(() => {});
    }
    const snapshot = await reader.read({ hostId, repoRoot, force: true }).catch(() => undefined);
    if (snapshot) board.post(snapshot);
    return { ...created, ...(snapshot ? { snapshot } : {}) };
  }
}
