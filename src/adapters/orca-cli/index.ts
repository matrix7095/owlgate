import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { inferModelFamily } from "../../kernel/model-family.js";
import { computeRemainingPctFromUsed } from "../../kernel/quota.js";
import { isPlainObject } from "../../kernel/utils.js";
import type { OrcaAgentQuotaSnapshot, OrcaModelInfo, OrcaModelListOutcome, OrcaQuotaPool, OrcaQuotaWindow, OrcaWorktreeAgent } from "../../ports/orca.js";

export type ModelCatalogEntry = OrcaModelInfo;
export const MIN_ORCA_VERSION = "1.4.290";

export function isOrcaVersionSupported(version: string): boolean {
  const parse = (v: string) => /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim())?.slice(1, 4).map(Number) ?? null;
  const cur = parse(version), min = parse(MIN_ORCA_VERSION);
  if (!cur || !min) return false;
  for (let i = 0; i < 3; i += 1) if (cur[i] !== min[i]) return cur[i]! > min[i]!;
  return true;
}

const ORCA_BIN_CACHE = new Map<string, { readonly bin: string; readonly expiresAt: number }>();
const ORCA_BIN_FOUND_TTL_MS = 30_000, ORCA_BIN_FALLBACK_TTL_MS = 2_000;
export function resetOrcaCliBinCache(): void { ORCA_BIN_CACHE.clear(); }

export function resolveOrcaCliBin(
  platform: NodeJS.Platform = process.platform,
  homeDir = homedir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const dataDir = env["ORCA_USER_DATA_PATH"], appDataRaw = env["APPDATA"], localAppDataRaw = env["LOCALAPPDATA"], xdgRaw = env["XDG_CONFIG_HOME"];
  const cacheKey = `${platform}\0${homeDir}\0${dataDir ?? ""}\0${appDataRaw ?? ""}\0${localAppDataRaw ?? ""}\0${xdgRaw ?? ""}`;
  const now = Date.now(), hit = ORCA_BIN_CACHE.get(cacheKey);
  if (hit && now < hit.expiresAt) return hit.bin;
  const candidates: string[] = [];
  if (dataDir) candidates.push(...(platform === "win32" ? [join(dataDir, "cli", "bin", "orca.exe"), join(dataDir, "cli", "bin", "orca.cmd")] : [join(dataDir, "cli", "bin", "orca")]));
  if (platform === "darwin") {
    candidates.push(join(homeDir, "Library", "Application Support", "orca", "cli", "bin", "orca"), "/Applications/Orca.app/Contents/Resources/cli/bin/orca", "/opt/homebrew/bin/orca", "/usr/local/bin/orca", join(homeDir, ".local", "bin", "orca"));
  } else if (platform === "win32") {
    const appData = appDataRaw ?? join(homeDir, "AppData", "Roaming");
    const localAppData = localAppDataRaw ?? join(homeDir, "AppData", "Local");
    candidates.push(join(appData, "orca", "cli", "bin", "orca.exe"), join(appData, "orca", "cli", "bin", "orca.cmd"), join(localAppData, "Programs", "orca", "resources", "bin", "orca.exe"));
  } else {
    candidates.push(join(xdgRaw ?? join(homeDir, ".config"), "orca", "cli", "bin", "orca"), join(homeDir, ".local", "bin", "orca"), "/usr/local/bin/orca");
  }
  const found = candidates.find((p) => existsSync(p)), bin = found ?? "orca";
  if (ORCA_BIN_CACHE.size >= 32) ORCA_BIN_CACHE.delete(ORCA_BIN_CACHE.keys().next().value!);
  ORCA_BIN_CACHE.set(cacheKey, { bin, expiresAt: now + (found ? ORCA_BIN_FOUND_TTL_MS : ORCA_BIN_FALLBACK_TTL_MS) });
  return bin;
}

export interface OrcaExecFn { (args: readonly string[]): string | null; }

