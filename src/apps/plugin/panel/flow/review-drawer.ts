import { atom, plugin, read, set } from "orca";
import type { DiagnosticRound, Period, TraceResult } from "../../review-diagnostics.js";

/** What the drawer with the review data shows. Nothing of it is stored. */
export interface DrawerSession { readonly host: string; readonly now: number; readonly period: Period; readonly rows: DiagnosticRound[] | null; readonly loading: boolean }
export interface DrawerPage { readonly list?: boolean; readonly preview?: boolean; readonly row?: DiagnosticRound; readonly trace?: TraceResult; readonly page?: number; readonly excerpt?: number; readonly confirmed?: boolean }
export const drawerSessionAtom = atom<DrawerSession | null>(null);
export const drawerPageAtom = atom<DrawerPage>({});
/** They also tell a visit to host A from the next visit to host A. */
let sessionId = 0, pageId = 0;

export const drawerHost = (): string | undefined => read(drawerSessionAtom)?.host;
export const drawerPageId = (): number => pageId;
export function showDrawerPage(page: DrawerPage = {}): void {
  ++pageId;
  set(drawerPageAtom, page);
}
export function closeReviewDrawer(): void {
  ++sessionId;
  showDrawerPage();
  set(drawerSessionAtom, null);
}
export async function toggleReviewDrawer(host: string): Promise<void> {
  const isClosing = drawerHost() === host, isLocal = host === "local";
  closeReviewDrawer();
  if (isClosing) return;
  const id = sessionId;
  set(drawerSessionAtom, { host, now: Date.now(), period: "day", rows: null, loading: isLocal });
  if (!isLocal) return;
  const rows = await plugin.request<DiagnosticRound[] | null>("reviewDiagnostics.list", { hostId: host }, { timeoutMs: 10_000 }).catch(() => null), session = read(drawerSessionAtom);
  if (id === sessionId && session) set(drawerSessionAtom, { ...session, rows: Array.isArray(rows) ? rows : null, loading: false });
}
/** Only this computer keeps the steps of a round. */
export async function showRound(row: DiagnosticRound, excerpts: boolean, page: number): Promise<void> {
  const nothing: TraceResult = { events: [], reason: "unavailable" }, hostId = drawerHost(), { path, caseId, round, startedAt } = row;
  showDrawerPage({ row, page });
  const id = pageId, trace = hostId === "local" ? await plugin.request<TraceResult>("reviewDiagnostics.trace", { hostId, path, caseId, round, startedAt, excerpts }, { timeoutMs: 10_000 }).catch(() => nothing) : nothing;
  if (id === pageId) set(drawerPageAtom, { row, page, trace: trace ?? nothing });
}
