import { existsSync } from "node:fs";
import type { CliOutput } from "../../../contracts/index.js";
import {
  discoverAntigravityHookPaths, discoverClaudeSettingsPaths, discoverCodexHookLocations, discoverOpenCodePluginPaths, discoverPiExtensionPaths,
  inspectClientGuidanceHooks, installClientGuidanceHooks, trustInstalledCodexHooks, uninstallClientGuidanceHooks,
  type ClientHooksOptions,
} from "../../../adapters/fs/client-hooks.js";
import { loadPolicy } from "../../../adapters/fs/policy.js";
import { resolveRepoRoot } from "../../../adapters/git/index.js";
import { listInstalledOrcaAgents } from "../../../adapters/orca-cli/index.js";
import { readRemindDbState } from "../../../adapters/sqlite/readonly.js";
import { defaultV1DbPath } from "../../../adapters/sqlite/store.js";
import {
  formatCodexTrustReceipt, isSupportedGuidanceAgent, normalizeGuidanceAgentId, summarizeAgentGuidanceStatus,
  SUPPORTED_GUIDANCE_AGENTS, type CodexTrustReceipt, type GuidanceAgentId, type GuidanceAgentStatus, type GuidanceStatusPayload,
} from "../../../kernel/guidance.js";
import { listOrcaEnvHandles } from "../../../kernel/orca-handle.js";
import { DEFAULT_REVIEW_CONFIG, resolveReviewConfig } from "../../../kernel/policy.js";
import { canInitiateGate, DEFAULT_WORKER_LIVENESS_MARGIN_MS, isRunningCaseFresh } from "../../../kernel/review-loop.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { withV1Store } from "./review-helpers.js";

const DISPLAY_NAMES: Readonly<Record<GuidanceAgentId, string>> = { claude: "Claude", antigravity: "Antigravity", codex: "Codex", opencode: "OpenCode", pi: "Pi" };
const STATE_LABELS: Readonly<Record<GuidanceAgentStatus["state"], string>> = {
  active: "active", paused_by_switch: "paused", not_installed: "not installed",
  partial: "partial", needs_trust: "needs trust", disabled_by_user: "disabled", unsupported: "unsupported",
};

export interface GuidanceRuntimeOptions extends ClientHooksOptions {
  readonly v1DbPath?: string;
  readonly installedAgents?: readonly { readonly id: string; readonly name: string }[];
}

export function resolveWorkerLivenessMaxAgeMs(
  dirs: readonly (string | null | undefined)[], env?: Readonly<Record<string, string | undefined>>, explicitTimeoutMinutes?: number,
): number {
  if (explicitTimeoutMinutes !== undefined) return explicitTimeoutMinutes * 60_000 + DEFAULT_WORKER_LIVENESS_MARGIN_MS;
  for (const dir of dirs) {
    if (!dir || !existsSync(dir)) continue;
    let policyRoot = dir;
    try { policyRoot = resolveRepoRoot(dir); } catch {}
    const loaded = loadPolicy(policyRoot, env ? { env } : undefined);
    if (loaded.ok) return resolveReviewConfig(loaded.policy).timeout_minutes * 60_000 + DEFAULT_WORKER_LIVENESS_MARGIN_MS;
  }
  return DEFAULT_REVIEW_CONFIG.timeout_minutes * 60_000 + DEFAULT_WORKER_LIVENESS_MARGIN_MS;
}

export function checkGateInitiationWithDb(
  ctx: CliRuntimeContext, explicitTimeoutMinutes?: number,
): { readonly allowed: true } | { readonly allowed: false; readonly reason: string } {
  const env = ctx.env ?? process.env, dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  let isActiveWorkerTerminal = false;
  for (const handle of listOrcaEnvHandles(env)) {
    const active = readRemindDbState(dbPath, { terminalHandle: handle })?.activeWorkerRound;
    if (active && isRunningCaseFresh(active.updatedAt || active.startedAt, Date.now(), resolveWorkerLivenessMaxAgeMs([active.worktreePath, ctx.cwd], env, explicitTimeoutMinutes))) {
      isActiveWorkerTerminal = true;
      break;
    }
  }
  return canInitiateGate(env, { isActiveWorkerTerminal });
}

function discoverInstalledAgents(opts?: GuidanceRuntimeOptions): readonly { readonly id: string; readonly name: string }[] {
  const fromOrca = opts?.installedAgents ?? listInstalledOrcaAgents();
  if (fromOrca.length > 0) {
    const seen = new Set<string>(), out: { readonly id: string; readonly name: string }[] = [];
    for (const a of fromOrca) {
      const norm = normalizeGuidanceAgentId(a.id);
      if (!seen.has(norm)) { seen.add(norm); out.push({ id: norm, name: a.name || norm }); }
    }
    return out;
  }
  return [
    ...(discoverClaudeSettingsPaths(opts).length ? [{ id: "claude", name: DISPLAY_NAMES.claude }] : []),
    ...(discoverAntigravityHookPaths(opts).length ? [{ id: "antigravity", name: DISPLAY_NAMES.antigravity }] : []),
    ...(discoverCodexHookLocations(opts).present ? [{ id: "codex", name: DISPLAY_NAMES.codex }] : []),
    ...(discoverOpenCodePluginPaths(opts).length ? [{ id: "opencode", name: DISPLAY_NAMES.opencode }] : []),
    ...(discoverPiExtensionPaths(opts).length ? [{ id: "pi", name: DISPLAY_NAMES.pi }] : []),
  ];
}

