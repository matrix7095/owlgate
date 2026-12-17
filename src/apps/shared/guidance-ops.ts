import { existsSync } from "node:fs";
import {
  discoverAntigravityHookPaths, discoverClaudeSettingsPaths, discoverCodexHookLocations, discoverOpenCodePluginPaths, discoverPiExtensionPaths,
  inspectClientGuidanceHooks, installClientGuidanceHooks, trustInstalledCodexHooks, uninstallClientGuidanceHooks,
  type ClientHooksOptions,
} from "../../adapters/fs/client-hooks.js";
import { inspectAgentSkill, installAgentSkill, uninstallAgentSkill } from "../../adapters/fs/agent-skill.js";
import { loadPolicy } from "../../adapters/fs/policy.js";
import { resolveRepoRoot } from "../../adapters/git/index.js";
import { listInstalledOrcaAgents } from "../../adapters/orca-cli/index.js";
import { readRemindDbState } from "../../adapters/sqlite/readonly.js";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import {
  formatCodexTrustReceipt, isSupportedGuidanceAgent, normalizeGuidanceAgentId, summarizeAgentGuidanceStatus,
  SUPPORTED_GUIDANCE_AGENTS, type AgentSkillState, type CodexTrustReceipt, type GuidanceAgentId, type GuidanceAgentStatus, type GuidanceStatusPayload,
} from "../../kernel/guidance.js";
import { listOrcaEnvHandles } from "../../kernel/orca-handle.js";
import { DEFAULT_REVIEW_CONFIG, resolveReviewConfig } from "../../kernel/policy.js";
import { canInitiateGate, DEFAULT_WORKER_LIVENESS_MARGIN_MS, isRunningCaseFresh } from "../../kernel/review-loop.js";

const DISPLAY_NAMES: Readonly<Record<GuidanceAgentId, string>> = { claude: "Claude", antigravity: "Antigravity", codex: "Codex", opencode: "OpenCode", pi: "Pi" };
const STATE_LABELS: Readonly<Record<GuidanceAgentStatus["state"], string>> = {
  active: "active", paused_by_switch: "paused", not_installed: "not installed",
  partial: "partial", needs_trust: "needs trust", disabled_by_user: "disabled", unsupported: "unsupported",
};

export interface GuidanceRuntimeOptions extends ClientHooksOptions {
  readonly v1DbPath?: string;
  readonly cliVersion?: string;
  readonly installedAgents?: readonly { readonly id: string; readonly name: string }[];
}

export interface GateInitiationContext {
  readonly cwd: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly v1DbPath?: string;
}

export interface ExecuteGuidanceActionInput extends Omit<GuidanceRuntimeOptions, "v1DbPath" | "env"> {
  readonly action: string;
  readonly agent?: string;
  readonly v1DbPath?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export type ExecuteGuidanceActionResult =
  | {
      readonly ok: true;
      readonly status: GuidanceStatusPayload;
      readonly data: Record<string, unknown>;
      readonly warnings: readonly string[];
      readonly plainText: string;
      readonly codexTrust?: CodexTrustReceipt;
    }
  | {
      readonly ok: false;
      readonly code: "UNSUPPORTED_AGENT" | "INVALID_SUBCOMMAND";
      readonly message: string;
      readonly exitCode: number;
      readonly nextCommand: string;
    };

function withV1Store<T>(dbPath: string, fn: (store: SqliteV1Store) => T): T {
  const store = new SqliteV1Store(dbPath);
  try { return fn(store); } finally { store.close(); }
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
  ctx: GateInitiationContext, explicitTimeoutMinutes?: number,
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

export function discoverInstalledAgents(opts?: GuidanceRuntimeOptions): readonly { readonly id: string; readonly name: string }[] {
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
      ? {
          ...summarizeAgentGuidanceStatus({ id, name: a.name || DISPLAY_NAMES[id], guidanceEnabled, configPaths: inspectClientGuidanceHooks(id, { ...opts, agentInstalled: true }) }),
          skill: inspectAgentSkill(id, opts),
        }
      : summarizeAgentGuidanceStatus({ id, name: a.name, guidanceEnabled, configPaths: [] });
  });
  return { enabled: guidanceEnabled, agents };
}

const SKILL_LABELS: Readonly<Record<AgentSkillState, string>> = {
  ready: "skill ready", external: "skill managed elsewhere", outdated: "skill outdated", missing: "skill missing",
};

