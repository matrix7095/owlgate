import { existsSync } from "node:fs";
import type { CliOutput } from "../../../contracts/index.js";
import {
  discoverAntigravityHookPaths,
  discoverClaudeSettingsPaths,
  discoverCodexHookLocations,
  discoverOpenCodePluginPaths,
  inspectClientGuidanceHooks,
  installClientGuidanceHooks,
  trustInstalledCodexHooks,
  uninstallClientGuidanceHooks,
  type ClientHooksOptions,
} from "../../../adapters/fs/client-hooks.js";
import { loadPolicy } from "../../../adapters/fs/policy.js";
import { resolveRepoRoot } from "../../../adapters/git/index.js";
import { listInstalledOrcaAgents } from "../../../adapters/orca-cli/index.js";
import { readRemindDbState } from "../../../adapters/sqlite/readonly.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import {
  formatCodexTrustReceipt,
  isSupportedGuidanceAgent,
  normalizeGuidanceAgentId,
  summarizeAgentGuidanceStatus,
  SUPPORTED_GUIDANCE_AGENTS,
  type CodexTrustReceipt,
  type GuidanceAgentId,
  type GuidanceAgentStatus,
  type GuidanceStatusPayload,
} from "../../../kernel/guidance.js";
import { DEFAULT_REVIEW_CONFIG, resolveReviewConfig } from "../../../kernel/policy.js";
import {
  canInitiateGate,
  DEFAULT_WORKER_LIVENESS_MARGIN_MS,
  isRunningCaseFresh,
} from "../../../kernel/review-loop.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

const DISPLAY_NAMES: Readonly<Record<GuidanceAgentId, string>> = {
  claude: "Claude",
  antigravity: "Antigravity",
  codex: "Codex",
  opencode: "OpenCode",
};

export interface GuidanceRuntimeOptions extends ClientHooksOptions {
  readonly v1DbPath?: string;
  readonly installedAgents?: readonly { readonly id: string; readonly name: string }[];
}

function resolvePolicyTimeoutMinutes(
  dir: string | null | undefined,
  env?: Readonly<Record<string, string | undefined>>,
): number | null {
  if (!dir || !existsSync(dir)) return null;
  let policyRoot = dir;
  try {
    policyRoot = resolveRepoRoot(dir);
  } catch {
    policyRoot = dir;
  }
  const loaded = loadPolicy(policyRoot, env ? { env } : undefined);
  if (!loaded.ok) return null;
  return resolveReviewConfig(loaded.policy).timeout_minutes;
}

export function resolveWorkerLivenessMaxAgeMs(
  dirs: readonly (string | null | undefined)[],
  env?: Readonly<Record<string, string | undefined>>,
  explicitTimeoutMinutes?: number,
): number {
  if (explicitTimeoutMinutes !== undefined) {
    return explicitTimeoutMinutes * 60_000 + DEFAULT_WORKER_LIVENESS_MARGIN_MS;
  }
  for (const dir of dirs) {
    const minutes = resolvePolicyTimeoutMinutes(dir, env);
    if (minutes !== null) {
      return minutes * 60_000 + DEFAULT_WORKER_LIVENESS_MARGIN_MS;
    }
  }
  return DEFAULT_REVIEW_CONFIG.timeout_minutes * 60_000 + DEFAULT_WORKER_LIVENESS_MARGIN_MS;
}

export function checkGateInitiationWithDb(
  ctx: CliRuntimeContext,
  explicitTimeoutMinutes?: number,
): { readonly allowed: true } | { readonly allowed: false; readonly reason: string } {
  const env = ctx.env ?? process.env;
  const dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  const handle = env["ORCA_TERMINAL_HANDLE"]?.trim();
  let isActiveWorkerTerminal = false;
  if (handle) {
    const state = readRemindDbState(dbPath, { terminalHandle: handle });
    if (state?.activeWorkerRound) {
      const refTs = state.activeWorkerRound.updatedAt || state.activeWorkerRound.startedAt;
      const maxAgeMs = resolveWorkerLivenessMaxAgeMs(
        [state.activeWorkerRound.worktreePath, ctx.cwd],
        env,
        explicitTimeoutMinutes,
      );
      isActiveWorkerTerminal = isRunningCaseFresh(refTs, Date.now(), maxAgeMs);
    }
  }
  return canInitiateGate(env, { isActiveWorkerTerminal });
}

