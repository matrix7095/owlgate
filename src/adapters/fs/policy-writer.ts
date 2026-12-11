import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { validateOwlGatePolicyOverlay, type OwlGatePolicy, type OwlGatePolicyOverlay } from "../../contracts/index.js";
import { findForbiddenRepoDelegationKeys, isValidIanaTimezone, resolveDelegationConfig } from "../../kernel/delegation.js";
import { resolveCrossFamilyConfig, resolveOracleConfig, resolveReviewConfig } from "../../kernel/policy.js";
import { getAgentQuotaThreshold, resolveQuotaConfig } from "../../kernel/quota.js";
import { resolveRubricsConfig } from "../../kernel/rubrics.js";
import { hasL2HumanGuardRule } from "../../kernel/risk.js";
import { DELEGATION_KEYS, loadPolicy, ORACLE_SCALAR_KEYS, parsePolicyOverlayFile, POLICY_REL_PATH, resolveEffectiveRepoPolicyRoot, resolveGlobalPolicyPath, REVIEW_SCALAR_KEYS } from "./policy.js";

export type WritablePolicyScope = "global" | "repo";
export type PolicyWriteErrorCode = "POLICY_CONFLICT" | "POLICY_CONFIG_ERROR" | "INVALID_POLICY_VALUE" | "GATE_RELAXATION_FORBIDDEN" | "KEY_NOT_FOUND" | "IO_ERROR";
export type PolicyWriteResult =
  | { readonly ok: true; readonly path: string; readonly hash: string; readonly layer: OwlGatePolicyOverlay; readonly policy: OwlGatePolicy; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly code: PolicyWriteErrorCode; readonly error: string };
interface BaseWriteInput { readonly repoRoot?: string | null; readonly scope: WritablePolicyScope; readonly expectHash?: string; readonly expectPath?: string; readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform; }
type WriteErr = Extract<PolicyWriteResult, { ok: false }>;
type PreparedLayer = { readonly ok: true; readonly overlay: OwlGatePolicyOverlay; readonly yaml: string; readonly hash: string };

const isPlainObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const fail = (code: PolicyWriteErrorCode, error: string): WriteErr => ({ ok: false, code, error });
const tryChmod = (p: string, mode: number | null): void => { if (mode !== null) try { chmodSync(p, mode); } catch {} };

export function findRedundantRepoOverrides(repoOverlay: OwlGatePolicyOverlay, lowerPolicy: OwlGatePolicy): string[] {
  const out: string[] = [], lCf = resolveCrossFamilyConfig(lowerPolicy), lRev = resolveReviewConfig(lowerPolicy), lOra = resolveOracleConfig(lowerPolicy);
  for (const k of ["reviewer", "oracle"] as const) if (repoOverlay.cross_family?.[k] !== undefined && repoOverlay.cross_family[k] === lCf[k]) out.push(`cross_family.${k}`);
  for (const k of REVIEW_SCALAR_KEYS) if (repoOverlay.review?.[k] !== undefined && repoOverlay.review[k] === lRev[k]) out.push(`review.${k}`);
  for (const k of ORACLE_SCALAR_KEYS) if (repoOverlay.oracle?.[k] !== undefined && repoOverlay.oracle[k] === lOra[k]) out.push(`oracle.${k}`);
  const sameJson = (a: unknown, b: unknown) => a !== undefined && JSON.stringify(a) === JSON.stringify(b);
  if (sameJson(repoOverlay.roles?.oracle, lowerPolicy.roles.oracle)) out.push("roles.oracle");
  if (sameJson(repoOverlay.roles?.reviewer, lowerPolicy.roles.reviewer)) out.push("roles.reviewer");
  if (repoOverlay.quota?.agents) {
    const lQuota = resolveQuotaConfig(lowerPolicy);
    for (const [ag, rule] of Object.entries(repoOverlay.quota.agents)) {
      if (!rule) continue;
      const lower = getAgentQuotaThreshold(lQuota, ag);
      if ((rule.session ?? 0) === lower.session && (rule.weekly ?? 0) === lower.weekly) out.push(`quota.agents.${ag}`);
    }
  }
  if (repoOverlay.delegation) {
    const lDel = resolveDelegationConfig(lowerPolicy);
    if (repoOverlay.delegation.enabled !== undefined && repoOverlay.delegation.enabled === lDel.enabled) out.push("delegation.enabled");
    if (sameJson(repoOverlay.delegation.allowed_paths, lDel.allowed_paths)) out.push("delegation.allowed_paths");
  }
  if (repoOverlay.rubrics) {
    const lRub = resolveRubricsConfig(lowerPolicy);
    if (repoOverlay.rubrics.max_tokens_per_stage !== undefined && repoOverlay.rubrics.max_tokens_per_stage === lRub.maxTokensPerStage) out.push("rubrics.max_tokens_per_stage");
    if (repoOverlay.rubrics.items) {
      for (const [id, entry] of Object.entries(repoOverlay.rubrics.items)) {
        if (!entry) continue;
        const lower = lRub.items[id];
        if (lower && entry.enforcement === lower.enforcement && sameJson(entry.paths ?? null, lower.paths ?? null)) out.push(`rubrics.items.${id}`);
      }
    }
  }
  if (sameJson(repoOverlay.rules, lowerPolicy.rules)) out.push("rules");
  return out;
}

