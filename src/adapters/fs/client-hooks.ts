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
  canonicalCodexHooksJsonPath,
  defaultLauncherInput,
  filterTrustedPath,
  grantCodexHookTrust,
  hashCodexHookIdentity,
  openCodexAppServerSession,
  resolveCodexExecutable,
  resolveGuidanceLauncher,
  type CodexRpcSession,
  type LauncherResolveInput,
} from "./codex-hook-trust.js";
import {
  buildOpenCodeGuidancePluginSource,
  codexSlotsTrust,
  inspectAntigravityHooks,
  inspectClaudeSettingsHooks,
  inspectCodexHooks,
  inspectOpenCodePluginSource,
  mergeAntigravityHooks,
  mergeClaudeSettingsHooks,
  mergeCodexHooksWithSlots,
  OWLGATE_OPENCODE_PLUGIN_FILENAME,
  parseCodexHookTrustState,
  removeAntigravityHooks,
  removeClaudeSettingsHooks,
  removeCodexHooks,
  type CodexHookSlot,
  type CodexTrustReceipt,
  type GuidanceAgentId,
  type GuidanceConfigPathStatus,
} from "../../kernel/guidance.js";

export interface ClientHooksOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
  readonly platform?: NodeJS.Platform;
  readonly agentInstalled?: boolean;
  readonly launcherInput?: LauncherResolveInput;
  readonly openCodexSession?: (codexHome: string) => Promise<CodexRpcSession>;
}

export interface ClientHooksMutationResult {
  readonly updatedPaths: readonly string[];
  readonly preservedInertSlots: number;
  readonly warnings: readonly string[];
  readonly codexPending?: CodexTrustPending;
}

export type CodexTrustPending =
  | {
      readonly trustable: true;
      readonly hooksJsonPath: string;
      readonly codexHome: string;
      readonly slots: readonly CodexHookSlot[];
    }
  | {
      readonly trustable: false;
      readonly hooksJsonPath: string;
      readonly codexHome: string;
      readonly slots: readonly CodexHookSlot[];
      readonly skipReason: string;
    };

const resolveEnv = (opts?: ClientHooksOptions) => opts?.env ?? process.env;
const resolveHome = (opts?: ClientHooksOptions): string => {
  if (opts?.homeDir) return opts.homeDir;
  const env = resolveEnv(opts);
  return env["HOME"]?.trim() || env["USERPROFILE"]?.trim() || homedir();
};
const resolvePlatform = (opts?: ClientHooksOptions): NodeJS.Platform => opts?.platform ?? process.platform;

export function resolveOrcaUserDataDir(opts?: ClientHooksOptions): string {
  const env = resolveEnv(opts);
  const explicit = env["ORCA_USER_DATA"]?.trim() || env["ORCA_USER_DATA_PATH"]?.trim();
  if (explicit) return explicit;
  const home = resolveHome(opts);
  const platform = resolvePlatform(opts);
  if (platform === "darwin") return join(home, "Library", "Application Support", "Orca");
  if (platform === "win32") return join(env["APPDATA"]?.trim() || join(home, "AppData", "Roaming"), "Orca");
  return join(env["XDG_CONFIG_HOME"]?.trim() || join(home, ".config"), "orca");
}

function dedupePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paths) {
    let key = resolve(p);
    try {
      if (existsSync(p)) key = realpathSync(p);
    } catch {
    }
    if (!seen.has(key)) {
      seen.add(key);
      out.push(p);
    }
  }
  return out;
}

export function discoverAntigravityHookPaths(opts?: ClientHooksOptions): string[] {
  const dir = join(resolveHome(opts), ".gemini", "config");
  const filePath = join(dir, "hooks.json");
  return existsSync(filePath) || existsSync(dir) || opts?.agentInstalled ? [filePath] : [];
}

