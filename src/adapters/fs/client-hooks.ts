import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { canonicalCodexHooksJsonPath, defaultLauncherInput, grantCodexHookTrust, hashCodexHookIdentity, openCodexAppServerSession, resolveCodexLaunchSpec, resolveGuidanceLauncher, type CodexRpcSession, type LauncherResolveInput } from "./codex-hook-trust.js";
import { expandLeadingTilde } from "./path.js";
import { buildOpenCodeGuidancePluginSource, buildPiGuidanceExtensionSource, codexSlotsTrust, inspectAntigravityHooks, inspectClaudeSettingsHooks, inspectCodexHooks, inspectOpenCodePluginSource, inspectPiExtensionSource, mergeAntigravityHooks, mergeClaudeSettingsHooks, mergeCodexHooksWithSlots, OWLGATE_OPENCODE_PLUGIN_FILENAME, OWLGATE_PI_EXTENSION_FILENAME, parseCodexHookTrustState, removeAntigravityHooks, removeClaudeSettingsHooks, removeCodexHooks, type CodexHookSlot, type CodexTrustReceipt, type GuidanceAgentId, type GuidanceConfigPathStatus } from "../../kernel/guidance.js";

export interface ClientHooksOptions { readonly env?: Readonly<Record<string, string | undefined>>; readonly homeDir?: string; readonly platform?: NodeJS.Platform; readonly agentInstalled?: boolean; readonly launcherInput?: LauncherResolveInput; readonly codexFallbackDirs?: readonly string[]; readonly openCodexSession?: (codexHome: string) => Promise<CodexRpcSession>; }
export interface ClientHooksMutationResult { readonly updatedPaths: readonly string[]; readonly preservedInertSlots: number; readonly warnings: readonly string[]; readonly codexPending?: CodexTrustPending; }
export type CodexTrustPending =
  | { readonly trustable: true; readonly hooksJsonPath: string; readonly codexHome: string; readonly slots: readonly CodexHookSlot[] }
  | { readonly trustable: false; readonly hooksJsonPath: string; readonly codexHome: string; readonly slots: readonly CodexHookSlot[]; readonly skipReason: string };

const resolveEnv = (opts?: ClientHooksOptions) => opts?.env ?? process.env;
const resolveHome = (opts?: ClientHooksOptions): string => opts?.homeDir || resolveEnv(opts)["HOME"]?.trim() || resolveEnv(opts)["USERPROFILE"]?.trim() || homedir();
const resolvePlatform = (opts?: ClientHooksOptions): NodeJS.Platform => opts?.platform ?? process.platform;
const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function resolveOrcaUserDataDir(opts?: ClientHooksOptions): string {
  const env = resolveEnv(opts), explicit = env["ORCA_USER_DATA"]?.trim() || env["ORCA_USER_DATA_PATH"]?.trim();
  if (explicit) return explicit;
  const home = resolveHome(opts), platform = resolvePlatform(opts);
  if (platform === "darwin") return join(home, "Library", "Application Support", "Orca");
  if (platform === "win32") return join(env["APPDATA"]?.trim() || join(home, "AppData", "Roaming"), "Orca");
  return join(env["XDG_CONFIG_HOME"]?.trim() || join(home, ".config"), "orca");
}

function dedupePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const p of paths) {
    let key = resolve(p);
    try { if (existsSync(p)) key = realpathSync(p); } catch {}
    if (!seen.has(key)) { seen.add(key); out.push(p); }
  }
  return out;
}

export function discoverAntigravityHookPaths(opts?: ClientHooksOptions): string[] {
  const dir = join(resolveHome(opts), ".gemini", "config"), filePath = join(dir, "hooks.json");
  return existsSync(filePath) || existsSync(dir) || opts?.agentInstalled ? [filePath] : [];
}