function canonicalizePolicyFilePath(filePath: string, platform: NodeJS.Platform = process.platform): string {
  let cur = resolve(filePath);
  const tail: string[] = [];
  while (!existsSync(cur)) { const p = dirname(cur); if (p === cur) break; tail.unshift(basename(cur)); cur = p; }
  try { if (existsSync(cur)) cur = realpathSync.native(cur); } catch {}
  const full = tail.length > 0 ? join(cur, ...tail) : cur;
  return platform === "win32" || /^[A-Za-z]:[\\/]/.test(full) || full.startsWith("\\\\") ? full.replace(/\//g, "\\").toLowerCase() : full;
}

function checkExpectedHashValue(filePath: string, actual: string | null, expectHash: string | undefined): string | null {
  if (expectHash === undefined) return null;
  if (actual === null) return expectHash === "absent" ? null : `Expected hash ${expectHash} for ${filePath}, but file does not exist (use --expect-hash absent).`;
  return actual === expectHash ? null : `Policy file ${filePath} changed concurrently (expected ${expectHash}, actual ${actual}).`;
}

const HELD_POLICY_LOCKS = new Set<string>();
const LOCK_STALE_MS = 30_000, LOCK_MAX_ATTEMPTS = 25, LOCK_RETRY_WAIT_MS = 20, SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));
const sleepSyncMs = (ms: number): void => { try { Atomics.wait(SLEEP_BUF, 0, 0, ms); } catch { const end = Date.now() + ms; while (Date.now() < end) {} } };
const isPidAlive = (pid: number): boolean => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException)?.code === "EPERM"; } };
function readLockOwner(lockPath: string): { readonly pid?: number; readonly token?: string } | null {
  try { const p = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown; token?: unknown }; return { ...(typeof p.pid === "number" ? { pid: p.pid } : {}), ...(typeof p.token === "string" ? { token: p.token } : {}) }; } catch { return null; }
}

function ensureRepoBackupExcluded(repoRoot: string): void {
  try {
    const excludePath = resolve(repoRoot, execFileSync("git", ["rev-parse", "--git-path", "info/exclude"], { cwd: repoRoot, encoding: "utf8" }).trim());
    mkdirSync(dirname(excludePath), { recursive: true });
    const existing = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
    const lines = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
    const missing = [".owlgate/policy.yaml.bak", ".owlgate/policy.yaml.lock"].filter((p) => !lines.has(p));
    if (missing.length > 0) writeFileSync(excludePath, `${existing && !existing.endsWith("\n") ? `${existing}\n` : existing}${missing.join("\n")}\n`, "utf8");
  } catch {}
}