export function discoverClaudeSettingsPaths(opts?: ClientHooksOptions): string[] {
  const env = resolveEnv(opts);
  const candidates: string[] = [];
  const envConfigDir = env["CLAUDE_CONFIG_DIR"]?.trim();
  if (envConfigDir) candidates.push(join(envConfigDir, "settings.json"));
  const defaultDir = join(resolveHome(opts), ".claude");
  if (existsSync(defaultDir) || opts?.agentInstalled) candidates.push(join(defaultDir, "settings.json"));
  const profilesRoot = join(resolveOrcaUserDataDir(opts), "claude-profiles");
  if (existsSync(profilesRoot)) {
    try {
      for (const entry of readdirSync(profilesRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const sf = join(profilesRoot, entry.name, "home", "settings.json");
        if (existsSync(sf)) candidates.push(sf);
      }
    } catch {
    }
  }
  return dedupePaths(candidates);
}

export function discoverCodexHookLocations(opts?: ClientHooksOptions): {
  readonly hooksJsonPath: string;
  readonly configTomlPath: string;
  readonly present: boolean;
} {
  const codexHome = resolve(resolveEnv(opts)["CODEX_HOME"]?.trim() || join(resolveHome(opts), ".codex"));
  return {
    hooksJsonPath: join(codexHome, "hooks.json"),
    configTomlPath: join(codexHome, "config.toml"),
    present: existsSync(codexHome) || Boolean(opts?.agentInstalled),
  };
}

export function resolveOpenCodeGlobalConfigDir(opts?: ClientHooksOptions): string {
  const env = resolveEnv(opts);
  const xdg = env["XDG_CONFIG_HOME"]?.trim();
  return xdg ? join(xdg, "opencode") : join(resolveHome(opts), ".config", "opencode");
}

export function discoverOpenCodePluginPaths(opts?: ClientHooksOptions): string[] {
  const globalDir = resolveOpenCodeGlobalConfigDir(opts);
  const globalPluginPath = join(globalDir, "plugins", OWLGATE_OPENCODE_PLUGIN_FILENAME);
  const candidates: string[] = [];
  if (existsSync(globalPluginPath) || existsSync(globalDir) || opts?.agentInstalled) {
    candidates.push(globalPluginPath);
  }
  const extraDir = resolveEnv(opts)["OPENCODE_CONFIG_DIR"]?.trim();
  if (extraDir) {
    const extraPluginPath = join(extraDir, "plugins", OWLGATE_OPENCODE_PLUGIN_FILENAME);
    if (existsSync(extraPluginPath)) {
      try {
        if (inspectOpenCodePluginSource(readFileSync(extraPluginPath, "utf8")).owned) {
          candidates.push(extraPluginPath);
        }
      } catch {
      }
    }
  }
  return dedupePaths(candidates);
}

function readJsonObjectStrict(filePath: string): Record<string, unknown> {
  if (!existsSync(filePath)) return {};
  const raw = readFileSync(filePath, "utf8").trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`配置文件不是合法 JSON，已放弃修改以避免损坏：${filePath}（${detail}）`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`配置文件顶层不是 JSON 对象，已放弃修改：${filePath}`);
  }
  return parsed as Record<string, unknown>;
}

