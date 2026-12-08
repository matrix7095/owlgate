import type { CliOutput } from "../../../contracts/index.js";
import {
  discoverAntigravityHookPaths,
  discoverClaudeSettingsPaths,
  discoverCodexHookLocations,
  inspectClientGuidanceHooks,
  installClientGuidanceHooks,
  uninstallClientGuidanceHooks,
  type ClientHooksOptions,
} from "../../../adapters/fs/client-hooks.js";
import { listInstalledOrcaAgents } from "../../../adapters/orca-cli/index.js";
import { isActiveWorkerTerminalInDb, readRemindDbState } from "../../../adapters/sqlite/readonly.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import {
  isSupportedGuidanceAgent,
  normalizeGuidanceAgentId,
  summarizeAgentGuidanceStatus,
  SUPPORTED_GUIDANCE_AGENTS,
  type GuidanceAgentId,
  type GuidanceAgentStatus,
  type GuidanceStatusPayload,
} from "../../../kernel/guidance.js";
import { DEFAULT_REVIEW_CONFIG } from "../../../kernel/policy.js";
import {
  canInitiateGate,
  DEFAULT_WORKER_LIVENESS_MARGIN_MS,
} from "../../../kernel/review-loop.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

const DISPLAY_NAMES: Readonly<Record<GuidanceAgentId, string>> = {
  claude: "Claude",
  antigravity: "Antigravity",
  codex: "Codex",
};

export interface GuidanceRuntimeOptions extends ClientHooksOptions {
  readonly v1DbPath?: string;
  readonly installedAgents?: readonly { readonly id: string; readonly name: string }[];
}

export function checkGateInitiationWithDb(
  ctx: CliRuntimeContext,
  timeoutMinutes = DEFAULT_REVIEW_CONFIG.timeout_minutes,
): { readonly allowed: true } | { readonly allowed: false; readonly reason: string } {
  const env = ctx.env ?? process.env;
  const dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  const handle = env["ORCA_TERMINAL_HANDLE"]?.trim();
  const maxAgeMs = timeoutMinutes * 60_000 + DEFAULT_WORKER_LIVENESS_MARGIN_MS;
  const isActiveWorkerTerminal = handle
    ? isActiveWorkerTerminalInDb(dbPath, handle, Date.now(), maxAgeMs)
    : false;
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

  // Fallback when Orca CLI is temporarily unreachable: detect supported agents by config dirs.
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
    targets: detectedSupported.length > 0 ? detectedSupported : SUPPORTED_GUIDANCE_AGENTS,
  };
}

export function handleGuidance(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
  extraOpts?: { readonly installedAgents?: readonly { readonly id: string; readonly name: string }[]; readonly homeDir?: string; readonly platform?: NodeJS.Platform },
): { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string } {
  const sub = (args.positionals[1] ?? "status").toLowerCase();
  const dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  const baseOpts: GuidanceRuntimeOptions = {
    v1DbPath: dbPath,
    ...(ctx.env ? { env: ctx.env } : {}),
    ...(extraOpts?.installedAgents ? { installedAgents: extraOpts.installedAgents } : {}),
    ...(extraOpts?.homeDir ? { homeDir: extraOpts.homeDir } : {}),
    ...(extraOpts?.platform ? { platform: extraOpts.platform } : {}),
  };

  if (sub === "status") {
    const status = buildGuidanceStatus(baseOpts);
    const res = okOutput("guidance", { ...status });
    return { ...res, plainText: formatGuidanceStatusText(status) };
  }

  if (sub === "on" || sub === "off") {
    const store = new SqliteV1Store(dbPath);
    try {
      store.setSetting("guidance", sub === "on" ? "1" : "0");
    } finally {
      store.close();
    }
    const status = buildGuidanceStatus(baseOpts);
    const res = okOutput("guidance", { action: sub, ...status });
    return { ...res, plainText: formatGuidanceStatusText(status) };
  }

  if (sub === "install" || sub === "uninstall") {
    const explicitAgent = stringFlag(args.flags, "agent");
    const installed = discoverInstalledAgentsForGuidance(baseOpts);
    const targetRes = resolveTargetAgents(explicitAgent, installed);
    if (!targetRes.ok) {
      return errorOutput("guidance", "UNSUPPORTED_AGENT", targetRes.error, 2);
    }

    const updatedPaths: string[] = [];
    const warnings: string[] = [];
    let preservedInertSlots = 0;

    for (const agentId of targetRes.targets) {
      const res =
        sub === "install"
          ? installClientGuidanceHooks(agentId, baseOpts)
          : uninstallClientGuidanceHooks(agentId, baseOpts);
      updatedPaths.push(...res.updatedPaths);
      preservedInertSlots += res.preservedInertSlots;
      warnings.push(...res.warnings);
    }

    if (sub === "install") {
      const store = new SqliteV1Store(dbPath);
      try {
        store.setSetting("guidance", "1");
      } finally {
        store.close();
      }
    }

    const status = buildGuidanceStatus(baseOpts);
    const res = okOutput(
      "guidance",
      {
        action: sub,
        targets: targetRes.targets,
        updatedPaths,
        preservedInertSlots,
        ...status,
      },
      warnings,
    );
    const warnLines = warnings.map((w) => `注意：${w}`);
    return {
      ...res,
      plainText: `${formatGuidanceStatusText(status)}${warnLines.length > 0 ? `${warnLines.join("\n")}\n` : ""}`,
    };
  }

  return errorOutput(
    "guidance",
    "INVALID_SUBCOMMAND",
    `未知子命令 "${sub}"。用法：owlgate guidance <install|uninstall|on|off|status> [--agent <claude|antigravity|codex>]`,
    2,
  );
}