function withPolicyFileLocks<T>(targetPaths: readonly string[], repoRootForExclude: string | undefined, fn: () => T):
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: "POLICY_CONFLICT" | "IO_ERROR"; readonly error: string } {
  const uniqueSorted = [...new Set(targetPaths.map((p) => resolve(p)))].sort();
  const acquired: Array<{ readonly lockPath: string; readonly fd: number; readonly token: string }> = [];
  try {
    for (const target of uniqueSorted) {
      const lockPath = `${target}.lock`;
      if (HELD_POLICY_LOCKS.has(lockPath)) return { ok: false, code: "POLICY_CONFLICT", error: `Policy file ${target} is currently locked by another concurrent write.` };
      try { mkdirSync(dirname(lockPath), { recursive: true }); } catch (err) { return { ok: false, code: "IO_ERROR", error: `Failed to create policy directory for ${target}: ${errMsg(err)}` }; }
      if (repoRootForExclude && target === resolve(join(repoRootForExclude, POLICY_REL_PATH))) ensureRepoBackupExcluded(repoRootForExclude);
      const token = randomBytes(8).toString("hex");
      let fd: number | null = null;
      for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt++) {
        try { fd = openSync(lockPath, "wx"); writeSync(fd, JSON.stringify({ pid: process.pid, token })); break; }
        catch (err) {
          if (fd !== null) { try { closeSync(fd); } catch {} fd = null; }
          if ((err as NodeJS.ErrnoException)?.code !== "EEXIST") return { ok: false, code: "IO_ERROR", error: `Failed to acquire lock ${lockPath}: ${errMsg(err)}` };
          try {
            if (Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS) {
              const owner = readLockOwner(lockPath);
              if (owner?.pid === undefined || !isPidAlive(owner.pid)) { rmSync(lockPath, { force: true }); continue; }
            }
          } catch { continue; }
          if (attempt + 1 < LOCK_MAX_ATTEMPTS) sleepSyncMs(LOCK_RETRY_WAIT_MS);
        }
      }
      if (fd === null) return { ok: false, code: "POLICY_CONFLICT", error: `Policy file ${target} is locked by another concurrent write.` };
      HELD_POLICY_LOCKS.add(lockPath); acquired.push({ lockPath, fd, token });
    }
    return { ok: true, value: fn() };
  } finally {
    for (let i = acquired.length - 1; i >= 0; i--) {
      const { lockPath, fd, token } = acquired[i]!;
      try { closeSync(fd); } catch {}
      try { if (readLockOwner(lockPath)?.token === token) rmSync(lockPath, { force: true }); } catch {}
      HELD_POLICY_LOCKS.delete(lockPath);
    }
  }
}

function writePolicyFileAtomic(filePath: string, content: string, repoRootForExclude?: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  let mode: number | null = null;
  if (existsSync(filePath)) {
    if (process.platform !== "win32") try { mode = statSync(filePath).mode & 0o777; } catch {}
    copyFileSync(filePath, `${filePath}.bak`); tryChmod(`${filePath}.bak`, mode);
    if (repoRootForExclude) ensureRepoBackupExcluded(repoRootForExclude);
  }
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmpPath, content, mode !== null ? { encoding: "utf8", mode } : "utf8"); tryChmod(tmpPath, mode);
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { renameSync(tmpPath, filePath); return; }
    catch (err) { lastErr = err; const code = (err as NodeJS.ErrnoException)?.code; if (code !== "EPERM" && code !== "EBUSY") break; }
  }
  rmSync(tmpPath, { force: true }); throw lastErr;
}

