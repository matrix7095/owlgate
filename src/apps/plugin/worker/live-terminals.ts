const MAX_ENTRIES = 200;

/** The terminals in which agents work now, by session. Orca tells them by its events, so a jump can go straight to the right one. */
export class LiveTerminals {
  private readonly bySession = new Map<string, { readonly terminalId: string; readonly workspaceId: string | null }>();

  find(hostId: string, sessionId: string): string | null { return this.bySession.get(keyOf(hostId, sessionId))?.terminalId ?? null; }
  add(hostId: string, sessionId: string, terminalId: string, workspaceId: string | null): void {
    this.drop(hostId, sessionId);
    this.bySession.set(keyOf(hostId, sessionId), { terminalId, workspaceId });
    const [oldest] = this.bySession.keys();
    if (this.bySession.size > MAX_ENTRIES && oldest !== undefined) this.bySession.delete(oldest);
  }
  drop(hostId: string, sessionId: string): void { this.bySession.delete(keyOf(hostId, sessionId)); }
  dropWorkspaces(ids: ReadonlySet<string>): void {
    for (const [key, { workspaceId }] of this.bySession) if (workspaceId && ids.has(workspaceId)) this.bySession.delete(key);
  }
}
const keyOf = (hostId: string, sessionId: string): string => `${hostId}\0${sessionId}`;
