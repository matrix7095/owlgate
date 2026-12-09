import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { inferModelFamily, isSupportedGateAgent } from "../../kernel/model-family.js";
import type { OrcaModelInfo, OrcaWorktreeAgent } from "../../ports/orca.js";

export type ModelCatalogEntry = OrcaModelInfo;

export const MIN_ORCA_VERSION = "1.4.290";

export function isOrcaVersionSupported(version: string): boolean {
  const parse = (v: string) => /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim())?.slice(1, 4).map(Number) ?? null;
  const cur = parse(version);
  const min = parse(MIN_ORCA_VERSION);
  if (!cur || !min) return false;
  for (let i = 0; i < 3; i += 1) if (cur[i] !== min[i]) return cur[i]! > min[i]!;
  return true;
}

// GUI apps and non-login SSH shells do not put Orca's CLI dir on PATH, so probe known install paths.
export function resolveOrcaCliBin(platform: NodeJS.Platform = process.platform, homeDir = homedir()): string {
  const candidates: string[] = [];
  const dataDir = process.env["ORCA_USER_DATA_PATH"];
  if (dataDir) {
    candidates.push(
      ...(platform === "win32"
        ? [join(dataDir, "cli", "bin", "orca.exe"), join(dataDir, "cli", "bin", "orca.cmd")]
        : [join(dataDir, "cli", "bin", "orca")]),
    );
  }
  if (platform === "darwin") {
    candidates.push(
      join(homeDir, "Library", "Application Support", "orca", "cli", "bin", "orca"),
      "/Applications/Orca.app/Contents/Resources/cli/bin/orca",
      "/opt/homebrew/bin/orca",
      "/usr/local/bin/orca",
      join(homeDir, ".local", "bin", "orca"),
    );
  } else if (platform === "win32") {
    const appData = process.env["APPDATA"] ?? join(homeDir, "AppData", "Roaming");
    const localAppData = process.env["LOCALAPPDATA"] ?? join(homeDir, "AppData", "Local");
    candidates.push(
      join(appData, "orca", "cli", "bin", "orca.exe"),
      join(appData, "orca", "cli", "bin", "orca.cmd"),
      // Where the Windows installer puts the CLI; it is not on a worker's PATH.
      join(localAppData, "Programs", "orca", "resources", "bin", "orca.exe"),
    );
  } else {
    const xdg = process.env["XDG_CONFIG_HOME"] ?? join(homeDir, ".config");
    candidates.push(join(xdg, "orca", "cli", "bin", "orca"), join(homeDir, ".local", "bin", "orca"), "/usr/local/bin/orca");
  }
  return candidates.find((p) => existsSync(p)) ?? "orca";
}

export interface OrcaExecFn {
  (args: readonly string[]): string | null;
}

function defaultOrcaExec(args: readonly string[]): string | null {
  const res = spawnSync(resolveOrcaCliBin(), [...args], { encoding: "utf8", timeout: 10_000 });
  if (res.status !== 0 || !res.stdout) return null;
  return res.stdout.trim();
}

export function getOrcaVersion(execFn: OrcaExecFn = defaultOrcaExec): string | null {
  return execFn(["--version"]);
}

export function parseInstalledAgents(jsonRaw: string): readonly { readonly id: string; readonly name: string }[] {
  const parsed = JSON.parse(jsonRaw) as {
    ok?: boolean;
    result?: { agents?: Array<{ id?: string; name?: string }> };
  };
  if (!parsed.ok || !Array.isArray(parsed.result?.agents)) return [];
  return parsed.result.agents
    .filter((a): a is { id: string; name: string } => typeof a.id === "string" && typeof a.name === "string");
}

const SUPPORTED_EFFORT_VALUES = new Set(["low", "medium", "high", "xhigh"]);