function normalizeWrittenLayer(obj: Record<string, unknown>): Record<string, unknown> {
  const next = structuredClone(obj);
  if (isPlainObject(next["quota"])) {
    if (isPlainObject(next["quota"]["agents"]) && Object.keys(next["quota"]["agents"]).length === 0) delete next["quota"]["agents"];
    if (Object.keys(next["quota"]).length === 0) delete next["quota"];
  }
  if (isPlainObject(next["delegation"])) {
    for (const k of DELEGATION_KEYS) if (next["delegation"][k] === null || (k === "script" && typeof next["delegation"][k] === "string" && !next["delegation"][k].trim())) delete next["delegation"][k];
    if (Object.keys(next["delegation"]).length === 0) delete next["delegation"];
  }
  if (isPlainObject(next["rubrics"])) {
    if (isPlainObject(next["rubrics"]["items"])) {
      for (const [id, entry] of Object.entries(next["rubrics"]["items"])) {
        if (entry === null || (isPlainObject(entry) && Object.keys(entry).length === 0)) delete next["rubrics"]["items"][id];
      }
      if (Object.keys(next["rubrics"]["items"]).length === 0) delete next["rubrics"]["items"];
    }
    if (Object.keys(next["rubrics"]).length === 0) delete next["rubrics"];
  }
  for (const k of ["cross_family", "roles", "review", "oracle"]) if (isPlainObject(next[k]) && Object.keys(next[k]).length === 0) delete next[k];
  if (next["version"] === undefined) next["version"] = 1;
  return next;
}

function resolveTargetPath(repoRoot: string | null | undefined, scope: WritablePolicyScope, env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform):
  { readonly ok: true; readonly path: string; readonly effectiveRepoRoot?: string } | WriteErr {
  if (scope === "global") {
    const p = resolveGlobalPolicyPath(env, platform);
    return p ? { ok: true, path: p } : fail("POLICY_CONFIG_ERROR", "Unable to resolve global policy path (no HOME, XDG_CONFIG_HOME, APPDATA, or OWLGATE_GLOBAL_POLICY_PATH set).");
  }
  if (!repoRoot) return fail("POLICY_CONFIG_ERROR", "repoRoot is required for repo policy scope.");
  const effectiveRepoRoot = resolveEffectiveRepoPolicyRoot(repoRoot);
  return { ok: true, path: join(effectiveRepoRoot, POLICY_REL_PATH), effectiveRepoRoot };
}

const reloadEffectiveForScope = (input: BaseWriteInput, targetPath: string, repoRawOverride?: string) =>
  loadPolicy(input.repoRoot ?? dirname(targetPath), {
    ...(input.env ? { env: input.env } : {}), ...(input.platform ? { platform: input.platform } : {}),
    ...(input.scope === "global" ? { repoPolicyOverride: null } : repoRawOverride !== undefined ? { repoPolicyOverride: { raw: repoRawOverride, path: targetPath } } : {}),
  });

function loadLayerForEdit(input: BaseWriteInput, targetPath: string): { readonly ok: true; readonly targetPath: string; readonly hash: string | null; readonly data: Record<string, unknown> } | WriteErr {
  if (input.expectPath?.trim() && canonicalizePolicyFilePath(targetPath, input.platform) !== canonicalizePolicyFilePath(input.expectPath, input.platform)) {
    return fail("POLICY_CONFLICT", `Policy target changed (expected ${input.expectPath}, actual ${targetPath}).`);
  }
  if (!existsSync(targetPath)) {
    const conflict = checkExpectedHashValue(targetPath, null, input.expectHash);
    return conflict ? fail("POLICY_CONFLICT", conflict) : { ok: true, targetPath, hash: null, data: {} };
  }
  const parsed = parsePolicyOverlayFile(targetPath, input.scope);
  if (!parsed.ok) {
    if (input.expectHash !== undefined) {
      const conflict = checkExpectedHashValue(targetPath, createHash("sha256").update(readFileSync(targetPath)).digest("hex"), input.expectHash);
      if (conflict) return fail("POLICY_CONFLICT", conflict);
    }
    return fail("POLICY_CONFIG_ERROR", parsed.err.error);
  }
  const conflict = checkExpectedHashValue(targetPath, parsed.sha256, input.expectHash);
  return conflict ? fail("POLICY_CONFLICT", conflict) : { ok: true, targetPath, hash: parsed.sha256, data: structuredClone(parsed.overlay) as Record<string, unknown> };
}