const formatStatusText = (s: GuidanceStatusPayload): string =>
  `${[
    `OwlGate auto-guidance: ${s.enabled ? "enabled" : "disabled"}`,
    ...(s.agents.length === 0 ? ["  (no installed agents detected)"] : s.agents.map((a) => `  - ${a.name} (${a.id}): ${STATE_LABELS[a.state]}${a.skill ? `, ${SKILL_LABELS[a.skill.state]}` : ""} · ${a.reason}${a.actionHint ? ` — ${a.actionHint}` : ""}`)),
  ].join("\n")}\n`;

export async function executeGuidanceAction(input: ExecuteGuidanceActionInput): Promise<ExecuteGuidanceActionResult> {
  const sub = input.action.toLowerCase();
  const dbPath = input.v1DbPath ?? defaultV1DbPath();
  const { action: _action, agent: explicit, ...restOpts } = input;
  const baseOpts: GuidanceRuntimeOptions = { ...restOpts, v1DbPath: dbPath };
  let cached: readonly { readonly id: string; readonly name: string }[] | null = null;
  const getAgents = () => (cached ??= discoverInstalledAgents(baseOpts));
  const setGuidance = (val: "0" | "1") => withV1Store(dbPath, (s) => s.setSetting("guidance", val));
  const render = (extra: Record<string, unknown> = {}, warnings: readonly string[] = [], extraLines: readonly string[] = [], codexTrust?: CodexTrustReceipt): ExecuteGuidanceActionResult => {
    const status = buildGuidanceStatus({ ...baseOpts, installedAgents: getAgents() });
    return {
      ok: true,
      status,
      data: { ...extra, ...status },
      warnings,
      plainText: `${formatStatusText(status)}${extraLines.length ? `${extraLines.join("\n")}\n` : ""}`,
      ...(codexTrust ? { codexTrust } : {}),
    };
  };

  if (sub === "status") return render();
  if (sub === "on" || sub === "off") { setGuidance(sub === "on" ? "1" : "0"); return render({ action: sub }); }
  if (sub === "install" || sub === "uninstall") {
    let targets: readonly GuidanceAgentId[];
    if (explicit !== undefined) {
      const norm = normalizeGuidanceAgentId(explicit);
      if (!isSupportedGuidanceAgent(norm)) {
        return {
          ok: false,
          code: "UNSUPPORTED_AGENT",
          message: `Unsupported agent "${explicit}". Supported: ${SUPPORTED_GUIDANCE_AGENTS.join(", ")} (alias: agy).`,
          exitCode: 2,
          nextCommand: "owlgate guidance status",
        };
      }
      targets = [norm];
    } else targets = getAgents().map((a) => normalizeGuidanceAgentId(a.id)).filter((id): id is GuidanceAgentId => isSupportedGuidanceAgent(id));

    const updatedPaths: string[] = [], warnings: string[] = [];
    let preservedInertSlots = 0, codexTrust: CodexTrustReceipt | undefined;
    const hooked = (id: GuidanceAgentId) => inspectClientGuidanceHooks(id, baseOpts).some((p) => p.installed);
    const addsHooks = sub === "install" && targets.some((id) => !hooked(id));
    for (const id of targets) {
      const r = sub === "install" ? installClientGuidanceHooks(id, baseOpts) : uninstallClientGuidanceHooks(id, baseOpts);
      updatedPaths.push(...r.updatedPaths); preservedInertSlots += r.preservedInertSlots; warnings.push(...r.warnings);
      if (r.codexPending) codexTrust = await trustInstalledCodexHooks(r.codexPending, baseOpts);
      const skill = sub === "install" ? installAgentSkill(id, baseOpts) : uninstallAgentSkill(id, SUPPORTED_GUIDANCE_AGENTS.filter((other) => other !== id && hooked(other)), baseOpts);
      updatedPaths.push(...skill.updatedPaths); warnings.push(...skill.warnings);
    }
    if (targets.length === 0) warnings.push(`No installed agents supporting auto-guidance detected on this host; no client config ${sub === "install" ? "written" : "modified"}.`);
    else if (addsHooks) setGuidance("1");

    return render(
      { action: sub, targets, updatedPaths, preservedInertSlots, ...(codexTrust ? { codexTrust } : {}) },
      warnings,
      [...(updatedPaths.length ? [`Updated: ${updatedPaths.join(", ")}`] : []), ...(codexTrust ? formatCodexTrustReceipt(codexTrust) : []), ...warnings.map((w) => `Note: ${w}`)],
      codexTrust,
    );
  }
  return {
    ok: false,
    code: "INVALID_SUBCOMMAND",
    message: `Unknown subcommand "${sub}". Usage: owlgate guidance <install|uninstall|on|off|status> [--agent <claude|antigravity|agy|codex|opencode|pi>]`,
    exitCode: 2,
    nextCommand: "owlgate guidance status",
  };
}
