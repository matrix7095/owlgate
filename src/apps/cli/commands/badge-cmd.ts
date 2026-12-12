import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { isWorktreeBadgeStyle, type WorktreeBadgeStyle } from "../../../kernel/worktree-badge.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import type { CliExecutionResult } from "../dispatch.js";
import {
  listWorktreeBadgeLeases, loadWorktreeBadgeConfig, reconcileWorktreeBadges, reconcileWorktreeBadgesIfNeeded,
  refreshActiveWorktreeBadgesForStyle, saveWorktreeBadgeConfig,
} from "../worktree-badge-service.js";
import { resolveOrcaPort } from "./review-helpers.js";

const STYLE_LABELS: Readonly<Record<WorktreeBadgeStyle, string>> = {
  emoji: "Emoji (💡 / 🔦 / 🧭 / ❗)",
  minimal: "Minimal (◇ / ◎ / ◈ / ❗)",
  text: "Short text ([Plan] / [Rev R2])",
};

function parseBoolArg(raw: string | undefined): boolean | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (s === "true" || s === "1" || s === "on") return true;
  if (s === "false" || s === "0" || s === "off") return false;
  return null;
}

export async function handleBadge(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<CliExecutionResult> {
  const sub = (args.positionals[1] ?? "status").toLowerCase();
  const isStatus = sub === "status" || sub === "show";
  const isOn = sub === "on" || sub === "enable";
  const isOff = sub === "off" || sub === "disable";
  const isStyle = sub === "style";
  const isSet = sub === "set";
  if (!isStatus && !isOn && !isOff && !isStyle && !isSet) {
    return errorOutput("badge", "INVALID_SUBCOMMAND", `Unknown subcommand "${sub}". Usage: owlgate badge <status|on|off|style <emoji|minimal|text>|set>`, 2, "owlgate badge --help");
  }

  let validatedStyle: WorktreeBadgeStyle | undefined;
  let validatedEnabled: boolean | undefined;
  if (isStyle) {
    const rawStyle = (args.positionals[2] ?? "").trim().toLowerCase();
    if (!isWorktreeBadgeStyle(rawStyle)) {
      return errorOutput("badge", "INVALID_BADGE_STYLE", `Invalid style "${rawStyle}". Expected: emoji | minimal | text`, 2, "owlgate badge style --help");
    }
    validatedStyle = rawStyle;
  } else if (isSet) {
    const enabledFlag = stringFlag(args.flags, "enabled");
    const styleFlag = stringFlag(args.flags, "style")?.trim().toLowerCase();
    const parsedEnabled = enabledFlag !== undefined ? parseBoolArg(enabledFlag) : undefined;
    if (enabledFlag !== undefined && parsedEnabled === null) {
      return errorOutput("badge", "INVALID_BADGE_ENABLED", `Invalid toggle value "${enabledFlag}". Expected: on | off | true | false`, 2, "owlgate badge set --help");
    }
    if (styleFlag !== undefined && !isWorktreeBadgeStyle(styleFlag)) {
      return errorOutput("badge", "INVALID_BADGE_STYLE", `Invalid style "${styleFlag}". Expected: emoji | minimal | text`, 2, "owlgate badge set --help");
    }
    if (parsedEnabled === undefined && styleFlag === undefined) {
      return errorOutput("badge", "MISSING_BADGE_ARGS", "Usage: owlgate badge set [--enabled on|off] [--style emoji|minimal|text]", 2, "owlgate badge set --help");
    }
    validatedEnabled = typeof parsedEnabled === "boolean" ? parsedEnabled : undefined;
    validatedStyle = styleFlag;
  }

  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  try {
    const getOrca = () => resolveOrcaPort(ctx, ctx.cwd).orca;
    const render = (extra?: Record<string, unknown>, message?: string) => {
      const cfg = loadWorktreeBadgeConfig(store);
      const activeLeases = listWorktreeBadgeLeases(store).length;
      const lines = [
        ...(message ? [message] : []),
        `Worktree status badge: ${cfg.enabled ? "enabled" : "disabled"} | Style: ${STYLE_LABELS[cfg.style]} | Active leases: ${activeLeases}`,
      ];
      return {
        ...okOutput("badge", { ...cfg, activeLeases, ...(extra ?? {}) }),
        plainText: `${lines.join("\n")}\n`,
      };
    };

    if (isStatus) {
      const cleared = await reconcileWorktreeBadgesIfNeeded(store, getOrca).catch(() => 0);
      return render(cleared > 0 ? { reconciled: cleared } : undefined);
    }

    if (isOn) {
      saveWorktreeBadgeConfig(store, { enabled: true });
      return render(undefined, "Enabled worktree status badge.");
    }

    if (isOff) {
      saveWorktreeBadgeConfig(store, { enabled: false });
      const cleared = await reconcileWorktreeBadges(store, getOrca(), { forceClearAll: true }).catch(() => 0);
      return render({ cleared }, cleared > 0 ? `Disabled worktree status badge and restored ${cleared} worktree title(s).` : "Disabled worktree status badge.");
    }

    if (isStyle) {
      const next = saveWorktreeBadgeConfig(store, { style: validatedStyle! });
      const refreshed = next.enabled ? await refreshActiveWorktreeBadgesForStyle(store, getOrca(), validatedStyle!).catch(() => 0) : 0;
      return render({ refreshed }, `Switched worktree status badge style to: ${STYLE_LABELS[validatedStyle!]}.`);
    }

    const prev = loadWorktreeBadgeConfig(store);
    const next = saveWorktreeBadgeConfig(store, {
      ...(validatedEnabled !== undefined ? { enabled: validatedEnabled } : {}),
      ...(validatedStyle !== undefined ? { style: validatedStyle } : {}),
    });
    let cleared = 0;
    let refreshed = 0;
    if (!next.enabled) {
      cleared = await reconcileWorktreeBadges(store, getOrca(), { forceClearAll: true }).catch(() => 0);
    } else if (validatedStyle !== undefined && validatedStyle !== prev.style) {
      refreshed = await refreshActiveWorktreeBadgesForStyle(store, getOrca(), validatedStyle).catch(() => 0);
    }
    return render({ cleared, refreshed }, "Updated worktree status badge configuration.");
  } finally {
    store.close();
  }
}
