import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { isWorktreeBadgeStyle, type WorktreeBadgeStyle } from "../../../kernel/worktree-badge.js";
import type { CliOutput } from "../../../contracts/index.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import {
  listWorktreeBadgeLeases, loadWorktreeBadgeConfig, reconcileWorktreeBadges, refreshActiveWorktreeBadgesForStyle,
  saveWorktreeBadgeConfig,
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
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const sub = (args.positionals[1] ?? "status").toLowerCase();
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  try {
    const { orca } = resolveOrcaPort(ctx, ctx.cwd);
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

    if (sub === "status" || sub === "show") {
      const cleared = await reconcileWorktreeBadges(store, orca).catch(() => 0);
      return render(cleared > 0 ? { reconciled: cleared } : undefined);
    }

    if (sub === "on" || sub === "enable") {
      saveWorktreeBadgeConfig(store, { enabled: true });
      return render(undefined, "Enabled worktree status badge.");
    }

    if (sub === "off" || sub === "disable") {
      saveWorktreeBadgeConfig(store, { enabled: false });
      const cleared = await reconcileWorktreeBadges(store, orca, { forceClearAll: true }).catch(() => 0);
      return render({ cleared }, cleared > 0 ? `Disabled worktree status badge and restored ${cleared} worktree title(s).` : "Disabled worktree status badge.");
    }

    if (sub === "style") {
      const rawStyle = (args.positionals[2] ?? "").trim().toLowerCase();
      if (!isWorktreeBadgeStyle(rawStyle)) {
        return errorOutput("badge", "INVALID_BADGE_STYLE", `Invalid style "${rawStyle}". Expected: emoji | minimal | text`, 2);
      }
      const next = saveWorktreeBadgeConfig(store, { style: rawStyle });
      const refreshed = next.enabled ? await refreshActiveWorktreeBadgesForStyle(store, orca, rawStyle).catch(() => 0) : 0;
      return render({ refreshed }, `Switched worktree status badge style to: ${STYLE_LABELS[rawStyle]}.`);
    }

    if (sub === "set") {
      const enabledFlag = stringFlag(args.flags, "enabled");
      const styleFlag = stringFlag(args.flags, "style")?.trim().toLowerCase();
      const parsedEnabled = enabledFlag !== undefined ? parseBoolArg(enabledFlag) : undefined;
      if (enabledFlag !== undefined && parsedEnabled === null) {
        return errorOutput("badge", "INVALID_BADGE_ENABLED", `Invalid toggle value "${enabledFlag}". Expected: on | off | true | false`, 2);
      }
      if (styleFlag !== undefined && !isWorktreeBadgeStyle(styleFlag)) {
        return errorOutput("badge", "INVALID_BADGE_STYLE", `Invalid style "${styleFlag}". Expected: emoji | minimal | text`, 2);
      }
      if (parsedEnabled === undefined && styleFlag === undefined) {
        return errorOutput("badge", "MISSING_BADGE_ARGS", "Usage: owlgate badge set [--enabled on|off] [--style emoji|minimal|text]", 2);
      }
      const prev = loadWorktreeBadgeConfig(store);
      const enabledBool = typeof parsedEnabled === "boolean" ? parsedEnabled : undefined;
      const next = saveWorktreeBadgeConfig(store, {
        ...(enabledBool !== undefined ? { enabled: enabledBool } : {}),
        ...(styleFlag !== undefined ? { style: styleFlag } : {}),
      });
      let cleared = 0;
      let refreshed = 0;
      if (!next.enabled) {
        cleared = await reconcileWorktreeBadges(store, orca, { forceClearAll: true }).catch(() => 0);
      } else if (styleFlag !== undefined && styleFlag !== prev.style) {
        refreshed = await refreshActiveWorktreeBadgesForStyle(store, orca, styleFlag).catch(() => 0);
      }
      return render({ cleared, refreshed }, "Updated worktree status badge configuration.");
    }

    return errorOutput("badge", "INVALID_SUBCOMMAND", `Unknown subcommand "${sub}". Usage: owlgate badge <status|on|off|style <emoji|minimal|text>|set>`, 2);
  } finally {
    store.close();
  }
}
