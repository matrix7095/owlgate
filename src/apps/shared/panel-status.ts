export const PANEL_STATUS_ARGS = ["status", "--all", "--include-policy", "--compact"] as const;
export const STATUS_SESSION_FLAG = "--owlgate-panel-status-v1";
export const STATUS_SESSION_IDLE_MS = 120_000;
export const STATUS_FRAME_LIMIT = 100_000;

export function isPanelStatus(args: readonly string[]): boolean {
  if (!PANEL_STATUS_ARGS.every((arg, i) => args[i] === arg)) return false;
  return args.length === 4 || (args.length === 6 && args[4] === "--repo-root" && Boolean(args[5] && /^(?:\/|[A-Za-z]:[\\/])/.test(args[5])));
}
