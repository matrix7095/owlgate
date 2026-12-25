import type { SupportedLocale } from "../../src/apps/plugin/i18n/index.js";
import { describeStatusBar } from "../../src/apps/plugin/status-bar/text.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";

export const deriveStatusBarUpdate = (snap: V1PanelSnapshot | null, _activeWorktreePath?: string | null, locale?: SupportedLocale, nowMs?: number) => describeStatusBar(snap, locale, nowMs);