function defaultOrcaExec(args: readonly string[]): string | null {
  const res = spawnSync(resolveOrcaCliBin(), [...args], { encoding: "utf8", timeout: 10_000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  return res.status === 0 && res.stdout ? res.stdout.trim() : null;
}

export const getOrcaVersion = (execFn: OrcaExecFn = defaultOrcaExec): string | null => execFn(["--version"]);

export function parseInstalledAgents(jsonRaw: string): readonly { readonly id: string; readonly name: string }[] {
  const parsed = JSON.parse(jsonRaw) as { ok?: boolean; result?: { agents?: Array<{ id?: string; name?: string }> } };
  if (!parsed.ok || !Array.isArray(parsed.result?.agents)) return [];
  return parsed.result.agents.filter((a): a is { id: string; name: string } => isPlainObject(a) && typeof a.id === "string" && typeof a.name === "string");
}

const SUPPORTED_EFFORT_VALUES = new Set(["low", "medium", "high", "xhigh"]);

export function parseAgentModels(agentId: string, jsonRaw: string): readonly ModelCatalogEntry[] {
  const res = parseAgentModelsOutcome(agentId, jsonRaw);
  return res.ok ? res.models : [];
}

export function parseAgentModelsOutcome(agentId: string, jsonRaw: string, fallbackError?: string): OrcaModelListOutcome {
  let parsed: { ok?: boolean; error?: string | { message?: string }; result?: { models?: Array<{ id?: string; resolvedModel?: string; efforts?: Array<{ value?: unknown }> }> } };
  try {
    parsed = JSON.parse(jsonRaw) as typeof parsed;
  } catch (err) {
    return { ok: false, models: [], errorMessage: fallbackError?.trim() || (err instanceof Error ? err.message : "invalid JSON from orca agent models") };
  }
  if (!parsed || typeof parsed !== "object" || parsed.ok !== true || !Array.isArray(parsed.result?.models)) {
    const rawErr = typeof parsed?.error === "string"
      ? parsed.error
      : parsed?.error && typeof parsed.error === "object" && typeof parsed.error.message === "string"
        ? parsed.error.message
        : undefined;
    return { ok: false, models: [], errorMessage: rawErr?.trim() || fallbackError?.trim() || "orca agent models failed" };
  }
  const entries: ModelCatalogEntry[] = [];
  for (const m of parsed.result.models) {
    if (!isPlainObject(m)) continue;
    const id = m.id ?? m.resolvedModel;
    if (typeof id !== "string" || !id || id === "default" || id.split("/").includes("group")) continue;
    const efforts = Array.isArray(m.efforts)
      ? Array.from(new Set(m.efforts.map((e) => (e && typeof e === "object" ? e.value : undefined)).filter((v): v is "low" | "medium" | "high" | "xhigh" => typeof v === "string" && SUPPORTED_EFFORT_VALUES.has(v))))
      : undefined;
    entries.push({ agent: agentId, model: id, family: inferModelFamily(id), ...(efforts !== undefined ? { efforts } : {}) });
  }
  return { ok: true, models: entries };
}

export function listInstalledOrcaAgents(environment?: string, execFn: OrcaExecFn = defaultOrcaExec): readonly { readonly id: string; readonly name: string }[] {
  const raw = execFn(["agent", "installed", ...(environment ? ["--environment", environment] : []), "--json"]);
  if (!raw) return [];
  try { return parseInstalledAgents(raw); } catch { return []; }
}

export function parseWorktreeAgents(jsonRaw: string): readonly OrcaWorktreeAgent[] {
  try {
    const parsed: unknown = JSON.parse(jsonRaw);
    const result = isPlainObject(parsed) && parsed["ok"] === true && isPlainObject(parsed["result"]) ? parsed["result"] : null;
    const agents = result?.["agents"];
    if (!Array.isArray(agents)) return [];
    const out: OrcaWorktreeAgent[] = [];
    for (const a of agents) {
      if (!isPlainObject(a) || typeof a["agent"] !== "string" || !a["agent"].trim()) continue;
      out.push({
        agent: a["agent"],
        ...(typeof a["model"] === "string" || a["model"] === null ? { model: a["model"] } : {}),
        ...(typeof a["state"] === "string" ? { state: a["state"] } : {}),
        ...(typeof a["paneKey"] === "string" ? { paneKey: a["paneKey"] } : {}),
        ...(typeof a["title"] === "string" ? { title: a["title"] } : {}),
        ...(typeof a["orcaSessionId"] === "string" ? { orcaSessionId: a["orcaSessionId"] } : {}),
        ...(typeof a["sessionId"] === "string" ? { sessionId: a["sessionId"] } : {}),
      });
    }
    return out;
  } catch { return []; }
}

export function listOrcaWorktreeAgents(worktree = "current", execFn: OrcaExecFn = defaultOrcaExec): readonly OrcaWorktreeAgent[] {
  const raw = execFn(["agent", "list", "--worktree", worktree, "--json"]);
  return raw ? parseWorktreeAgents(raw) : [];
}

const RATE_LIMIT_PROVIDER_ALIASES: Readonly<Record<string, string>> = {
  opencodego: "opencode",
  "opencode-go": "opencode",
};

function normalizeRateLimitAgentId(key: string, providerField?: string): string {
  const raw = (providerField?.trim() || key.trim()).toLowerCase();
  return RATE_LIMIT_PROVIDER_ALIASES[raw] ?? raw;
}

function parseQuotaWindow(raw: unknown): OrcaQuotaWindow | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o["usedPercent"] !== "number" || !Number.isFinite(o["usedPercent"])) return null;
  const { remainingPct } = computeRemainingPctFromUsed(o["usedPercent"]);
  return {
    remainingPct,
    usedPercent: o["usedPercent"],
    ...(typeof o["windowMinutes"] === "number" && Number.isFinite(o["windowMinutes"]) ? { windowMinutes: o["windowMinutes"] } : {}),
    ...(typeof o["resetsAt"] === "number" && Number.isFinite(o["resetsAt"]) ? { resetsAt: o["resetsAt"] } : { resetsAt: null }),
  };
}