function prepareValidatedLayer(input: BaseWriteInput, targetPath: string, nextObj: Record<string, unknown>): PreparedLayer | WriteErr {
  const checked = validateOwlGatePolicyOverlay(normalizeWrittenLayer(nextObj));
  if (!checked.ok) return fail("INVALID_POLICY_VALUE", `Invalid policy overlay for ${targetPath}: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  if (input.scope === "repo") {
    const forbidden = findForbiddenRepoDelegationKeys(checked.value);
    if (forbidden.length > 0) return fail("INVALID_POLICY_VALUE", `Repo policy ${targetPath} cannot set global-only delegation keys: ${forbidden.join(", ")}.`);
  }
  const qw = checked.value.delegation?.quiet_window;
  if (qw && !isValidIanaTimezone(qw.timezone)) return fail("INVALID_POLICY_VALUE", `Invalid IANA timezone "${qw.timezone}" in ${targetPath}.`);
  if (input.scope === "global" && checked.value.rules !== undefined && !hasL2HumanGuardRule({ version: 1, roles: { oracle: [], reviewer: [] }, rules: checked.value.rules })) {
    return fail("GATE_RELAXATION_FORBIDDEN", `Global policy ${targetPath} cannot remove { when: { risk: L2 }, then: { action: human } } (INV-18).`);
  }
  const yaml = stringifyYaml(checked.value);
  return { ok: true, overlay: checked.value, yaml, hash: createHash("sha256").update(yaml, "utf8").digest("hex") };
}

function commitPreparedLayer(input: BaseWriteInput, targetPath: string, prepared: PreparedLayer, effectiveRepoRoot?: string): PolicyWriteResult {
  if (input.scope === "repo") {
    const pre = reloadEffectiveForScope(input, targetPath, prepared.yaml);
    if (!pre.ok) {
      const code: PolicyWriteErrorCode = pre.issues.some((i) => i.keyword === "gate_relaxation") ? "GATE_RELAXATION_FORBIDDEN" : "POLICY_CONFIG_ERROR";
      return fail(code, pre.error);
    }
  }
  try { writePolicyFileAtomic(targetPath, prepared.yaml, input.scope === "repo" ? (effectiveRepoRoot ?? input.repoRoot ?? undefined) : undefined); }
  catch (err) { return fail("IO_ERROR", `Failed to write ${targetPath}: ${errMsg(err)}`); }
  const reloaded = reloadEffectiveForScope(input, targetPath);
  return reloaded.ok ? { ok: true, path: targetPath, hash: prepared.hash, layer: prepared.overlay, policy: reloaded.policy, warnings: reloaded.warnings } : fail("POLICY_CONFIG_ERROR", reloaded.error);
}

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const parseKeyParts = (k: string): string[] | null => { const p = k.split(".").filter(Boolean); return p.length === 0 || p.some((s) => FORBIDDEN_SEGMENTS.has(s)) ? null : p; };

function getNested(obj: Record<string, unknown>, dottedKey: string): unknown {
  const parts = parseKeyParts(dottedKey); if (!parts) return undefined;
  let cur: unknown = obj;
  for (const seg of parts) { if (!isPlainObject(cur) || !Object.hasOwn(cur, seg)) return undefined; cur = cur[seg]; }
  return cur;
}

function setNested(obj: Record<string, unknown>, dottedKey: string, value: unknown): boolean {
  const parts = parseKeyParts(dottedKey); if (!parts) return false;
  let cur: Record<string, unknown> = obj;
  for (const seg of parts.slice(0, -1)) { if (!Object.hasOwn(cur, seg) || !isPlainObject(cur[seg])) cur[seg] = {}; cur = cur[seg] as Record<string, unknown>; }
  cur[parts[parts.length - 1]!] = structuredClone(value); return true;
}

function deleteNested(obj: Record<string, unknown>, dottedKey: string): boolean {
  const parts = parseKeyParts(dottedKey); if (!parts) return false;
  const stack: Array<{ parent: Record<string, unknown>; key: string }> = [];
  let cur: unknown = obj;
  for (const seg of parts.slice(0, -1)) { if (!isPlainObject(cur) || !Object.hasOwn(cur, seg)) return false; stack.push({ parent: cur, key: seg }); cur = cur[seg]; }
  const leaf = parts[parts.length - 1]!;
  if (!isPlainObject(cur) || !Object.hasOwn(cur, leaf)) return false;
  delete cur[leaf];
  for (let i = stack.length - 1; i >= 0; i--) { const { parent, key } = stack[i]!; if (isPlainObject(parent[key]) && Object.keys(parent[key]).length === 0) delete parent[key]; }
  return true;
}

function withSingleLayerEdit(input: BaseWriteInput, mutate: (next: Record<string, unknown>, loaded: { readonly targetPath: string; readonly hash: string | null; readonly data: Record<string, unknown> }) => PolicyWriteResult | null): PolicyWriteResult {
  const resolved = resolveTargetPath(input.repoRoot, input.scope, input.env, input.platform);
  if (!resolved.ok) return resolved;
  const locked = withPolicyFileLocks([resolved.path], input.scope === "repo" ? resolved.effectiveRepoRoot : undefined, (): PolicyWriteResult => {
    const loaded = loadLayerForEdit(input, resolved.path); if (!loaded.ok) return loaded;
    const next = structuredClone(loaded.data), early = mutate(next, loaded); if (early) return early;
    const prepared = prepareValidatedLayer(input, loaded.targetPath, next);
    return prepared.ok ? commitPreparedLayer(input, loaded.targetPath, prepared, resolved.effectiveRepoRoot) : prepared;
  });
  return locked.ok ? locked.value : locked;
}

export function applyPolicyPatch(input: BaseWriteInput & { readonly patch: Record<string, unknown> }): PolicyWriteResult {
  const patchChecked = validateOwlGatePolicyOverlay(input.patch);
  if (!patchChecked.ok) return fail("INVALID_POLICY_VALUE", `Invalid policy patch: ${patchChecked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  return withSingleLayerEdit(input, (next) => {
    const { patch } = input;
    if (Array.isArray(patch["rules"])) next["rules"] = structuredClone(patch["rules"]);
    for (const key of ["cross_family", "roles", "review", "oracle"]) {
      if (!isPlainObject(patch[key])) continue;
      const dst = isPlainObject(next[key]) ? { ...next[key] } : {};
      for (const [k, v] of Object.entries(patch[key])) if (v !== undefined) dst[k] = structuredClone(v);
      next[key] = dst;
    }
    if (isPlainObject(patch["quota"]) && isPlainObject(patch["quota"]["agents"])) {
      const prevQuota = isPlainObject(next["quota"]) ? { ...next["quota"] } : {};
      const dstAgents = isPlainObject(prevQuota["agents"]) ? { ...prevQuota["agents"] } : {};
      for (const [ag, rule] of Object.entries(patch["quota"]["agents"])) {
        if (isPlainObject(rule)) dstAgents[ag] = structuredClone(rule);
      }
      next["quota"] = { agents: dstAgents };
    }
    if (isPlainObject(patch["delegation"])) {
      const dst = isPlainObject(next["delegation"]) ? { ...next["delegation"] } : {};
      for (const [k, v] of Object.entries(patch["delegation"])) {
        if (v === undefined) continue;
        if (v === null) delete dst[k];
        else dst[k] = structuredClone(v);
      }
      if (Object.keys(dst).length > 0) next["delegation"] = dst;
      else delete next["delegation"];
    }
    if (isPlainObject(patch["rubrics"])) {
      const dst = isPlainObject(next["rubrics"]) ? { ...next["rubrics"] } : {};
      if (patch["rubrics"]["max_tokens_per_stage"] !== undefined) {
        if (patch["rubrics"]["max_tokens_per_stage"] === null) delete dst["max_tokens_per_stage"];
        else dst["max_tokens_per_stage"] = patch["rubrics"]["max_tokens_per_stage"];
      }
      if (isPlainObject(patch["rubrics"]["items"])) {
        const dstItems = isPlainObject(dst["items"]) ? { ...dst["items"] } : {};
        for (const [id, entry] of Object.entries(patch["rubrics"]["items"])) {
          if (entry === undefined) continue;
          if (entry === null) delete dstItems[id];
          else if (isPlainObject(entry)) {
            const cur = isPlainObject(dstItems[id]) ? { ...dstItems[id] } : {};
            if (entry["enforcement"] !== undefined) cur["enforcement"] = entry["enforcement"];
            if (entry["paths"] !== undefined) cur["paths"] = structuredClone(entry["paths"]);
            dstItems[id] = cur;
          }
        }
        if (Object.keys(dstItems).length > 0) dst["items"] = dstItems;
        else delete dst["items"];
      }
      if (Object.keys(dst).length > 0) next["rubrics"] = dst;
      else delete next["rubrics"];
    }
    return null;
  });
}

export const setPolicyKey = (input: BaseWriteInput & { readonly key: string; readonly value: unknown }): PolicyWriteResult =>
  withSingleLayerEdit(input, (next) => (setNested(next, input.key, input.value) ? null : fail("INVALID_POLICY_VALUE", `Invalid policy key "${input.key}".`)));

export function unsetPolicyKeys(input: BaseWriteInput & { readonly keys: readonly string[] }): PolicyWriteResult {
  return withSingleLayerEdit(input, (next, loaded) => {
    let deleted = false;
    if (loaded.hash !== null) for (const key of input.keys) if (deleteNested(next, key)) deleted = true;
    if (loaded.hash === null || !deleted) {
      const reloaded = reloadEffectiveForScope(input, loaded.targetPath);
      return reloaded.ok ? { ok: true, path: loaded.targetPath, hash: loaded.hash ?? "", layer: loaded.data as OwlGatePolicyOverlay, policy: reloaded.policy, warnings: reloaded.warnings } : fail("POLICY_CONFIG_ERROR", reloaded.error);
    }
    return null;
  });
}

const PROMOTABLE_CONTAINER_CHILDREN: Readonly<Record<string, readonly string[]>> = { review: [...REVIEW_SCALAR_KEYS], oracle: [...ORACLE_SCALAR_KEYS], cross_family: ["reviewer", "oracle"], roles: ["oracle", "reviewer"], delegation: ["enabled", "allowed_paths"] };

export function promotePolicyKeys(input: {
  readonly repoRoot: string; readonly keys: readonly string[]; readonly expectRepoHash?: string; readonly expectGlobalHash?: string;
  readonly expectRepoPath?: string; readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform;
}): { readonly ok: true; readonly promotedKeys: readonly string[]; readonly globalPath: string; readonly repoPath: string; readonly globalHash: string; readonly repoHash: string; readonly policy: OwlGatePolicy; readonly warnings: readonly string[] } | WriteErr {
  const baseEnv = { ...(input.env ? { env: input.env } : {}), ...(input.platform ? { platform: input.platform } : {}) };
  const repoIn: BaseWriteInput = { repoRoot: input.repoRoot, scope: "repo", ...baseEnv, ...(input.expectRepoHash !== undefined ? { expectHash: input.expectRepoHash } : {}), ...(input.expectRepoPath !== undefined ? { expectPath: input.expectRepoPath } : {}) };
  const globalIn: BaseWriteInput = { repoRoot: input.repoRoot, scope: "global", ...baseEnv, ...(input.expectGlobalHash !== undefined ? { expectHash: input.expectGlobalHash } : {}) };
  const repoTarget = resolveTargetPath(repoIn.repoRoot, "repo", input.env, input.platform); if (!repoTarget.ok) return repoTarget;
  const globalTarget = resolveTargetPath(globalIn.repoRoot, "global", input.env, input.platform); if (!globalTarget.ok) return globalTarget;
  const locked = withPolicyFileLocks([repoTarget.path, globalTarget.path], repoTarget.effectiveRepoRoot, () => {
    const repoLoaded = loadLayerForEdit(repoIn, repoTarget.path); if (!repoLoaded.ok) return repoLoaded;
    const globalLoaded = loadLayerForEdit(globalIn, globalTarget.path); if (!globalLoaded.ok) return globalLoaded;
    const nextGlobal = structuredClone(globalLoaded.data), nextRepo = structuredClone(repoLoaded.data), promoted: string[] = [];
    const promoteKey = (key: string): WriteErr | null => {
      if (Object.hasOwn(PROMOTABLE_CONTAINER_CHILDREN, key)) {
        const container = getNested(repoLoaded.data, key);
        if (!isPlainObject(container)) return null;
        for (const child of PROMOTABLE_CONTAINER_CHILDREN[key]!) { if (Object.hasOwn(container, child)) { const err = promoteKey(`${key}.${child}`); if (err) return err; } }
        return null;
      }
      if (key === "quota" || key === "quota.agents") {
        const agentsObj = getNested(repoLoaded.data, "quota.agents");
        if (!isPlainObject(agentsObj)) return null;
        for (const ag of Object.keys(agentsObj)) { const err = promoteKey(`quota.agents.${ag}`); if (err) return err; }
        return null;
      }
      if (key.startsWith("quota.agents.") && key.split(".").length === 3) {
        const rule = getNested(repoLoaded.data, key);
        if (!isPlainObject(rule)) return null;
        if (!promoted.includes(key)) { if (!setNested(nextGlobal, key, rule)) return fail("INVALID_POLICY_VALUE", `Invalid policy key "${key}".`); promoted.push(key); }
        deleteNested(nextRepo, key); return null;
      }
      const val = getNested(repoLoaded.data, key);
      if (val === undefined) return null;
      if (isPlainObject(val)) return fail("INVALID_POLICY_VALUE", `Cannot promote container key "${key}" directly; specify concrete leaf keys.`);
      if (!promoted.includes(key)) { if (!setNested(nextGlobal, key, val)) return fail("INVALID_POLICY_VALUE", `Invalid policy key "${key}".`); promoted.push(key); }
      deleteNested(nextRepo, key); return null;
    };
    for (const key of input.keys) { const err = promoteKey(key); if (err) return err; }
    if (promoted.length === 0) return fail("KEY_NOT_FOUND", `None of the requested keys exist in ${repoLoaded.targetPath}: ${input.keys.join(", ")}`);
    const globalPrep = prepareValidatedLayer(globalIn, globalLoaded.targetPath, nextGlobal); if (!globalPrep.ok) return globalPrep;
    const repoPrep = prepareValidatedLayer(repoIn, repoLoaded.targetPath, nextRepo); if (!repoPrep.ok) return repoPrep;
    const globalWrite = commitPreparedLayer(globalIn, globalLoaded.targetPath, globalPrep); if (!globalWrite.ok) return globalWrite;
    const repoWrite = commitPreparedLayer(repoIn, repoLoaded.targetPath, repoPrep, repoTarget.effectiveRepoRoot); if (!repoWrite.ok) return repoWrite;
    return {
      ok: true as const, promotedKeys: promoted, globalPath: globalWrite.path, repoPath: repoWrite.path, globalHash: globalWrite.hash, repoHash: repoWrite.hash, policy: repoWrite.policy,
      warnings: [...repoWrite.warnings, `Promoted ${promoted.join(", ")} to global policy ${globalWrite.path}: merged result for this repo is unchanged, and defaults for other repos on this host are updated.`],
    };
  });
  return locked.ok ? locked.value : locked;
}
