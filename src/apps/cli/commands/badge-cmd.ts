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
  emoji: "图标（💡 / 🔦 / 🧭 / ❗）",
  minimal: "极简符号（◇ / ◎ / ◈ / ❗）",
  text: "短文字（[方案] / [审R2]）",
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
    const { orca, isFake } = resolveOrcaPort(ctx, ctx.cwd);
    const render = (extra?: Record<string, unknown>, message?: string) => {
      const cfg = loadWorktreeBadgeConfig(store);
      const activeLeases = listWorktreeBadgeLeases(store).length;
      const lines = [
        ...(message ? [message] : []),
        `工作区状态图标：${cfg.enabled ? "已开启" : "已关闭"} | 样式：${STYLE_LABELS[cfg.style]} | 活跃租约：${activeLeases}`,
      ];
      return {
        ...okOutput("badge", { ...cfg, activeLeases, ...(extra ?? {}) }),
        plainText: `${lines.join("\n")}\n`,
      };
    };

    if (sub === "status" || sub === "show") {
      const cleared = await reconcileWorktreeBadges(store, orca, { isFake }).catch(() => 0);
      return render(cleared > 0 ? { reconciled: cleared } : undefined);
    }

    if (sub === "on" || sub === "enable") {
      saveWorktreeBadgeConfig(store, { enabled: true });
      return render(undefined, "已开启工作区状态图标。");
    }

    if (sub === "off" || sub === "disable") {
      saveWorktreeBadgeConfig(store, { enabled: false });
      const cleared = await reconcileWorktreeBadges(store, orca, { forceClearAll: true, isFake }).catch(() => 0);
      return render({ cleared }, cleared > 0 ? `已关闭工作区状态图标，并还原 ${cleared} 个工作区标题。` : "已关闭工作区状态图标。");
    }

    if (sub === "style") {
      const rawStyle = (args.positionals[2] ?? "").trim().toLowerCase();
      if (!isWorktreeBadgeStyle(rawStyle)) {
        return errorOutput("badge", "INVALID_BADGE_STYLE", `无效样式 "${rawStyle}"。可选：emoji | minimal | text`, 2);
      }
      const next = saveWorktreeBadgeConfig(store, { style: rawStyle });
      const refreshed = next.enabled ? await refreshActiveWorktreeBadgesForStyle(store, orca, rawStyle, { isFake }).catch(() => 0) : 0;
      return render({ refreshed }, `已切换工作区状态图标样式为：${STYLE_LABELS[rawStyle]}。`);
    }

    if (sub === "set") {
      const enabledFlag = stringFlag(args.flags, "enabled");
      const styleFlag = stringFlag(args.flags, "style")?.trim().toLowerCase();
      const parsedEnabled = enabledFlag !== undefined ? parseBoolArg(enabledFlag) : undefined;
      if (enabledFlag !== undefined && parsedEnabled === null) {
        return errorOutput("badge", "INVALID_BADGE_ENABLED", `无效开关值 "${enabledFlag}"。可选：on | off | true | false`, 2);
      }
      if (styleFlag !== undefined && !isWorktreeBadgeStyle(styleFlag)) {
        return errorOutput("badge", "INVALID_BADGE_STYLE", `无效样式 "${styleFlag}"。可选：emoji | minimal | text`, 2);
      }
      if (parsedEnabled === undefined && styleFlag === undefined) {
        return errorOutput("badge", "MISSING_BADGE_ARGS", "用法：owlgate badge set [--enabled on|off] [--style emoji|minimal|text]", 2);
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
        cleared = await reconcileWorktreeBadges(store, orca, { forceClearAll: true, isFake }).catch(() => 0);
      } else if (styleFlag !== undefined && styleFlag !== prev.style) {
        refreshed = await refreshActiveWorktreeBadgesForStyle(store, orca, styleFlag, { isFake }).catch(() => 0);
      }
      return render({ cleared, refreshed }, "已更新工作区状态图标配置。");
    }

    return errorOutput("badge", "INVALID_SUBCOMMAND", `未知子命令 "${sub}"。用法：owlgate badge <status|on|off|style <emoji|minimal|text>|set>`, 2);
  } finally {
    store.close();
  }
}