function writeTextAtomic(filePath: string, content: string): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  let prevMode: number | null = null;
  if (existsSync(filePath)) {
    try {
      prevMode = statSync(filePath).mode & 0o777;
    } catch {
    }
  }
  const tmpPath = join(dir, `.owlgate-tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
  try {
    writeFileSync(tmpPath, content, "utf8");
    if (prevMode !== null) {
      try {
        chmodSync(tmpPath, prevMode);
      } catch {
      }
    }
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
    }
    throw err;
  }
}

function writeJsonAtomic(filePath: string, data: Record<string, unknown>): void {
  writeTextAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

const JSON_HOOK_AGENTS = {
  antigravity: {
    discover: discoverAntigravityHookPaths,
    inspect: inspectAntigravityHooks,
    merge: mergeAntigravityHooks,
    remove: removeAntigravityHooks,
  },
  claude: {
    discover: discoverClaudeSettingsPaths,
    inspect: inspectClaudeSettingsHooks,
    merge: mergeClaudeSettingsHooks,
    remove: removeClaudeSettingsHooks,
  },
} as const;

export function inspectClientGuidanceHooks(
  agentId: GuidanceAgentId,
  opts?: ClientHooksOptions,
): GuidanceConfigPathStatus[] {
  if (agentId === "antigravity" || agentId === "claude") {
    const spec = JSON_HOOK_AGENTS[agentId];
    return spec.discover(opts).map((filePath) => {
      if (!existsSync(filePath)) return { path: filePath, installed: false };
      try {
        const parsed = readJsonObjectStrict(filePath);
        return { path: filePath, installed: spec.inspect(parsed).installed };
      } catch {
        return { path: filePath, installed: false };
      }
    });
  }

  if (agentId === "opencode") {
    return discoverOpenCodePluginPaths(opts).map((filePath) => {
      if (!existsSync(filePath)) return { path: filePath, installed: false };
      try {
        const raw = readFileSync(filePath, "utf8");
        return { path: filePath, installed: inspectOpenCodePluginSource(raw).installed };
      } catch {
        return { path: filePath, installed: false };
      }
    });
  }

  const codex = discoverCodexHookLocations(opts);
  if (!codex.present) return [];
  const notInstalled: GuidanceConfigPathStatus[] = [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
  if (!existsSync(codex.hooksJsonPath)) return notInstalled;
  try {
    const parsed = readJsonObjectStrict(codex.hooksJsonPath);
    const inspected = inspectCodexHooks(parsed);
    if (!inspected.installed || !pinnedLauncherPresent(parsed)) return notInstalled;
    let trust: "trusted" | "untrusted" | "disabled" = "untrusted";
    if (existsSync(codex.configTomlPath)) {
      try {
        const state = parseCodexHookTrustState(readFileSync(codex.configTomlPath, "utf8"));
        trust = codexSlotsTrust(
          canonicalCodexHooksJsonPath(codex.hooksJsonPath),
          inspected.slots,
          state,
          hashCodexHookIdentity,
        );
      } catch {
      }
    }
    return [
      {
        path: codex.hooksJsonPath,
        installed: true,
        trusted: trust === "trusted",
        ...(trust === "disabled" ? { disabled: true } : {}),
      },
    ];
  } catch {
    return notInstalled;
  }
}

const PINNED_LAUNCHER_RE = /'(\/[^']+)' '(\/[^']+)' remind --client /;

function pinnedLauncherPresent(hooksDoc: Record<string, unknown>): boolean {
  const hooks = hooksDoc["hooks"];
  if (!hooks || typeof hooks !== "object") return true;
  for (const groups of Object.values(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    for (const g of groups) {
      const hs = (g as { hooks?: unknown })?.hooks;
      if (!Array.isArray(hs)) continue;
      for (const h of hs) {
        const cmd = (h as { command?: unknown })?.command;
        if (typeof cmd !== "string") continue;
        const m = cmd.match(PINNED_LAUNCHER_RE);
        if (m && (!existsSync(m[1]!) || !existsSync(m[2]!))) return false;
      }
    }
  }
  return true;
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

  if (agentId === "antigravity" || agentId === "claude") {
    const spec = JSON_HOOK_AGENTS[agentId];
    for (const filePath of spec.discover({ ...opts, agentInstalled: true })) {
      const current = tryReadJsonObjectStrict(filePath, warnings);
      if (!current) continue;
      writeJsonAtomic(filePath, spec.merge(current, platform));
      updatedPaths.push(filePath);
    }
    return { updatedPaths, preservedInertSlots: 0, warnings };
  }

  if (agentId === "opencode") {
    const targetPath = join(resolveOpenCodeGlobalConfigDir(opts), "plugins", OWLGATE_OPENCODE_PLUGIN_FILENAME);
    if (existsSync(targetPath)) {
      try {
        const existing = readFileSync(targetPath, "utf8");
        if (!inspectOpenCodePluginSource(existing).owned) {
          warnings.push(`文件不是 OwlGate 托管的 OpenCode 插件，已跳过覆写：${targetPath}`);
          return { updatedPaths, preservedInertSlots: 0, warnings };
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        warnings.push(`无法读取已有 OpenCode 插件文件，已跳过覆写：${targetPath}（${detail}）`);
        return { updatedPaths, preservedInertSlots: 0, warnings };
      }
    }
    writeTextAtomic(targetPath, buildOpenCodeGuidancePluginSource());
    updatedPaths.push(targetPath);
    return { updatedPaths, preservedInertSlots: 0, warnings };
  }

  const codex = discoverCodexHookLocations({ ...opts, agentInstalled: true });
  const current = tryReadJsonObjectStrict(codex.hooksJsonPath, warnings);
  if (!current) return { updatedPaths, preservedInertSlots: 0, warnings };
  const resolved = resolveGuidanceLauncher(
    opts?.launcherInput ?? defaultLauncherInput(resolveHome(opts), resolveOrcaUserDataDir(opts), platform),
  );
  const merged = mergeCodexHooksWithSlots(current, platform, resolved.ok ? resolved.launcher : undefined);
  writeJsonAtomic(codex.hooksJsonPath, merged.next);
  updatedPaths.push(codex.hooksJsonPath);
  return {
    updatedPaths,
    preservedInertSlots: 0,
    warnings,
    codexPending: resolved.ok
      ? {
          trustable: true,
          hooksJsonPath: codex.hooksJsonPath,
          codexHome: dirname(codex.hooksJsonPath),
          slots: merged.slots,
        }
      : {
          trustable: false,
          hooksJsonPath: codex.hooksJsonPath,
          codexHome: dirname(codex.hooksJsonPath),
          slots: merged.slots,
          skipReason: resolved.reason,
        },
  };
}

export async function trustInstalledCodexHooks(
  pending: CodexTrustPending,
  opts?: ClientHooksOptions,
): Promise<CodexTrustReceipt> {
  const none = { confirmed: [], disabled: [], unresolved: [], persistedOnly: [] };
  if (!pending.trustable) return { state: "skipped", reason: pending.skipReason, ...none };
  const openSession =
    opts?.openCodexSession ??
    (async (codexHome: string) => {
      const env = resolveEnv(opts);
      const trustedPath = filterTrustedPath(env["PATH"]);
      const codexPath = resolveCodexExecutable(trustedPath);
      if (!codexPath) throw new Error("未找到 codex 可执行文件");
      return openCodexAppServerSession({
        codexPath,
        codexHome,
        env: { ...env, PATH: trustedPath.join(":") },
        timeoutMs: 20_000,
      });
    });
  return grantCodexHookTrust({
    hooksJsonPath: pending.hooksJsonPath,
    codexHome: pending.codexHome,
    slots: pending.slots,
    openSession: () => openSession(pending.codexHome),
  });
}

export function uninstallClientGuidanceHooks(
  agentId: GuidanceAgentId,
  opts?: ClientHooksOptions,
): ClientHooksMutationResult {
  const platform = resolvePlatform(opts);
  const updatedPaths: string[] = [];
  const warnings: string[] = [];
  let preservedInertSlots = 0;

  if (agentId === "antigravity" || agentId === "claude") {
    const spec = JSON_HOOK_AGENTS[agentId];
    for (const filePath of spec.discover(opts)) {
      if (!existsSync(filePath)) continue;
      const current = tryReadJsonObjectStrict(filePath, warnings);
      if (!current) continue;
      const res = spec.remove(current);
      if (res.changed) {
        writeJsonAtomic(filePath, res.next);
        updatedPaths.push(filePath);
      }
    }
    return { updatedPaths, preservedInertSlots, warnings };
  }

  if (agentId === "opencode") {
    for (const filePath of discoverOpenCodePluginPaths(opts)) {
      if (!existsSync(filePath)) continue;
      try {
        const existing = readFileSync(filePath, "utf8");
        if (!inspectOpenCodePluginSource(existing).owned) {
          warnings.push(`文件不是 OwlGate 托管的 OpenCode 插件，已跳过移除：${filePath}`);
          continue;
        }
        unlinkSync(filePath);
        updatedPaths.push(filePath);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        warnings.push(`移除 OpenCode 插件失败：${filePath}（${detail}）`);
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