function discoverInstalledAgentsForGuidance(
  opts?: GuidanceRuntimeOptions,
): readonly { readonly id: string; readonly name: string }[] {
  const fromOrca = opts?.installedAgents ?? listInstalledOrcaAgents();
  if (fromOrca.length > 0) {
    const seen = new Set<string>();
    const out: { readonly id: string; readonly name: string }[] = [];
    for (const a of fromOrca) {
      const norm = normalizeGuidanceAgentId(a.id);
      if (seen.has(norm)) continue;
      seen.add(norm);
      out.push({ id: norm, name: a.name || norm });
    }
    return out;
  }

  const fallback: { readonly id: string; readonly name: string }[] = [];
  if (discoverClaudeSettingsPaths(opts).length > 0) {
    fallback.push({ id: "claude", name: DISPLAY_NAMES.claude });
  }
  if (discoverAntigravityHookPaths(opts).length > 0) {
    fallback.push({ id: "antigravity", name: DISPLAY_NAMES.antigravity });
  }
  if (discoverCodexHookLocations(opts).present) {
    fallback.push({ id: "codex", name: DISPLAY_NAMES.codex });
  }
  if (discoverOpenCodePluginPaths(opts).length > 0) {
    fallback.push({ id: "opencode", name: DISPLAY_NAMES.opencode });
  }
  return fallback;
}

export function buildGuidanceStatus(opts?: GuidanceRuntimeOptions): GuidanceStatusPayload {
  const dbPath = opts?.v1DbPath ?? defaultV1DbPath();
  const dbState = readRemindDbState(dbPath, {});
  const guidanceEnabled = dbState?.guidanceSetting !== "0";
  const installed = discoverInstalledAgentsForGuidance(opts);

  const agents: GuidanceAgentStatus[] = installed.map((agent) => {
    const normId = normalizeGuidanceAgentId(agent.id);
    if (!isSupportedGuidanceAgent(normId)) {
      return summarizeAgentGuidanceStatus({
        id: normId,
        name: agent.name,
        guidanceEnabled,
        configPaths: [],
      });
    }
    const configPaths = inspectClientGuidanceHooks(normId, {
      ...opts,
      agentInstalled: true,
    });
    return summarizeAgentGuidanceStatus({
      id: normId,
      name: agent.name || DISPLAY_NAMES[normId],
      guidanceEnabled,
      configPaths,
    });
  });

  return { enabled: guidanceEnabled, agents };
}

function formatGuidanceStatusText(status: GuidanceStatusPayload): string {
  const stateLabels: Readonly<Record<GuidanceAgentStatus["state"], string>> = {
    active: "已生效",
    paused_by_switch: "已关闭",
    not_installed: "未安装",
    partial: "部分生效",
    needs_trust: "待确认信任",
    disabled_by_user: "已被禁用",
    unsupported: "暂不支持",
  };
  const lines = [
    `OwlGate 自动提醒：${status.enabled ? "已开启" : "已关闭"}`,
    ...(status.agents.length === 0
      ? ["  (未检测到已安装 Agent)"]
      : status.agents.map((a) => {
          const hint = a.actionHint ? ` — ${a.actionHint}` : "";
          return `  - ${a.name} (${a.id}): ${stateLabels[a.state]} · ${a.reason}${hint}`;
        })),
  ];
  return `${lines.join("\n")}\n`;
}

function resolveTargetAgents(
  explicitAgentRaw: string | undefined,
  installed: readonly { readonly id: string; readonly name: string }[],
): { readonly ok: true; readonly targets: readonly GuidanceAgentId[] } | { readonly ok: false; readonly error: string } {
  if (explicitAgentRaw !== undefined) {
    const norm = normalizeGuidanceAgentId(explicitAgentRaw);
    if (!isSupportedGuidanceAgent(norm)) {
      return {
        ok: false,
        error: `不支持的 Agent "${explicitAgentRaw}"。当前支持：${SUPPORTED_GUIDANCE_AGENTS.join(", ")}。`,
      };
    }
    return { ok: true, targets: [norm] };
  }
  const detectedSupported = installed
    .map((a) => normalizeGuidanceAgentId(a.id))
    .filter((id): id is GuidanceAgentId => isSupportedGuidanceAgent(id));
  return {
    ok: true,
    targets: detectedSupported,
  };
}

