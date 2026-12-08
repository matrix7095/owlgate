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
  codexSlotsTrust,
  inspectAntigravityHooks,
  inspectClaudeSettingsHooks,
  inspectCodexHooks,
  mergeAntigravityHooks,
  mergeClaudeSettingsHooks,
  mergeCodexHooksWithSlots,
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
  /** Test seam: where the running OwlGate lives (defaults to this process). */
  readonly launcherInput?: LauncherResolveInput;
  /** Test seam: Codex app-server session factory. */
  readonly openCodexSession?: (codexHome: string) => Promise<CodexRpcSession>;
}

export interface ClientHooksMutationResult {
  readonly updatedPaths: readonly string[];
  readonly preservedInertSlots: number;
  readonly warnings: readonly string[];
  /** Codex install only: what still has to be trusted (see {@link trustInstalledCodexHooks}). */
  readonly codexPending?: CodexTrustPending;
}

export interface CodexTrustPending {
  readonly hooksJsonPath: string;
  readonly codexHome: string;
  readonly slots: readonly CodexHookSlot[];
  /** Set when the hook could not be pinned to a verified installation: trust is not attempted. */
  readonly launcherReason?: string;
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
  // Resolved once against the caller's cwd so discovery, the app-server child and status agree.
  const codexHome = resolve(env["CODEX_HOME"]?.trim() || join(home, ".codex"));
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
    if (!pinnedLauncherPresent(parsed)) {
      return [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
    }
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
        trust = "untrusted";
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
    return [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
  }
}

const PINNED_LAUNCHER_RE = /'(\/[^']+)' '(\/[^']+)' remind --client /;

/** A hook pinned to an interpreter/entry that no longer exist (e.g. after an upgrade) needs reinstall. */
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
    codexPending: {
      hooksJsonPath: codex.hooksJsonPath,
      codexHome: dirname(codex.hooksJsonPath),
      slots: merged.slots,
      ...(resolved.ok ? {} : { launcherReason: resolved.reason }),
    },
  };
}

/**
 * Second half of a Codex install: have Codex trust exactly the slots the install wrote, the way
 * Orca does, so the hooks run without a manual `/hooks` step.
 */
export async function trustInstalledCodexHooks(
  pending: CodexTrustPending,
  opts?: ClientHooksOptions & { readonly cwd?: string },
): Promise<CodexTrustReceipt> {
  const none = { confirmed: [], disabled: [], unresolved: [], persistedOnly: [] };
  if (pending.launcherReason) return { state: "skipped", reason: pending.launcherReason, ...none };
  const openSession =
    opts?.openCodexSession ??
    (async (codexHome: string) => {
      const env = resolveEnv(opts);
      const cwd = opts?.cwd ?? process.cwd();
      const trustedPath = filterTrustedPath(env["PATH"], cwd);
      const codexPath = resolveCodexExecutable(trustedPath, cwd);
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
