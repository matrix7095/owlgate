import { defaultV1DbPath } from "../../../adapters/sqlite/paths.js";
import { formatCodexTrustReceipt } from "../../../kernel/codex-trust.js";
import { type AgentSkillState, type GuidanceAgentStatus, type GuidanceStatusPayload } from "../../../kernel/guidance-types.js";
import { buildGuidanceStatus, changeGuidance, switchGuidance, type GuidanceRuntimeOptions } from "../../../usecases/guidance.js";
import { stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { errorOutput, okOutput, type CommandResult } from "../output.js";

export { buildGuidanceStatus, type GuidanceRuntimeOptions };

const STATES: Readonly<Record<GuidanceAgentStatus["state"], string>> = {
  active: "active", paused_by_switch: "paused", not_installed: "not installed", partial: "partial", needs_trust: "needs trust", disabled_by_user: "disabled", unsupported: "unsupported",
};
const SKILLS: Readonly<Record<AgentSkillState, string>> = { ready: "skill ready", external: "skill managed elsewhere", outdated: "skill outdated", missing: "skill missing" };

const describeAgent = ({ name, id, state, skill, reason, actionHint }: GuidanceAgentStatus): string =>
  `  - ${name} (${id}): ${STATES[state]}${skill ? `, ${SKILLS[skill.state]}` : ""} · ${reason}${actionHint ? ` — ${actionHint}` : ""}`;
function describeStatus({ enabled, agents }: GuidanceStatusPayload): readonly string[] {
  return [`OwlGate auto-guidance: ${enabled ? "enabled" : "disabled"}`, ...(agents.length === 0 ? ["  (no installed agents detected)"] : agents.map(describeAgent))];
}

/** `owlgate guidance`. */
export async function handleGuidance(
  { positionals, flags }: ParsedArgs, ctx: CliRuntimeContext, extra: Omit<GuidanceRuntimeOptions, "v1DbPath" | "env"> = {},
): Promise<CommandResult> {
  const action = (positionals[1] ?? "status").toLowerCase(), opts = { v1DbPath: ctx.v1DbPath ?? defaultV1DbPath(), ...(ctx.env ? { env: ctx.env } : {}), ...(ctx.cliVersion ? { cliVersion: ctx.cliVersion } : {}), ...extra };
  const refuse = (code: string, message: string) => errorOutput("guidance", code, message, 2, "owlgate guidance status");
  const show = (status: GuidanceStatusPayload, data: Record<string, unknown> = {}, warnings: readonly string[] = [], lines: readonly string[] = []) =>
    ({ ...okOutput("guidance", { ...data, ...status }, warnings), plainText: `${[...describeStatus(status), ...lines].join("\n")}\n` });
  if (action === "status") return show(buildGuidanceStatus(opts));
  if (action === "on" || action === "off") {
    switchGuidance(opts, action === "on");
    return show(buildGuidanceStatus(opts), { action });
  }
  if (action !== "install" && action !== "uninstall") {
    return refuse("INVALID_SUBCOMMAND", `Unknown subcommand "${action}". Usage: owlgate guidance <install|uninstall|on|off|status> [--agent <claude|antigravity|agy|codex|opencode|pi>]`);
  }
  const change = await changeGuidance(action, stringFlag(flags, "agent"), opts);
  if ("unsupported" in change) return refuse("UNSUPPORTED_AGENT", change.unsupported);
  const { status, warnings, codexTrust, ...rest } = change, { updatedPaths } = rest;
  return show(status, { action, ...rest, ...(codexTrust ? { codexTrust } : {}) }, warnings, [
    ...(updatedPaths.length > 0 ? [`Updated: ${updatedPaths.join(", ")}`] : []), ...(codexTrust ? formatCodexTrustReceipt(codexTrust) : []), ...warnings.map((w) => `Note: ${w}`),
  ]);
}