export function buildGuidanceStatus(opts?: GuidanceRuntimeOptions): GuidanceStatusPayload {
  const guidanceEnabled = readRemindDbState(opts?.v1DbPath ?? defaultV1DbPath(), {})?.guidanceSetting !== "0";
  const agents = discoverInstalledAgents(opts).map((a) => {
    const id = normalizeGuidanceAgentId(a.id);
    return isSupportedGuidanceAgent(id)
      ? summarizeAgentGuidanceStatus({ id, name: a.name || DISPLAY_NAMES[id], guidanceEnabled, configPaths: inspectClientGuidanceHooks(id, { ...opts, agentInstalled: true }) })
      : summarizeAgentGuidanceStatus({ id, name: a.name, guidanceEnabled, configPaths: [] });
  });
  return { enabled: guidanceEnabled, agents };
}

const formatStatusText = (s: GuidanceStatusPayload): string =>
  `${[
    `OwlGate auto-guidance: ${s.enabled ? "enabled" : "disabled"}`,
    ...(s.agents.length === 0 ? ["  (no installed agents detected)"] : s.agents.map((a) => `  - ${a.name} (${a.id}): ${STATE_LABELS[a.state]} · ${a.reason}${a.actionHint ? ` — ${a.actionHint}` : ""}`)),
  ].join("\n")}\n`;

export async function handleGuidance(
  args: ParsedArgs, ctx: CliRuntimeContext, extraOpts?: Omit<GuidanceRuntimeOptions, "v1DbPath" | "env">,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const sub = (args.positionals[1] ?? "status").toLowerCase(), dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  const baseOpts: GuidanceRuntimeOptions = { v1DbPath: dbPath, ...(ctx.env ? { env: ctx.env } : {}), ...(extraOpts ?? {}) };
  let cached: readonly { readonly id: string; readonly name: string }[] | null = null;
  const getAgents = () => (cached ??= discoverInstalledAgents(baseOpts));
  const setGuidance = (val: "0" | "1") => withV1Store(dbPath, (s) => s.setSetting("guidance", val));
  const render = (extra: Record<string, unknown> = {}, warnings?: readonly string[], extraLines: readonly string[] = []) => {
    const status = buildGuidanceStatus({ ...baseOpts, installedAgents: getAgents() });
    return { ...okOutput("guidance", { ...extra, ...status }, warnings), plainText: `${formatStatusText(status)}${extraLines.length ? `${extraLines.join("\n")}\n` : ""}` };
  };

  if (sub === "status") return render();
  if (sub === "on" || sub === "off") { setGuidance(sub === "on" ? "1" : "0"); return render({ action: sub }); }
  if (sub === "install" || sub === "uninstall") {
    const explicit = stringFlag(args.flags, "agent");
    let targets: readonly GuidanceAgentId[];
    if (explicit !== undefined) {
      const norm = normalizeGuidanceAgentId(explicit);
      if (!isSupportedGuidanceAgent(norm)) {
        return errorOutput("guidance", "UNSUPPORTED_AGENT", `Unsupported agent "${explicit}". Supported: ${SUPPORTED_GUIDANCE_AGENTS.join(", ")} (alias: agy).`, 2, "owlgate guidance status");
      }
      targets = [norm];
    } else targets = getAgents().map((a) => normalizeGuidanceAgentId(a.id)).filter((id): id is GuidanceAgentId => isSupportedGuidanceAgent(id));

    const updatedPaths: string[] = [], warnings: string[] = [];
    let preservedInertSlots = 0, codexTrust: CodexTrustReceipt | undefined;
    for (const id of targets) {
      const r = sub === "install" ? installClientGuidanceHooks(id, baseOpts) : uninstallClientGuidanceHooks(id, baseOpts);
      updatedPaths.push(...r.updatedPaths); preservedInertSlots += r.preservedInertSlots; warnings.push(...r.warnings);
      if (r.codexPending) codexTrust = await trustInstalledCodexHooks(r.codexPending, baseOpts);
    }
    if (targets.length === 0) warnings.push(`No installed agents supporting auto-guidance detected on this host; no client config ${sub === "install" ? "written" : "modified"}.`);
    else if (sub === "install") setGuidance("1");

    return render(
      { action: sub, targets, updatedPaths, preservedInertSlots, ...(codexTrust ? { codexTrust } : {}) },
      warnings,
      [...(updatedPaths.length ? [`Updated: ${updatedPaths.join(", ")}`] : []), ...(codexTrust ? formatCodexTrustReceipt(codexTrust) : []), ...warnings.map((w) => `Note: ${w}`)],
    );
  }
  return errorOutput("guidance", "INVALID_SUBCOMMAND", `Unknown subcommand "${sub}". Usage: owlgate guidance <install|uninstall|on|off|status> [--agent <claude|antigravity|agy|codex|opencode|pi>]`, 2, "owlgate guidance status");
}
