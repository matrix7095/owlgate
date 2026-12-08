import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  areCodexSlotsTrusted,
  inspectAntigravityHooks,
  inspectClaudeSettingsHooks,
  inspectCodexHooks,
  mergeAntigravityHooks,
  mergeClaudeSettingsHooks,
  mergeCodexHooks,
  parseCodexTrustedHookKeys,
  removeAntigravityHooks,
  removeClaudeSettingsHooks,
  removeCodexHooks,
  type GuidanceAgentId,
  type GuidanceConfigPathStatus,
} from "../../kernel/guidance.js";

export interface ClientHooksOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
  readonly platform?: NodeJS.Platform;
  readonly agentInstalled?: boolean;
}

export interface ClientHooksMutationResult {
  readonly updatedPaths: readonly string[];
  readonly preservedInertSlots: number;
  readonly warnings: readonly string[];
}

function resolveEnv(opts?: ClientHooksOptions): Readonly<Record<string, string | undefined>> {
  return opts?.env ?? process.env;
}

function resolveHome(opts?: ClientHooksOptions): string {
  if (opts?.homeDir) return opts.homeDir;
  const env = resolveEnv(opts);
  const envHome = env["HOME"]?.trim() || env["USERPROFILE"]?.trim();
  return envHome || homedir();
}

function resolvePlatform(opts?: ClientHooksOptions): NodeJS.Platform {
  return opts?.platform ?? process.platform;
}

export function resolveOrcaUserDataDir(opts?: ClientHooksOptions): string {
  const env = resolveEnv(opts);
  const explicit = env["ORCA_USER_DATA"]?.trim() || env["ORCA_USER_DATA_PATH"]?.trim();
  if (explicit) return explicit;
  const home = resolveHome(opts);
  const platform = resolvePlatform(opts);
  if (platform === "darwin") return join(home, "Library", "Application Support", "Orca");
  if (platform === "win32") {
    const appData = env["APPDATA"]?.trim();
    return appData ? join(appData, "Orca") : join(home, "AppData", "Roaming", "Orca");
  }
  const xdg = env["XDG_CONFIG_HOME"]?.trim();
  return xdg ? join(xdg, "orca") : join(home, ".config", "orca");
}

function dedupePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paths) {
    let key: string;
    try {
      key = existsSync(p) ? realpathSync(p) : resolve(p);
    } catch {
      key = resolve(p);
    }
    if (!seen.has(key)) {
      seen.add(key);
      out.push(p);
    }
  }
  return out;
}

export function discoverAntigravityHookPaths(opts?: ClientHooksOptions): string[] {
  const home = resolveHome(opts);
  const dir = join(home, ".gemini", "config");
  const filePath = join(dir, "hooks.json");
  if (existsSync(filePath) || existsSync(dir) || opts?.agentInstalled) {
    return [filePath];
  }
  return [];
}

/**
 * Exact Claude discovery rule:
 * 1. `$CLAUDE_CONFIG_DIR/settings.json` when `CLAUDE_CONFIG_DIR` is set;
 * 2. `~/.claude/settings.json` when `~/.claude` exists or `claude` is reported installed;
 * 3. every already-existing `<ORCA_USER_DATA>/claude-profiles/*\/home/settings.json` file
 *    (never creating nonexistent profile directories).
 * Deduplicated by `realpathSync`.
 */