export function discoverClaudeSettingsPaths(opts?: ClientHooksOptions): string[] {
  const env = resolveEnv(opts), candidates: string[] = [], envConfigDir = env["CLAUDE_CONFIG_DIR"]?.trim();
  if (envConfigDir) candidates.push(join(envConfigDir, "settings.json"));
  const defaultDir = join(resolveHome(opts), ".claude");
  if (existsSync(defaultDir) || opts?.agentInstalled) candidates.push(join(defaultDir, "settings.json"));
  const profilesRoot = join(resolveOrcaUserDataDir(opts), "claude-profiles");
  if (existsSync(profilesRoot)) {
    try {
      for (const e of readdirSync(profilesRoot, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const sf = join(profilesRoot, e.name, "home", "settings.json");
        if (existsSync(sf)) candidates.push(sf);
      }
    } catch {}
  }
  return dedupePaths(candidates);
}

export function discoverCodexHookLocations(opts?: ClientHooksOptions): { readonly hooksJsonPath: string; readonly configTomlPath: string; readonly present: boolean } {
  const codexHome = resolve(resolveEnv(opts)["CODEX_HOME"]?.trim() || join(resolveHome(opts), ".codex"));
  return { hooksJsonPath: join(codexHome, "hooks.json"), configTomlPath: join(codexHome, "config.toml"), present: existsSync(codexHome) || Boolean(opts?.agentInstalled) };
}

export const resolveOpenCodeGlobalConfigDir = (opts?: ClientHooksOptions): string => {
  const xdg = resolveEnv(opts)["XDG_CONFIG_HOME"]?.trim();
  return xdg ? join(xdg, "opencode") : join(resolveHome(opts), ".config", "opencode");
};

export function discoverOpenCodePluginPaths(opts?: ClientHooksOptions): string[] {
  const globalDir = resolveOpenCodeGlobalConfigDir(opts), globalPlugin = join(globalDir, "plugins", OWLGATE_OPENCODE_PLUGIN_FILENAME), candidates: string[] = [];
  if (existsSync(globalPlugin) || existsSync(globalDir) || opts?.agentInstalled) candidates.push(globalPlugin);
  const extraDir = resolveEnv(opts)["OPENCODE_CONFIG_DIR"]?.trim();
  if (extraDir) {
    const extraPlugin = join(extraDir, "plugins", OWLGATE_OPENCODE_PLUGIN_FILENAME);
    if (existsSync(extraPlugin)) try { if (inspectOpenCodePluginSource(readFileSync(extraPlugin, "utf8")).owned) candidates.push(extraPlugin); } catch {}
  }
  return dedupePaths(candidates);
}

export const resolvePiAgentDir = (opts?: ClientHooksOptions): string => {
  const envDir = resolveEnv(opts)["PI_CODING_AGENT_DIR"]?.trim();
  const home = resolveHome(opts);
  return envDir ? expandLeadingTilde(envDir, home, resolvePlatform(opts)) : join(home, ".pi", "agent");
};

export function discoverPiExtensionPaths(opts?: ClientHooksOptions): string[] {
  const agentDir = resolvePiAgentDir(opts), extPath = join(agentDir, "extensions", OWLGATE_PI_EXTENSION_FILENAME);
  return existsSync(extPath) || existsSync(agentDir) || opts?.agentInstalled ? [extPath] : [];
}

function readJsonObjectStrict(filePath: string): Record<string, unknown> {
  if (!existsSync(filePath)) return {};
  const raw = readFileSync(filePath, "utf8").trim();
  if (!raw) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch (err) { throw new Error(`Config file is not valid JSON; aborted write to avoid corruption: ${filePath} (${errMsg(err)})`); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`Config file root is not a JSON object; aborted write: ${filePath}`);
  return parsed as Record<string, unknown>;
}

function writeTextAtomic(filePath: string, content: string): void {
  const dir = dirname(filePath); mkdirSync(dir, { recursive: true });
  let prevMode: number | null = null;
  if (existsSync(filePath)) try { prevMode = statSync(filePath).mode & 0o777; } catch {}
  const tmpPath = join(dir, `.owlgate-tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
  try {
    writeFileSync(tmpPath, content, "utf8");
    if (prevMode !== null) try { chmodSync(tmpPath, prevMode); } catch {}
    renameSync(tmpPath, filePath);
  } catch (err) { try { if (existsSync(tmpPath)) unlinkSync(tmpPath); } catch {} throw err; }
}

const writeJsonAtomic = (filePath: string, data: Record<string, unknown>): void => writeTextAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
const JSON_HOOK_AGENTS = {
  antigravity: { discover: discoverAntigravityHookPaths, inspect: inspectAntigravityHooks, merge: mergeAntigravityHooks, remove: removeAntigravityHooks },
  claude: { discover: discoverClaudeSettingsPaths, inspect: inspectClaudeSettingsHooks, merge: mergeClaudeSettingsHooks, remove: removeClaudeSettingsHooks },
} as const;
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
        const cmd = (h as { command?: unknown })?.command, m = typeof cmd === "string" ? cmd.match(PINNED_LAUNCHER_RE) : null;
        if (m && (!existsSync(m[1]!) || !existsSync(m[2]!))) return false;
      }
    }
  }
  return true;
}

const tryReadJson = (filePath: string, warnings: string[]): Record<string, unknown> | null => {
  try { return readJsonObjectStrict(filePath); } catch (err) { warnings.push(errMsg(err)); return null; }
};

export function inspectClientGuidanceHooks(agentId: GuidanceAgentId, opts?: ClientHooksOptions): GuidanceConfigPathStatus[] {
  if (agentId === "antigravity" || agentId === "claude") {
    const spec = JSON_HOOK_AGENTS[agentId];
    return spec.discover(opts).map((filePath) => {
      if (!existsSync(filePath)) return { path: filePath, installed: false };
      try { return { path: filePath, installed: spec.inspect(readJsonObjectStrict(filePath)).installed }; } catch { return { path: filePath, installed: false }; }
    });
  }
  if (agentId === "opencode") {
    return discoverOpenCodePluginPaths(opts).map((filePath) => {
      if (!existsSync(filePath)) return { path: filePath, installed: false };
      try { return { path: filePath, installed: inspectOpenCodePluginSource(readFileSync(filePath, "utf8")).installed }; } catch { return { path: filePath, installed: false }; }
    });
  }
  if (agentId === "pi") {
    return discoverPiExtensionPaths(opts).map((filePath) => {
      if (!existsSync(filePath)) return { path: filePath, installed: false };
      try { return { path: filePath, installed: inspectPiExtensionSource(readFileSync(filePath, "utf8")).installed }; } catch { return { path: filePath, installed: false }; }
    });
  }
  const codex = discoverCodexHookLocations(opts);
  if (!codex.present) return [];
  const notInstalled: GuidanceConfigPathStatus[] = [{ path: codex.hooksJsonPath, installed: false, trusted: false }];
  if (!existsSync(codex.hooksJsonPath)) return notInstalled;
  try {
    const parsed = readJsonObjectStrict(codex.hooksJsonPath), inspected = inspectCodexHooks(parsed);
    if (!inspected.installed || !pinnedLauncherPresent(parsed)) return notInstalled;
    let trust: "trusted" | "untrusted" | "disabled" = "untrusted";
    if (existsSync(codex.configTomlPath)) {
      try { trust = codexSlotsTrust(canonicalCodexHooksJsonPath(codex.hooksJsonPath), inspected.slots, parseCodexHookTrustState(readFileSync(codex.configTomlPath, "utf8")), hashCodexHookIdentity); } catch {}
    }
    return [{ path: codex.hooksJsonPath, installed: true, trusted: trust === "trusted", ...(trust === "disabled" ? { disabled: true } : {}) }];
  } catch { return notInstalled; }
}

export function installClientGuidanceHooks(agentId: GuidanceAgentId, opts?: ClientHooksOptions): ClientHooksMutationResult {
  const platform = resolvePlatform(opts), updatedPaths: string[] = [], warnings: string[] = [];
  if (agentId === "antigravity" || agentId === "claude") {
    const spec = JSON_HOOK_AGENTS[agentId];
    for (const filePath of spec.discover({ ...opts, agentInstalled: true })) {
      const current = tryReadJson(filePath, warnings);
      if (current) { writeJsonAtomic(filePath, spec.merge(current, platform)); updatedPaths.push(filePath); }
    }
    return { updatedPaths, preservedInertSlots: 0, warnings };
  }
  if (agentId === "opencode") {
    const targetPath = join(resolveOpenCodeGlobalConfigDir(opts), "plugins", OWLGATE_OPENCODE_PLUGIN_FILENAME);
    if (existsSync(targetPath)) {
      try {
        if (!inspectOpenCodePluginSource(readFileSync(targetPath, "utf8")).owned) { warnings.push(`File is not an OwlGate-managed OpenCode plugin; skipped overwrite: ${targetPath}`); return { updatedPaths, preservedInertSlots: 0, warnings }; }
      } catch (err) { warnings.push(`Failed to read existing OpenCode plugin file; skipped overwrite: ${targetPath} (${errMsg(err)})`); return { updatedPaths, preservedInertSlots: 0, warnings }; }
    }
    writeTextAtomic(targetPath, buildOpenCodeGuidancePluginSource()); updatedPaths.push(targetPath);
    return { updatedPaths, preservedInertSlots: 0, warnings };
  }
  if (agentId === "pi") {
    const targetPath = join(resolvePiAgentDir(opts), "extensions", OWLGATE_PI_EXTENSION_FILENAME);
    if (existsSync(targetPath)) {
      try {
        if (!inspectPiExtensionSource(readFileSync(targetPath, "utf8")).owned) { warnings.push(`File is not an OwlGate-managed Pi extension; skipped overwrite: ${targetPath}`); return { updatedPaths, preservedInertSlots: 0, warnings }; }
      } catch (err) { warnings.push(`Failed to read existing Pi extension file; skipped overwrite: ${targetPath} (${errMsg(err)})`); return { updatedPaths, preservedInertSlots: 0, warnings }; }
    }
    writeTextAtomic(targetPath, buildPiGuidanceExtensionSource()); updatedPaths.push(targetPath);
    return { updatedPaths, preservedInertSlots: 0, warnings };
  }
  const codex = discoverCodexHookLocations({ ...opts, agentInstalled: true }), current = tryReadJson(codex.hooksJsonPath, warnings);
  if (!current) return { updatedPaths, preservedInertSlots: 0, warnings };
  const resolved = resolveGuidanceLauncher(opts?.launcherInput ?? defaultLauncherInput(resolveHome(opts), resolveOrcaUserDataDir(opts), platform));
  const merged = mergeCodexHooksWithSlots(current, platform, resolved.ok ? resolved.launcher : undefined);
  writeJsonAtomic(codex.hooksJsonPath, merged.next); updatedPaths.push(codex.hooksJsonPath);
  const basePending = { hooksJsonPath: codex.hooksJsonPath, codexHome: dirname(codex.hooksJsonPath), slots: merged.slots };
  return { updatedPaths, preservedInertSlots: 0, warnings, codexPending: resolved.ok ? { trustable: true, ...basePending } : { trustable: false, ...basePending, skipReason: resolved.reason } };
}

export async function trustInstalledCodexHooks(pending: CodexTrustPending, opts?: ClientHooksOptions): Promise<CodexTrustReceipt> {
  if (!pending.trustable) return { state: "skipped", reason: pending.skipReason, confirmed: [], disabled: [], unresolved: [], persistedOnly: [] };
  const openSession = opts?.openCodexSession ?? (async (codexHome: string) => {
    const env = resolveEnv(opts);
    const launch = resolveCodexLaunchSpec({
      pathEnv: env["PATH"],
      platform: resolvePlatform(opts),
      homeDir: resolveHome(opts),
      ...(opts?.codexFallbackDirs !== undefined ? { fallbackDirs: opts.codexFallbackDirs } : {}),
    });
    if (!launch.ok) throw new Error(launch.reason);
    return openCodexAppServerSession({ codexPath: launch.spec.codexPath, codexHome, env: { ...env, PATH: launch.spec.trustedPath.join(":") }, timeoutMs: 20_000 });
  });
  return grantCodexHookTrust({ hooksJsonPath: pending.hooksJsonPath, codexHome: pending.codexHome, slots: pending.slots, openSession: () => openSession(pending.codexHome) });
}

export function uninstallClientGuidanceHooks(agentId: GuidanceAgentId, opts?: ClientHooksOptions): ClientHooksMutationResult {
  const platform = resolvePlatform(opts), updatedPaths: string[] = [], warnings: string[] = [];
  let preservedInertSlots = 0;
  if (agentId === "antigravity" || agentId === "claude") {
    const spec = JSON_HOOK_AGENTS[agentId];
    for (const filePath of spec.discover(opts)) {
      if (!existsSync(filePath)) continue;
      const current = tryReadJson(filePath, warnings);
      if (!current) continue;
      const res = spec.remove(current);
      if (res.changed) { writeJsonAtomic(filePath, res.next); updatedPaths.push(filePath); }
    }
    return { updatedPaths, preservedInertSlots, warnings };
  }
  if (agentId === "opencode") {
    for (const filePath of discoverOpenCodePluginPaths(opts)) {
      if (!existsSync(filePath)) continue;
      try {
        if (!inspectOpenCodePluginSource(readFileSync(filePath, "utf8")).owned) { warnings.push(`File is not an OwlGate-managed OpenCode plugin; skipped removal: ${filePath}`); continue; }
        unlinkSync(filePath); updatedPaths.push(filePath);
      } catch (err) { warnings.push(`Failed to remove OpenCode plugin: ${filePath} (${errMsg(err)})`); }
    }
    return { updatedPaths, preservedInertSlots, warnings };
  }
  if (agentId === "pi") {
    for (const filePath of discoverPiExtensionPaths(opts)) {
      if (!existsSync(filePath)) continue;
      try {
        if (!inspectPiExtensionSource(readFileSync(filePath, "utf8")).owned) { warnings.push(`File is not an OwlGate-managed Pi extension; skipped removal: ${filePath}`); continue; }
        unlinkSync(filePath); updatedPaths.push(filePath);
      } catch (err) { warnings.push(`Failed to remove Pi extension: ${filePath} (${errMsg(err)})`); }
    }
    return { updatedPaths, preservedInertSlots, warnings };
  }
  const codex = discoverCodexHookLocations(opts);
  if (existsSync(codex.hooksJsonPath)) {
    const current = tryReadJson(codex.hooksJsonPath, warnings);
    if (current) {
      const res = removeCodexHooks(current, platform);
      if (res.changed) { writeJsonAtomic(codex.hooksJsonPath, res.next); updatedPaths.push(codex.hooksJsonPath); }
      preservedInertSlots += res.preservedInertSlots;
      if (res.preservedInertSlots > 0) warnings.push(`Codex hooks.json has other hooks after OwlGate; preserved ${res.preservedInertSlots} inert placeholder slot(s) to avoid invalidating their trust.`);
    }
  }
  return { updatedPaths, preservedInertSlots, warnings };
}
