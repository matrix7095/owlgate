/** What both sides know when a panel asks another host for its status. A released version can be on either side, so these values do not change. */
export const PANEL_STATUS_ARGS = ["status", "--all", "--include-policy", "--compact"] as const;
/** Keeps one process open that answers again and again. */
export const STATUS_SESSION_FLAG = "--owlgate-panel-status-v1";
export const STATUS_SESSION_IDLE_MS = 120_000;
/** The most characters that a terminal of the other host shows in one piece. */
export const STATUS_FRAME_LIMIT = 100_000;
export const MAX_STATUS_BYTES = 8 * 1024 * 1024;

export function isPanelStatus(args: readonly string[]): boolean {
  const [flag, root = "", ...more] = args.slice(PANEL_STATUS_ARGS.length);
  return PANEL_STATUS_ARGS.every((arg, i) => args[i] === arg) && (flag === undefined || (flag === "--repo-root" && /^(?:\/|[A-Za-z]:[\\/])/.test(root) && more.length === 0));
}