function parseAntigravityBuckets(bucketsRaw: unknown): readonly OrcaQuotaPool[] {
  if (!Array.isArray(bucketsRaw)) return [];
  const byPool = new Map<string, { label: string; session: OrcaQuotaWindow | null; weekly: OrcaQuotaWindow | null }>();
  for (const item of bucketsRaw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const b = item as Record<string, unknown>;
    const win = parseQuotaWindow(b);
    if (!win) continue;
    const id = typeof b["id"] === "string" ? b["id"].toLowerCase() : "";
    const group = typeof b["group"] === "string" ? b["group"].toLowerCase() : "";
    const isGemini = id.startsWith("gemini-") || group.includes("gemini");
    const is3p = id.startsWith("3p-") || group.includes("claude") || group.includes("gpt");
    const poolId = isGemini ? "gemini" : is3p ? "3p" : null;
    if (!poolId) continue;
    const entry = byPool.get(poolId) ?? { label: poolId === "gemini" ? "Gemini" : "Claude/GPT", session: null, weekly: null };
    const wm = win.windowMinutes;
    const isWeekly = id.includes("weekly") || (typeof wm === "number" && wm >= 24 * 60);
    const isSession = id.includes("5h") || id.includes("session") || (typeof wm === "number" && wm > 0 && wm < 24 * 60);
    if (isWeekly) entry.weekly = win;
    else if (isSession) entry.session = win;
    byPool.set(poolId, entry);
  }
  const order = ["gemini", "3p"];
  return [...byPool.entries()]
    .sort((a, b) => (order.indexOf(a[0]) === -1 ? 99 : order.indexOf(a[0])) - (order.indexOf(b[0]) === -1 ? 99 : order.indexOf(b[0])))
    .map(([poolId, v]) => ({ poolId, label: v.label, session: v.session, weekly: v.weekly }));
}

export function parseOrcaRateLimits(jsonRaw: string): readonly OrcaAgentQuotaSnapshot[] {
  try {
    const parsed = JSON.parse(jsonRaw) as { ok?: boolean; result?: { rateLimits?: Record<string, unknown> } };
    if (!parsed.ok || !parsed.result?.rateLimits || typeof parsed.result.rateLimits !== "object") return [];
    const out: OrcaAgentQuotaSnapshot[] = [];
    const seen = new Set<string>();
    for (const [key, value] of Object.entries(parsed.result.rateLimits)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const entry = value as Record<string, unknown>;
      if (typeof entry["provider"] !== "string" && typeof entry["status"] !== "string") continue;
      const agent = normalizeRateLimitAgentId(key, typeof entry["provider"] === "string" ? entry["provider"] : undefined);
      if (!agent || seen.has(agent)) continue;
      seen.add(agent);
      const rawStatus = entry["status"];
      const status: OrcaAgentQuotaSnapshot["status"] = rawStatus === "ok" ? "ok" : rawStatus === "error" ? "error" : "unavailable";
      const usageMeta = entry["usageMetadata"];
      const rawFailureKind = usageMeta && typeof usageMeta === "object" && !Array.isArray(usageMeta)
        ? (usageMeta as Record<string, unknown>)["failureKind"]
        : undefined;
      const failureKind = typeof rawFailureKind === "string" && rawFailureKind.trim() ? rawFailureKind.trim() : undefined;
      const session = parseQuotaWindow(entry["session"]);
      const weekly = parseQuotaWindow(entry["weekly"]);
      const fableWeekly = agent === "claude" ? parseQuotaWindow(entry["fableWeekly"]) : null;
      const monthly = parseQuotaWindow(entry["monthly"]);
      const updatedAt = typeof entry["updatedAt"] === "number" && Number.isFinite(entry["updatedAt"]) ? entry["updatedAt"] : null;
      let pools: readonly OrcaQuotaPool[] | undefined;
      if (agent === "antigravity") {
        const parsedPools = parseAntigravityBuckets(entry["buckets"]);
        if (parsedPools.length > 0) pools = parsedPools;
      }
      out.push({
        agent, status,
        ...(failureKind ? { failureKind } : {}),
        session, weekly,
        ...(fableWeekly ? { fableWeekly } : {}),
        monthly,
        ...(pools ? { pools } : {}),
        updatedAt,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function fetchOrcaRateLimits(execFn: OrcaExecFn = defaultOrcaExec): readonly OrcaAgentQuotaSnapshot[] {
  const raw = execFn(["account", "list", "--json"]);
  return raw ? parseOrcaRateLimits(raw) : [];
}

export { OrcaCliPort, parseOrcaInboxMessages, type OrcaCliPortOptions } from "./port.js";
export {
  buildCheckMessagesArgs, buildWorkerReadArgs, buildWorkerReleaseArgs, buildWorkerStartArgs, buildWorkerStopArgs,
  classifyReceipt, deriveRetryRequestUUID, isRecoverableStartUnknown,
  type ClassifiedReceipt, type RawProcessOutcome, type RecoverableStartUnknown, type StartOutcomeLike,
} from "./receipt.js";