export function discoverClaudeSettingsPaths(opts?: ClientHooksOptions): string[] {
  const env = resolveEnv(opts);
  const home = resolveHome(opts);
  const candidates: string[] = [];

  const envConfigDir = env["CLAUDE_CONFIG_DIR"]?.trim();
  if (envConfigDir) {
    candidates.push(join(envConfigDir, "settings.json"));
  }

  const defaultDir = join(home, ".claude");
  if (existsSync(defaultDir) || opts?.agentInstalled) {
    candidates.push(join(defaultDir, "settings.json"));
  }

  const profilesRoot = join(resolveOrcaUserDataDir(opts), "claude-profiles");
  if (existsSync(profilesRoot)) {
    try {
      for (const entry of readdirSync(profilesRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const settingsFile = join(profilesRoot, entry.name, "home", "settings.json");
        if (existsSync(settingsFile)) {
          candidates.push(settingsFile);
        }
      }
    } catch {
      // Ignore unreadable profile directory.
    }
  }

  return dedupePaths(candidates);
}

export function discoverCodexHookLocations(opts?: ClientHooksOptions): {
  readonly hooksJsonPath: string;
  readonly configTomlPath: string;
  readonly present: boolean;
} {
  const env = resolveEnv(opts);
  const home = resolveHome(opts);
  const codexHome = env["CODEX_HOME"]?.trim() || join(home, ".codex");
  const hooksJsonPath = join(codexHome, "hooks.json");
  const configTomlPath = join(codexHome, "config.toml");
  const present = existsSync(codexHome) || Boolean(opts?.agentInstalled);
  return { hooksJsonPath, configTomlPath, present };
}

function readJsonObjectStrict(filePath: string): Record<string, unknown> {
  if (!existsSync(filePath)) return {};
  const raw = readFileSync(filePath, "utf8").trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `配置文件不是合法 JSON，已放弃修改以避免损坏：${filePath}（${err instanceof Error ? err.message : String(err)}）`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`配置文件顶层不是 JSON 对象，已放弃修改：${filePath}`);
  }
  return parsed as Record<string, unknown>;
}

