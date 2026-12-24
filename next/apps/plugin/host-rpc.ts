import type { OrcaApiVersion, OrcaStatusBarUpdateParams, OrcaWorkerApi, OrcaWorkspaceContext } from "orca/worker";

export type HostRpcTarget = Pick<OrcaWorkerApi["host"], "call" | "has">;
export interface OrcaHostWorkspaceRow { readonly id?: string; readonly name?: string; readonly path?: string; readonly hostId?: string | null; readonly repoId?: string | null; readonly projectId?: string | null; readonly projectName?: string | null; readonly branch?: string | null; readonly isMainWorktree?: boolean; readonly hidden?: boolean; readonly platform?: string | null; }
export interface OrcaHostProjectRow { readonly id?: string; readonly name?: string; readonly kind?: "git" | "folder"; readonly hostId?: string | null; readonly path?: string; readonly hidden?: boolean; }
export interface OrcaHostAgentRow { readonly agent?: string | null; readonly state?: string; readonly workspaceId?: string; readonly worktreePath?: string; }

export interface OrcaHostRpcMap {
  readonly "workspace.list": { readonly params: Record<string, never>; readonly result: { readonly workspaces?: readonly OrcaHostWorkspaceRow[] } | null };
  readonly "project.list": { readonly params: Record<string, never>; readonly result: { readonly projects?: readonly OrcaHostProjectRow[] } | null };
  readonly "workspace.readContext": { readonly params: Record<string, never>; readonly result: OrcaWorkspaceContext | null };
  readonly "workspace.open": { readonly params: { readonly workspaceId: string }; readonly result: unknown };
  readonly "editor.open": { readonly params: { readonly workspaceId: string; readonly path: string }; readonly result: unknown };
  readonly "statusBar.update": { readonly params: OrcaStatusBarUpdateParams; readonly result: unknown };
  readonly "notifications.show": { readonly params: { readonly title: string; readonly body: string }; readonly result: unknown };
  readonly "agent.listSessions": { readonly params: { readonly limit?: number }; readonly result: unknown };
  readonly "agents.list": { readonly params: { readonly workspaceId?: string }; readonly result: { readonly agents?: readonly OrcaHostAgentRow[] } | null };
  readonly "agent.resume": { readonly params: { readonly workspaceId: string; readonly agent: string; readonly sessionId: string }; readonly result: { readonly terminalId?: string; readonly terminal?: string; readonly handle?: string; readonly started?: boolean } | null };
  readonly "terminal.create": { readonly params: { readonly workspaceId: string; readonly title?: string; readonly command?: string }; readonly result: { readonly terminalId?: string } | null };
  readonly "terminal.read": { readonly params: { readonly terminalId: string; readonly maxLines?: number }; readonly result: { readonly lines?: readonly string[]; readonly truncated?: boolean } | null };
  readonly "terminal.sendText": { readonly params: { readonly terminalId: string; readonly text: string; readonly enter?: boolean }; readonly result: { readonly accepted?: unknown } | null };
  readonly "terminal.close": { readonly params: { readonly terminalId: string }; readonly result: unknown };
  readonly "terminal.list": { readonly params: { readonly workspaceId?: string }; readonly result: unknown };
  readonly "terminal.focus": { readonly params: { readonly terminalId: string }; readonly result: { readonly focused?: boolean } | null };
}

export function callHost<M extends keyof OrcaHostRpcMap>(
  host: HostRpcTarget, method: M, params: OrcaHostRpcMap[M]["params"],
): Promise<OrcaHostRpcMap[M]["result"]> {
  return host.call(method, params as Record<string, unknown>) as Promise<OrcaHostRpcMap[M]["result"]>;
}

/** An Orca that does not say what it supports is taken to support it, unless the caller knows better. */
export function hasHostMethod(host: { readonly has?: unknown } | null | undefined, method: string, { defaultIfMissing = true }: { readonly defaultIfMissing?: boolean } = {}): boolean {
  if (!host) return false;
  return typeof host.has === "function" ? Boolean(host.has(method)) : defaultIfMissing;
}
/** An Orca that does not tell its version counts as new enough. */
export const supportsHostApiMinor = (api: OrcaApiVersion | null | undefined, minMinor: number): boolean => !api || api.major > 1 || (api.major === 1 && api.minor >= minMinor);