function setGuidanceSetting(dbPath: string, value: "0" | "1"): void {
  const store = new SqliteV1Store(dbPath);
  try {
    store.setSetting("guidance", value);
  } finally {
    store.close();
  }
}

export async function handleGuidance(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
  extraOpts?: {
    readonly installedAgents?: readonly { readonly id: string; readonly name: string }[];
    readonly homeDir?: string;
    readonly platform?: NodeJS.Platform;
    readonly launcherInput?: ClientHooksOptions["launcherInput"];
    readonly openCodexSession?: ClientHooksOptions["openCodexSession"];
  },
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const sub = (args.positionals[1] ?? "status").toLowerCase();
  const dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  const baseOpts: GuidanceRuntimeOptions = {
    v1DbPath: dbPath,
    ...(ctx.env ? { env: ctx.env } : {}),
    ...(extraOpts?.installedAgents ? { installedAgents: extraOpts.installedAgents } : {}),
    ...(extraOpts?.homeDir ? { homeDir: extraOpts.homeDir } : {}),
    ...(extraOpts?.platform ? { platform: extraOpts.platform } : {}),
    ...(extraOpts?.launcherInput ? { launcherInput: extraOpts.launcherInput } : {}),
    ...(extraOpts?.openCodexSession ? { openCodexSession: extraOpts.openCodexSession } : {}),
  };
  let resolvedInstalledAgents: readonly { readonly id: string; readonly name: string }[] | null = null;
  const getInstalledAgents = (): readonly { readonly id: string; readonly name: string }[] => {
    if (resolvedInstalledAgents === null) {
      resolvedInstalledAgents = discoverInstalledAgentsForGuidance(baseOpts);
    }
    return resolvedInstalledAgents;
  };
  const renderResult = (
    extraData: Record<string, unknown> = {},
    warnings?: readonly string[],
    extraLines: readonly string[] = [],
  ) => {
    const status = buildGuidanceStatus({ ...baseOpts, installedAgents: getInstalledAgents() });
    return {
      ...okOutput("guidance", { ...extraData, ...status }, warnings),
      plainText: `${formatGuidanceStatusText(status)}${extraLines.length > 0 ? `${extraLines.join("\n")}\n` : ""}`,
    };
  };

  if (sub === "status") return renderResult();
  if (sub === "on" || sub === "off") {
    setGuidanceSetting(dbPath, sub === "on" ? "1" : "0");
    return renderResult({ action: sub });
  }
  if (sub === "install" || sub === "uninstall") {
    const targetRes = resolveTargetAgents(stringFlag(args.flags, "agent"), getInstalledAgents());
    if (!targetRes.ok) return errorOutput("guidance", "UNSUPPORTED_AGENT", targetRes.error, 2);

    const updatedPaths: string[] = [];
    const warnings: string[] = [];
    let preservedInertSlots = 0;
    let codexTrust: CodexTrustReceipt | undefined;
    for (const agentId of targetRes.targets) {
      const res =
        sub === "install"
          ? installClientGuidanceHooks(agentId, baseOpts)
          : uninstallClientGuidanceHooks(agentId, baseOpts);
      updatedPaths.push(...res.updatedPaths);
      preservedInertSlots += res.preservedInertSlots;
      warnings.push(...res.warnings);
      if (res.codexPending) codexTrust = await trustInstalledCodexHooks(res.codexPending, baseOpts);
    }
    if (targetRes.targets.length === 0) {
      warnings.push(
        `当前主机未检测到支持自动提醒的已安装 Agent，未${sub === "install" ? "写入" : "修改"}任何客户端配置。`,
      );
    } else if (sub === "install") {
      setGuidanceSetting(dbPath, "1");
    }
    return renderResult(
      {
        action: sub,
        targets: targetRes.targets,
        updatedPaths,
        preservedInertSlots,
        ...(codexTrust ? { codexTrust } : {}),
      },
      warnings,
      [
        ...(updatedPaths.length > 0 ? [`已更新：${updatedPaths.join("、")}`] : []),
        ...(codexTrust ? formatCodexTrustReceipt(codexTrust) : []),
        ...warnings.map((w) => `注意：${w}`),
      ],
    );
  }
  return errorOutput(
    "guidance",
    "INVALID_SUBCOMMAND",
    `未知子命令 "${sub}"。用法：owlgate guidance <install|uninstall|on|off|status> [--agent <claude|antigravity|codex|opencode>]`,
    2,
  );
}