function writeJsonAtomic(filePath: string, data: Record<string, unknown>): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  let prevMode: number | null = null;
  if (existsSync(filePath)) {
    try {
      prevMode = statSync(filePath).mode & 0o777;
    } catch {
      prevMode = null;
    }
  }
  const tmpPath = join(dir, `.owlgate-tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  try {
    writeFileSync(tmpPath, serialized, "utf8");
    if (prevMode !== null) {
      try {
        chmodSync(tmpPath, prevMode);
      } catch {
        // Ignore chmod failure on platforms that do not support POSIX modes.
      }
    }
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export function inspectClientGuidanceHooks(
  agentId: GuidanceAgentId,
  opts?: ClientHooksOptions,
): GuidanceConfigPathStatus[] {
  if (agentId === "antigravity") {
    return discoverAntigravityHookPaths(opts).map((filePath) => {
      if (!existsSync(filePath)) return { path: filePath, installed: false };
      try {
        const parsed = readJsonObjectStrict(filePath);
        return { path: filePath, installed: inspectAntigravityHooks(parsed).installed };
      } catch {
        return { path: filePath, installed: false };
      }
    });
  }

  if (agentId === "claude") {
    return discoverClaudeSettingsPaths(opts).map((filePath) => {
      if (!existsSync(filePath)) return { path: filePath, installed: false };
      try {
        const parsed = readJsonObjectStrict(filePath);
        return { path: filePath, installed: inspectClaudeSettingsHooks(parsed).installed };
      } catch {
        return { path: filePath, installed: false };
      }
    });
  }

  const codex = discoverCodexHookLocations(opts);
  if (!codex.present) return [];
  if (!existsSync(codex.hooksJsonPath)) {
    return [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
  }
  try {
    const parsed = readJsonObjectStrict(codex.hooksJsonPath);
    const inspected = inspectCodexHooks(parsed);
    if (!inspected.installed) {
      return [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
    }
    let trusted = false;
    if (existsSync(codex.configTomlPath)) {
      try {
        const toml = readFileSync(codex.configTomlPath, "utf8");
        const trustedKeys = parseCodexTrustedHookKeys(toml);
        let canonicalHooksPath = codex.hooksJsonPath;
        try {
          canonicalHooksPath = realpathSync(codex.hooksJsonPath);
        } catch {
          canonicalHooksPath = resolve(codex.hooksJsonPath);
        }
        trusted =
          areCodexSlotsTrusted(codex.hooksJsonPath, inspected.slots, trustedKeys) ||
          areCodexSlotsTrusted(canonicalHooksPath, inspected.slots, trustedKeys);
      } catch {
        trusted = false;
      }
    }
    return [{ path: codex.hooksJsonPath, installed: true, trusted }];
  } catch {
    return [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
  }
}

function tryReadJsonObjectStrict(
  filePath: string,
  warnings: string[],
): Record<string, unknown> | null {
  try {
    return readJsonObjectStrict(filePath);
  } catch (err) {
    warnings.push(err instanceof Error ? err.message : String(err));
    return null;
  }
}

export function installClientGuidanceHooks(
  agentId: GuidanceAgentId,
  opts?: ClientHooksOptions,
): ClientHooksMutationResult {
  const platform = resolvePlatform(opts);
  const updatedPaths: string[] = [];
  const warnings: string[] = [];

  if (agentId === "antigravity") {
    const paths = discoverAntigravityHookPaths({ ...opts, agentInstalled: true });
    for (const filePath of paths) {
      const current = tryReadJsonObjectStrict(filePath, warnings);
      if (!current) continue;
      const next = mergeAntigravityHooks(current, platform);
      writeJsonAtomic(filePath, next);
      updatedPaths.push(filePath);
    }
    return { updatedPaths, preservedInertSlots: 0, warnings };
  }

  if (agentId === "claude") {
    const paths = discoverClaudeSettingsPaths({ ...opts, agentInstalled: true });
    for (const filePath of paths) {
      const current = tryReadJsonObjectStrict(filePath, warnings);
      if (!current) continue;
      const next = mergeClaudeSettingsHooks(current, platform);
      writeJsonAtomic(filePath, next);
      updatedPaths.push(filePath);
    }
    return { updatedPaths, preservedInertSlots: 0, warnings };
  }

  const codex = discoverCodexHookLocations({ ...opts, agentInstalled: true });
  const current = tryReadJsonObjectStrict(codex.hooksJsonPath, warnings);
  if (current) {
    const next = mergeCodexHooks(current, platform);
    writeJsonAtomic(codex.hooksJsonPath, next);
    updatedPaths.push(codex.hooksJsonPath);
  }

  const inspected = inspectClientGuidanceHooks("codex", { ...opts, agentInstalled: true });
  if (inspected.some((p) => p.installed && p.trusted === false)) {
    warnings.push("Codex 钩子已写入 hooks.json，请在 Codex 中运行 `/hooks` 确认信任后生效。");
  }
  return { updatedPaths, preservedInertSlots: 0, warnings };
}

export function uninstallClientGuidanceHooks(
  agentId: GuidanceAgentId,
  opts?: ClientHooksOptions,
): ClientHooksMutationResult {
  const platform = resolvePlatform(opts);
  const updatedPaths: string[] = [];
  const warnings: string[] = [];
  let preservedInertSlots = 0;

  if (agentId === "antigravity") {
    for (const filePath of discoverAntigravityHookPaths(opts)) {
      if (!existsSync(filePath)) continue;
      const current = tryReadJsonObjectStrict(filePath, warnings);
      if (!current) continue;
      const res = removeAntigravityHooks(current);
      if (res.changed) {
        writeJsonAtomic(filePath, res.next);
        updatedPaths.push(filePath);
      }
    }
    return { updatedPaths, preservedInertSlots, warnings };
  }

  if (agentId === "claude") {
    for (const filePath of discoverClaudeSettingsPaths(opts)) {
      if (!existsSync(filePath)) continue;
      const current = tryReadJsonObjectStrict(filePath, warnings);
      if (!current) continue;
      const res = removeClaudeSettingsHooks(current);
      if (res.changed) {
        writeJsonAtomic(filePath, res.next);
        updatedPaths.push(filePath);
      }
    }
    return { updatedPaths, preservedInertSlots, warnings };
  }

  const codex = discoverCodexHookLocations(opts);
  if (existsSync(codex.hooksJsonPath)) {
    const current = tryReadJsonObjectStrict(codex.hooksJsonPath, warnings);
    if (current) {
      const res = removeCodexHooks(current, platform);
      if (res.changed) {
        writeJsonAtomic(codex.hooksJsonPath, res.next);
        updatedPaths.push(codex.hooksJsonPath);
      }
      preservedInertSlots += res.preservedInertSlots;
      if (res.preservedInertSlots > 0) {
        warnings.push(
          `Codex hooks.json 中存在位于 OwlGate 之后的其他钩子，已保留 ${res.preservedInertSlots} 个无操作占位槽以避免后续钩子失去信任。`,
        );
      }
    }
  }
  return { updatedPaths, preservedInertSlots, warnings };
}
