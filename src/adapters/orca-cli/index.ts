import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { inferModelFamily, isSupportedGateAgent } from "../../kernel/model-family.js";
import type { ModelCatalogEntry } from "../../kernel/seams.js";
import type { OrcaWorktreeAgent } from "../../ports/orca.js";

export const MIN_ORCA_VERSION = "1.4.290";

export function isOrcaVersionSupported(version: string): boolean {
  const parse = (v: string): [number, number, number] | null => {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };
  const current = parse(version);
  const minimum = parse(MIN_ORCA_VERSION);
  if (!current || !minimum) return false;
  if (current[0] !== minimum[0]) return current[0] > minimum[0];
  if (current[1] !== minimum[1]) return current[1] > minimum[1];
  return current[2] >= minimum[2];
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

export function defaultOrcaExec(args: readonly string[]): string | null {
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

export function discoverOrcaModelCatalog(
  environment?: string,
  execFn: OrcaExecFn = defaultOrcaExec,
): readonly ModelCatalogEntry[] {
  const envArgs = environment ? ["--environment", environment] : [];
  const installedRaw = execFn(["agent", "installed", ...envArgs, "--json"]);
  if (!installedRaw) return [];
  const agents = parseInstalledAgents(installedRaw);
  const catalog: ModelCatalogEntry[] = [];
  for (const agent of agents) {
    if (!isSupportedGateAgent(agent.id)) continue;
    const modelsRaw = execFn(["agent", "models", "--agent", agent.id, ...envArgs, "--json"]);
    if (!modelsRaw) continue;
    catalog.push(...parseAgentModels(agent.id, modelsRaw));
  }
  return catalog;
}

export function mergeWorktreeBadgeComment(existingComment: string, badge: string): string {
  const stripped = existingComment.replace(/^\[owlgate:[^\]]*\]\s*/u, "").trim();
  const prefix = `[owlgate: ${badge}]`;
  return stripped.length > 0 ? `${prefix} ${stripped}` : prefix;
}

export function updateWorktreeBadge(
  worktreeSelector: string,
  existingComment: string,
  badge: string,
): boolean {
  const nextComment = mergeWorktreeBadgeComment(existingComment, badge);
  try {
    execFileSync(resolveOrcaCliBin(), ["worktree", "set", "--worktree", worktreeSelector, "--comment", nextComment], {
      stdio: "ignore",
      timeout: 5_000,
    });
    return true;
  } catch {
    return false;
  }
}

export function createOrcaTerminalWorker(input: {
  readonly worktreeSelector: string;
  readonly title: string;
  readonly command: string;
}): { readonly ok: boolean; readonly terminalId: string | null } {
  try {
    const out = execFileSync(
      resolveOrcaCliBin(),
      [
        "terminal",
        "create",
        "--worktree",
        input.worktreeSelector,
        "--title",
        input.title,
        "--command",
        input.command,
        "--json",
      ],
      { encoding: "utf8", timeout: 10_000 },
    );
    const parsed = JSON.parse(out) as { ok?: boolean; result?: { id?: string } };
    return { ok: Boolean(parsed.ok), terminalId: parsed.result?.id ?? null };
  } catch {
    return { ok: false, terminalId: null };
  }
}

export function parseWorktreeAgents(jsonRaw: string): readonly OrcaWorktreeAgent[] {
  let parsed: {
    ok?: boolean;
    result?: {
      agents?: Array<{
        agent?: unknown;
        model?: unknown;
        state?: unknown;
        paneKey?: unknown;
        title?: unknown;
        orcaSessionId?: unknown;
        sessionId?: unknown;
      }>;
    };
  };
  try {
    parsed = JSON.parse(jsonRaw) as typeof parsed;
  } catch {
    return [];
  }
  if (!parsed.ok || !Array.isArray(parsed.result?.agents)) return [];
  const out: OrcaWorktreeAgent[] = [];
  for (const a of parsed.result.agents) {
    if (typeof a.agent !== "string" || !a.agent.trim()) continue;
    out.push({
      agent: a.agent,
      ...(typeof a.model === "string" ? { model: a.model } : {}),
      ...(typeof a.state === "string" ? { state: a.state } : {}),
      ...(typeof a.paneKey === "string" ? { paneKey: a.paneKey } : {}),
      ...(typeof a.title === "string" ? { title: a.title } : {}),
      ...(typeof a.orcaSessionId === "string" ? { orcaSessionId: a.orcaSessionId } : {}),
      ...(typeof a.sessionId === "string" ? { sessionId: a.sessionId } : {}),
    });
  }
  return out;
}

export function listOrcaWorktreeAgents(
  worktree = "current",
  execFn: OrcaExecFn = defaultOrcaExec,
): readonly OrcaWorktreeAgent[] {
  const raw = execFn(["agent", "list", "--worktree", worktree, "--json"]);
  if (!raw) return [];
  return parseWorktreeAgents(raw);
}

export { OrcaCliPort, type OrcaCliPortOptions } from "./port.js";
export {
  buildWorkerReadArgs,
  buildWorkerStartArgs,
  classifyReceipt,
  deriveRetryRequestUUID,
  isRecoverableStartUnknown,
  type ClassifiedReceipt,
  type RawProcessOutcome,
  type RecoverableStartUnknown,
  type StartOutcomeLike,
} from "./receipt.js";
