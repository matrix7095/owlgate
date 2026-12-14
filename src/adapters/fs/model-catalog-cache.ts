import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inferModelFamily } from "../../kernel/model-family.js";
import { isPlainObject } from "../../kernel/utils.js";
import type { OrcaEffort, OrcaModelInfo } from "../../ports/orca.js";

export const MODEL_CATALOG_CACHE_FILENAME = "model-catalog.json";

/**
 * Maximum age (14 days) for reusing a per-agent cached model catalog when live
 * `orca agent models` discovery fails with a retryable / renewal-due error
 * (e.g. `Claude login renewal is due`). Non-retryable failures (`cli_missing`,
 * `not_signed_in`) and uninstalled agents never fall back to cache.
 */
export const MODEL_CATALOG_FALLBACK_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export interface CachedAgentCatalog {
  readonly atMs: number;
  readonly models: readonly OrcaModelInfo[];
}

const VALID_EFFORTS = new Set<string>(["low", "medium", "high", "xhigh"]);

function sanitizeModelEntry(raw: unknown, expectedAgent?: string): OrcaModelInfo | null {
  if (!isPlainObject(raw)) return null;
  const agent = typeof raw["agent"] === "string" ? raw["agent"].trim().toLowerCase() : (expectedAgent ?? "");
  const model = typeof raw["model"] === "string" ? raw["model"].trim() : "";
  if (!agent || !model) return null;
  const rawFamily = typeof raw["family"] === "string" && raw["family"].trim() ? raw["family"].trim().toLowerCase() : inferModelFamily(model);
  const efforts = Array.isArray(raw["efforts"])
    ? Array.from(new Set(raw["efforts"].filter((e): e is OrcaEffort => typeof e === "string" && VALID_EFFORTS.has(e))))
    : undefined;
  return { agent, model, family: rawFamily, ...(efforts !== undefined ? { efforts } : {}) };
}

function sanitizeModels(raw: unknown, expectedAgent?: string): OrcaModelInfo[] {
  if (!Array.isArray(raw)) return [];
  const out: OrcaModelInfo[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const entry = sanitizeModelEntry(item, expectedAgent);
    if (!entry) continue;
    const key = `${entry.agent}\0${entry.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

export function readModelCatalogCache(stateDir: string): Record<string, CachedAgentCatalog> {
  const filePath = join(stateDir, MODEL_CATALOG_CACHE_FILENAME);
  if (!existsSync(filePath)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!isPlainObject(parsed)) return {};
    const out: Record<string, CachedAgentCatalog> = {};
    if (isPlainObject(parsed["agents"])) {
      for (const [rawKey, rawVal] of Object.entries(parsed["agents"])) {
        const key = rawKey.trim().toLowerCase();
        if (!key || !isPlainObject(rawVal)) continue;
        const atMs = typeof rawVal["atMs"] === "number" && Number.isFinite(rawVal["atMs"]) ? rawVal["atMs"] : null;
        if (atMs === null) continue;
        const models = sanitizeModels(rawVal["models"], key);
        if (models.length > 0) out[key] = { atMs, models };
      }
      return out;
    }
    const topAtMs = typeof parsed["atMs"] === "number" && Number.isFinite(parsed["atMs"]) ? parsed["atMs"] : null;
    if (topAtMs === null) return {};
    const flat = sanitizeModels(parsed["catalog"]);
    const grouped = new Map<string, OrcaModelInfo[]>();
    for (const m of flat) {
      const list = grouped.get(m.agent);
      if (list) list.push(m);
      else grouped.set(m.agent, [m]);
    }
    for (const [agent, models] of grouped) out[agent] = { atMs: topAtMs, models };
    return out;
  } catch {
    return {};
  }
}

export function writeModelCatalogCache(
  stateDir: string,
  agents: Readonly<Record<string, CachedAgentCatalog>>,
  nowMs: number,
): void {
  const filePath = join(stateDir, MODEL_CATALOG_CACHE_FILENAME);
  const tmpPath = join(stateDir, `.${MODEL_CATALOG_CACHE_FILENAME}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    mkdirSync(stateDir, { recursive: true });
    const cleanAgents: Record<string, CachedAgentCatalog> = {};
    const flat: OrcaModelInfo[] = [];
    for (const [rawKey, entry] of Object.entries(agents)) {
      const key = rawKey.trim().toLowerCase();
      if (!key || !Number.isFinite(entry.atMs) || entry.models.length === 0) continue;
      cleanAgents[key] = { atMs: entry.atMs, models: entry.models };
      flat.push(...entry.models);
    }
    const payload = JSON.stringify({ version: 1, atMs: nowMs, catalog: flat, agents: cleanAgents });
    writeFileSync(tmpPath, payload, "utf8");
    renameSync(tmpPath, filePath);
  } catch {
    try { rmSync(tmpPath, { force: true }); } catch {}
  }
}
