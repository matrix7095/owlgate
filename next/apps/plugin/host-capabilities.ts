import type { SupportedLocale } from "./i18n/index.js";
import { describeStatusBar } from "./status-bar/text.js";
import type { V1PanelSnapshot } from "./views/snapshot.js";

/** The old path of the modules below. It goes away with its last importer in src/. */
export { normalizeFindingPathForEditor } from "./editor-path.js";
export { hasHostMethod, supportsHostApiMinor } from "./host-rpc.js";
export { hasConfiguredDelegationScript, type StatusBarDelegationKind } from "./status-bar/delegation.js";
export { computeNextStatusBarTick, isDelegationScriptPollingActive, STATUSBAR_SCRIPT_POLL_MS, type StatusBarTickPlan } from "./status-bar/tick.js";
export const deriveStatusBarUpdate = (snap: V1PanelSnapshot | null, _activeWorktreePath?: string | null, locale?: SupportedLocale, nowMs?: number) => describeStatusBar(snap, locale, nowMs);