export function parseAgentModels(
  agentId: string,
  jsonRaw: string,
): readonly ModelCatalogEntry[] {
  const parsed = JSON.parse(jsonRaw) as {
    ok?: boolean;
    result?: { models?: Array<{ id?: string; resolvedModel?: string; efforts?: Array<{ value?: unknown }> }> };
  };
  if (!parsed.ok || !Array.isArray(parsed.result?.models)) return [];
  const entries: ModelCatalogEntry[] = [];
  for (const m of parsed.result.models) {
    const id = m.id ?? m.resolvedModel;
    if (!id || id === "default" || id.split("/").includes("group")) continue;
    const efforts = Array.isArray(m.efforts)
      ? Array.from(
          new Set(
            m.efforts
              .map((e) => (e && typeof e === "object" ? e.value : undefined))
              .filter((v): v is "low" | "medium" | "high" | "xhigh" => typeof v === "string" && SUPPORTED_EFFORT_VALUES.has(v)),
          ),
        )
      : undefined;
    entries.push({
      agent: agentId,
      model: id,
      family: inferModelFamily(id),
      ...(efforts !== undefined ? { efforts } : {}),
    });
  }
  return entries;
}

export function listInstalledOrcaAgents(
  environment?: string,
  execFn: OrcaExecFn = defaultOrcaExec,
): readonly { readonly id: string; readonly name: string }[] {
  const envArgs = environment ? ["--environment", environment] : [];
  const installedRaw = execFn(["agent", "installed", ...envArgs, "--json"]);
  if (!installedRaw) return [];
  try {
    return parseInstalledAgents(installedRaw);
  } catch {
    return [];
  }
}

export function discoverOrcaModelCatalog(
  environment?: string,
  execFn: OrcaExecFn = defaultOrcaExec,
): readonly ModelCatalogEntry[] {
  const envArgs = environment ? ["--environment", environment] : [];
  const catalog: ModelCatalogEntry[] = [];
  for (const agent of listInstalledOrcaAgents(environment, execFn)) {
    if (!isSupportedGateAgent(agent.id)) continue;
    const modelsRaw = execFn(["agent", "models", "--agent", agent.id, ...envArgs, "--json"]);
    if (modelsRaw) catalog.push(...parseAgentModels(agent.id, modelsRaw));
  }
  return catalog;
}

export function parseWorktreeAgents(jsonRaw: string): readonly OrcaWorktreeAgent[] {
  try {
    const parsed = JSON.parse(jsonRaw) as { ok?: boolean; result?: { agents?: Record<string, unknown>[] } };
    if (!parsed.ok || !Array.isArray(parsed.result?.agents)) return [];
    const out: OrcaWorktreeAgent[] = [];
    for (const a of parsed.result.agents) {
      if (typeof a["agent"] !== "string" || !a["agent"].trim()) continue;
      const item: Record<string, string> = { agent: a["agent"] };
      for (const k of ["model", "state", "paneKey", "title", "orcaSessionId", "sessionId"] as const) {
        if (typeof a[k] === "string") item[k] = a[k];
      }
      out.push(item as unknown as OrcaWorktreeAgent);
    }
    return out;
  } catch {
    return [];
  }
}

export function listOrcaWorktreeAgents(
  worktree = "current",
  execFn: OrcaExecFn = defaultOrcaExec,
): readonly OrcaWorktreeAgent[] {
  const raw = execFn(["agent", "list", "--worktree", worktree, "--json"]);
  return raw ? parseWorktreeAgents(raw) : [];
}

export { OrcaCliPort, parseOrcaInboxMessages, type OrcaCliPortOptions } from "./port.js";
export {
  buildCheckMessagesArgs,
  buildWorkerReadArgs,
  buildWorkerReleaseArgs,
  buildWorkerStartArgs,
  buildWorkerStopArgs,
  classifyReceipt,
  deriveRetryRequestUUID,
  isRecoverableStartUnknown,
  type ClassifiedReceipt,
  type RawProcessOutcome,
  type RecoverableStartUnknown,
  type StartOutcomeLike,
} from "./receipt.js";
