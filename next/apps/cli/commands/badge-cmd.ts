import type { CliOutput } from "../../../contracts/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { isWorktreeBadgeStyle, type WorktreeBadgeStyle } from "../../../kernel/worktree-badge.js";
import { changeBadgeConfig, listWorktreeBadgeLeases, loadWorktreeBadgeConfig, reconcileWorktreeBadgesIfNeeded } from "../../../usecases/badge.js";
import { resolveOrcaPort } from "../../../usecases/runtime.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

/** `owlgate badge`: the icon that a worktree shows in Orca while OwlGate works on it. */
interface Shown { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }
interface Patch { readonly enabled?: boolean; readonly style?: WorktreeBadgeStyle }
const STYLE_LABELS: Readonly<Record<WorktreeBadgeStyle, string>> = { emoji: "Emoji (💡 / 🔦 / 🧭 / ❗)", minimal: "Minimal (◇ / ◎ / ◈ / ❗)", text: "Short text ([Plan] / [Rev R2])" };
const SWITCH: Readonly<Record<string, boolean>> = { true: true, 1: true, on: true, false: false, 0: false, off: false };
const ALIASES: Readonly<Record<string, string>> = { show: "status", enable: "on", disable: "off" };

const refuse = (code: string, message: string, help: string): Shown => errorOutput("badge", code, message, 2, `owlgate badge ${help}--help`);
const badStyle = (raw: string, help: string): Shown => refuse("INVALID_BADGE_STYLE", `Invalid style "${raw}". Expected: emoji | minimal | text`, help);

function readPatch(sub: string, { positionals, flags }: ParsedArgs): Patch | Shown {
  if (sub === "on" || sub === "off") return { enabled: sub === "on" };
  if (sub === "style") {
    const style = (positionals[2] ?? "").trim().toLowerCase();
    return isWorktreeBadgeStyle(style) ? { style } : badStyle(style, "style ");
  }
  const toggle = stringFlag(flags, "enabled"), style = stringFlag(flags, "style")?.trim().toLowerCase(), key = toggle?.trim().toLowerCase() ?? "", enabled = Object.hasOwn(SWITCH, key) ? SWITCH[key] : undefined;
  if (toggle !== undefined && enabled === undefined) return refuse("INVALID_BADGE_ENABLED", `Invalid toggle value "${toggle}". Expected: on | off | true | false`, "set ");
  if (style !== undefined && !isWorktreeBadgeStyle(style)) return badStyle(style, "set ");
  if (enabled === undefined && style === undefined) return refuse("MISSING_BADGE_ARGS", "Usage: owlgate badge set [--enabled on|off] [--style emoji|minimal|text]", "set ");
  return { ...(enabled !== undefined ? { enabled } : {}), ...(style !== undefined ? { style } : {}) };
}

export async function handleBadge(args: ParsedArgs, ctx: CliRuntimeContext): Promise<Shown> {
  const raw = (args.positionals[1] ?? "status").toLowerCase(), sub = Object.hasOwn(ALIASES, raw) ? ALIASES[raw]! : raw;
  if (!["status", "on", "off", "style", "set"].includes(sub)) return refuse("INVALID_SUBCOMMAND", `Unknown subcommand "${sub}". Usage: owlgate badge <status|on|off|style <emoji|minimal|text>|set>`, "");
  const patch = sub === "status" ? null : readPatch(sub, args);
  if (patch && "output" in patch) return patch;
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath()), resolveOrca = () => resolveOrcaPort(ctx, ctx.cwd).orca;
  try {
    if (patch) return show(store, ...describeChange(sub, patch, await changeBadgeConfig(store, resolveOrca, patch)));
    const reconciled = await reconcileWorktreeBadgesIfNeeded(store, resolveOrca).catch(() => 0);
    return show(store, reconciled > 0 ? { reconciled } : {});
  } finally { store.close(); }
}

function show(store: SqliteV1Store, data: Record<string, unknown>, message?: string): Shown {
  const config = loadWorktreeBadgeConfig(store), activeLeases = listWorktreeBadgeLeases(store).length;
  const line = `Worktree status badge: ${config.enabled ? "enabled" : "disabled"} | Style: ${STYLE_LABELS[config.style]} | Active leases: ${activeLeases}`;
  return { ...okOutput("badge", { ...config, activeLeases, ...data }), plainText: `${message ? `${message}\n` : ""}${line}\n` };
}

function describeChange(sub: string, { style }: Patch, { cleared, refreshed }: { readonly cleared: number; readonly refreshed: number }): readonly [data: Record<string, unknown>, message: string] {
  if (sub === "on") return [{}, "Enabled worktree status badge."];
  if (sub === "off") return [{ cleared }, cleared > 0 ? `Disabled worktree status badge and restored ${cleared} worktree title(s).` : "Disabled worktree status badge."];
  return sub === "style" ? [{ refreshed }, `Switched worktree status badge style to: ${STYLE_LABELS[style!]}.`] : [{ cleared, refreshed }, "Updated worktree status badge configuration."];
}
