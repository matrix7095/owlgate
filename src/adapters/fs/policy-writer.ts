import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { validateOwlGatePolicyOverlay, type OwlGatePolicy, type OwlGatePolicyOverlay } from "../../contracts/index.js";
import { resolveCrossFamilyConfig, resolveOracleConfig, resolveReviewConfig } from "../../kernel/policy.js";
import { hasL2HumanGuardRule } from "../../kernel/risk.js";
import {
  loadPolicy,
  ORACLE_SCALAR_KEYS,
  parsePolicyOverlayFile,
  POLICY_REL_PATH,
  resolveEffectiveRepoPolicyRoot,
  resolveGlobalPolicyPath,
  REVIEW_SCALAR_KEYS,
} from "./policy.js";

export type WritablePolicyScope = "global" | "repo";

export type PolicyWriteErrorCode =
  | "POLICY_CONFLICT"
  | "POLICY_CONFIG_ERROR"
  | "INVALID_POLICY_VALUE"
  | "GATE_RELAXATION_FORBIDDEN"
  | "KEY_NOT_FOUND"
  | "IO_ERROR";

export type PolicyWriteResult =
  | { readonly ok: true; readonly path: string; readonly hash: string; readonly layer: OwlGatePolicyOverlay; readonly policy: OwlGatePolicy; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly code: PolicyWriteErrorCode; readonly error: string };

interface BaseWriteInput {
  readonly repoRoot?: string | null;
  readonly scope: WritablePolicyScope;
  readonly expectHash?: string;
  readonly expectPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

export function findRedundantRepoOverrides(repoOverlay: OwlGatePolicyOverlay, lowerPolicy: OwlGatePolicy): string[] {
  const out: string[] = [];
  const lowerCf = resolveCrossFamilyConfig(lowerPolicy);
  const lowerReview = resolveReviewConfig(lowerPolicy);
  const lowerOracle = resolveOracleConfig(lowerPolicy);
  if (repoOverlay.enforce !== undefined && repoOverlay.enforce === (lowerPolicy.enforce ?? true)) out.push("enforce");
  const repoRevCf = repoOverlay.cross_family?.reviewer ?? repoOverlay.review?.reviewer_family;
  if (repoRevCf !== undefined && repoRevCf === lowerCf.reviewer) out.push("cross_family.reviewer");
  if (repoOverlay.cross_family?.oracle !== undefined && repoOverlay.cross_family.oracle === lowerCf.oracle) out.push("cross_family.oracle");
  for (const k of REVIEW_SCALAR_KEYS) {
    if (repoOverlay.review?.[k] !== undefined && repoOverlay.review[k] === lowerReview[k]) out.push(`review.${k}`);
  }
  for (const k of ORACLE_SCALAR_KEYS) {
    if (repoOverlay.oracle?.[k] !== undefined && repoOverlay.oracle[k] === lowerOracle[k]) out.push(`oracle.${k}`);
  }
  if (repoOverlay.roles?.oracle !== undefined && JSON.stringify(repoOverlay.roles.oracle) === JSON.stringify(lowerPolicy.roles.oracle)) out.push("roles.oracle");
  if (repoOverlay.roles?.reviewer !== undefined && JSON.stringify(repoOverlay.roles.reviewer) === JSON.stringify(lowerPolicy.roles.reviewer)) out.push("roles.reviewer");
  if (repoOverlay.rules !== undefined && JSON.stringify(repoOverlay.rules) === JSON.stringify(lowerPolicy.rules)) out.push("rules");
  return out;
}

function canonicalizePolicyFilePath(filePath: string, platform: NodeJS.Platform = process.platform): string {
  let cur = resolve(filePath);
  const tail: string[] = [];
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) break;
    tail.unshift(basename(cur));
    cur = parent;
  }
  try {
    if (existsSync(cur)) cur = realpathSync.native(cur);
  } catch {
  }
  const full = tail.length > 0 ? join(cur, ...tail) : cur;
  const isWin = platform === "win32" || /^[A-Za-z]:[\\/]/.test(full) || full.startsWith("\\\\");
  return isWin ? full.replace(/\//g, "\\").toLowerCase() : full;
}

function checkExpectedTargetPath(
  actualPath: string,
  expectPath: string | undefined,
  platform?: NodeJS.Platform,
): string | null {
  if (!expectPath?.trim()) return null;
  if (canonicalizePolicyFilePath(actualPath, platform) !== canonicalizePolicyFilePath(expectPath, platform)) {
    return `Policy target changed (expected ${expectPath}, actual ${actualPath}).`;
  }
  return null;
}

function checkExpectedHashValue(filePath: string, actual: string | null, expectHash: string | undefined): string | null {
  if (expectHash === undefined) return null;
  if (actual === null) {
    return expectHash === "absent" ? null : `Expected hash ${expectHash} for ${filePath}, but file does not exist (use --expect-hash absent).`;
  }
  return actual === expectHash ? null : `Policy file ${filePath} changed concurrently (expected ${expectHash}, actual ${actual}).`;
}

const HELD_POLICY_LOCKS = new Set<string>();
const LOCK_STALE_MS = 30_000;
const LOCK_MAX_ATTEMPTS = 25;
const LOCK_RETRY_WAIT_MS = 20;
const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepSyncMs(ms: number): void {
  try {
    Atomics.wait(SLEEP_BUF, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback busy wait if Atomics.wait is disallowed on main thread.
    }
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

function readLockOwner(lockPath: string): { readonly pid?: number; readonly token?: string } | null {
  try {
    const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown; token?: unknown };
    return {
      ...(typeof parsed.pid === "number" ? { pid: parsed.pid } : {}),
      ...(typeof parsed.token === "string" ? { token: parsed.token } : {}),
    };
  } catch {
    return null;
  }
}

function withPolicyFileLocks<T>(
  targetPaths: readonly string[],
  repoRootForExclude: string | undefined,
  fn: () => T,
): { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: "POLICY_CONFLICT" | "IO_ERROR"; readonly error: string } {
  const uniqueSorted = [...new Set(targetPaths.map((p) => resolve(p)))].sort();
  const acquired: Array<{ readonly lockPath: string; readonly fd: number; readonly token: string }> = [];
  const releaseAll = (): void => {
    for (let i = acquired.length - 1; i >= 0; i--) {
      const { lockPath, fd, token } = acquired[i]!;
      try {
        closeSync(fd);
      } catch {
      }
      try {
        const current = readLockOwner(lockPath);
        if (current?.token === token) {
          rmSync(lockPath, { force: true });
        }
      } catch {
      }
      HELD_POLICY_LOCKS.delete(lockPath);
    }
  };
  try {
    for (const target of uniqueSorted) {
      const lockPath = `${target}.lock`;
      if (HELD_POLICY_LOCKS.has(lockPath)) {
        releaseAll();
        return {
          ok: false,
          code: "POLICY_CONFLICT",
          error: `Policy file ${target} is currently locked by another concurrent write.`,
        };
      }
      try {
        mkdirSync(dirname(lockPath), { recursive: true });
      } catch (err) {
        releaseAll();
        return {
          ok: false,
          code: "IO_ERROR",
          error: `Failed to create policy directory for ${target}: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      if (repoRootForExclude && target === resolve(join(repoRootForExclude, POLICY_REL_PATH))) {
        ensureRepoBackupExcluded(repoRootForExclude);
      }
      const token = randomBytes(8).toString("hex");
      let fd: number | null = null;
      for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt++) {
        try {
          fd = openSync(lockPath, "wx");
          writeSync(fd, JSON.stringify({ pid: process.pid, token }));
          break;
        } catch (err) {
          if (fd !== null) {
            try {
              closeSync(fd);
            } catch {
            }
            fd = null;
          }
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code !== "EEXIST") {
            releaseAll();
            return {
              ok: false,
              code: "IO_ERROR",
              error: `Failed to acquire lock ${lockPath}: ${err instanceof Error ? err.message : String(err)}`,
            };
          }
          try {
            const st = statSync(lockPath);
            if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
              const owner = readLockOwner(lockPath);
              const ownerDead = owner?.pid !== undefined ? !isPidAlive(owner.pid) : true;
              if (ownerDead) {
                rmSync(lockPath, { force: true });
                continue;
              }
            }
          } catch {
            continue;
          }
          if (attempt + 1 < LOCK_MAX_ATTEMPTS) sleepSyncMs(LOCK_RETRY_WAIT_MS);
        }
      }
      if (fd === null) {
        releaseAll();
        return {
          ok: false,
          code: "POLICY_CONFLICT",
          error: `Policy file ${target} is locked by another concurrent write.`,
        };
      }
      HELD_POLICY_LOCKS.add(lockPath);
      acquired.push({ lockPath, fd, token });
    }
    return { ok: true, value: fn() };
  } finally {
    releaseAll();
  }
}

function ensureRepoBackupExcluded(repoRoot: string): void {
  const patterns = [".owlgate/policy.yaml.bak", ".owlgate/policy.yaml.lock"];
  try {
    const rel = execFileSync("git", ["rev-parse", "--git-path", "info/exclude"], { cwd: repoRoot, encoding: "utf8" }).trim();
    const excludePath = resolve(repoRoot, rel);
    mkdirSync(dirname(excludePath), { recursive: true });
    const existing = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
    const lines = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
    const missing = patterns.filter((p) => !lines.has(p));
    if (missing.length > 0) {
      const prefix = existing.length > 0 && !existing.endsWith("\n") ? `${existing}\n` : existing;
      writeFileSync(excludePath, `${prefix}${missing.join("\n")}\n`, "utf8");
    }
  } catch {
  }
}

function writePolicyFileAtomic(filePath: string, content: string, repoRootForExclude?: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  let existingMode: number | null = null;
  if (existsSync(filePath)) {
    if (process.platform !== "win32") {
      try {
        existingMode = statSync(filePath).mode & 0o777;
      } catch {
        existingMode = null;
      }
    }
    copyFileSync(filePath, `${filePath}.bak`);
    if (existingMode !== null) {
      try {
        chmodSync(`${filePath}.bak`, existingMode);
      } catch {
      }
    }
    if (repoRootForExclude) ensureRepoBackupExcluded(repoRootForExclude);
  }
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmpPath, content, existingMode !== null ? { encoding: "utf8", mode: existingMode } : "utf8");
  if (existingMode !== null) {
    try {
      chmodSync(tmpPath, existingMode);
    } catch {
    }
  }
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "EPERM" && code !== "EBUSY") break;
    }
  }
  rmSync(tmpPath, { force: true });
  throw lastErr;
}

function normalizeWrittenLayer(obj: Record<string, unknown>): Record<string, unknown> {
  const next = structuredClone(obj);
  if (isPlainObject(next["review"]) && next["review"]["reviewer_family"] !== undefined) {
    const cf = isPlainObject(next["cross_family"]) ? { ...next["cross_family"] } : {};
    if (cf["reviewer"] === undefined) cf["reviewer"] = next["review"]["reviewer_family"];
    next["cross_family"] = cf;
    delete next["review"]["reviewer_family"];
  }
  for (const k of ["cross_family", "roles", "review"]) {
    if (isPlainObject(next[k]) && Object.keys(next[k]).length === 0) delete next[k];
  }
  if (next["version"] === undefined) next["version"] = 1;
  return next;
}

function resolveTargetPath(
  repoRoot: string | null | undefined,
  scope: WritablePolicyScope,
  env?: NodeJS.ProcessEnv,
  platform?: NodeJS.Platform,
): { readonly ok: true; readonly path: string; readonly effectiveRepoRoot?: string } | Extract<PolicyWriteResult, { ok: false }> {
  if (scope === "global") {
    const p = resolveGlobalPolicyPath(env, platform);
    if (!p) {
      return {
        ok: false,
        code: "POLICY_CONFIG_ERROR",
        error: "Unable to resolve global policy path (no HOME, XDG_CONFIG_HOME, APPDATA, or OWLGATE_GLOBAL_POLICY_PATH set).",
      };
    }
    return { ok: true, path: p };
  }
  if (!repoRoot) {
    return { ok: false, code: "POLICY_CONFIG_ERROR", error: "repoRoot is required for repo policy scope." };
  }
  const effectiveRepoRoot = resolveEffectiveRepoPolicyRoot(repoRoot);
  return { ok: true, path: join(effectiveRepoRoot, POLICY_REL_PATH), effectiveRepoRoot };
}

function reloadEffectiveForScope(
  input: BaseWriteInput,
  targetPath: string,
  repoRawOverride?: string,
) {
  const root = input.repoRoot ?? dirname(targetPath);
  return loadPolicy(root, {
    ...(input.env ? { env: input.env } : {}),
    ...(input.platform ? { platform: input.platform } : {}),
    ...(input.scope === "global"
      ? { repoPolicyOverride: null }
      : repoRawOverride !== undefined
        ? { repoPolicyOverride: { raw: repoRawOverride, path: targetPath } }
        : {}),
  });
}

function loadLayerForEdit(
  input: BaseWriteInput,
):
  | { readonly ok: true; readonly targetPath: string; readonly hash: string | null; readonly data: Record<string, unknown> }
  | Extract<PolicyWriteResult, { ok: false }> {
  const resolved = resolveTargetPath(input.repoRoot, input.scope, input.env, input.platform);
  if (!resolved.ok) return resolved;
  const targetPath = resolved.path;
  const targetConflict = checkExpectedTargetPath(targetPath, input.expectPath, input.platform);
  if (targetConflict) return { ok: false, code: "POLICY_CONFLICT", error: targetConflict };
  if (!existsSync(targetPath)) {
    const conflict = checkExpectedHashValue(targetPath, null, input.expectHash);
    if (conflict) return { ok: false, code: "POLICY_CONFLICT", error: conflict };
    return { ok: true, targetPath, hash: null, data: {} };
  }
  const parsed = parsePolicyOverlayFile(targetPath, input.scope);
  if (!parsed.ok) {
    if (input.expectHash !== undefined) {
      const actualHash = createHash("sha256").update(readFileSync(targetPath)).digest("hex");
      const conflict = checkExpectedHashValue(targetPath, actualHash, input.expectHash);
      if (conflict) return { ok: false, code: "POLICY_CONFLICT", error: conflict };
    }
    return { ok: false, code: "POLICY_CONFIG_ERROR", error: parsed.err.error };
  }
  const conflict = checkExpectedHashValue(targetPath, parsed.sha256, input.expectHash);
  if (conflict) return { ok: false, code: "POLICY_CONFLICT", error: conflict };
  return { ok: true, targetPath, hash: parsed.sha256, data: structuredClone(parsed.overlay) as Record<string, unknown> };
}

function prepareValidatedLayer(
  input: BaseWriteInput,
  targetPath: string,
  nextObj: Record<string, unknown>,
):
  | { readonly ok: true; readonly overlay: OwlGatePolicyOverlay; readonly yaml: string; readonly hash: string }
  | Extract<PolicyWriteResult, { ok: false }> {
  const checked = validateOwlGatePolicyOverlay(normalizeWrittenLayer(nextObj));
  if (!checked.ok) {
    return { ok: false, code: "INVALID_POLICY_VALUE", error: `Invalid policy overlay for ${targetPath}: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}` };
  }
  if (input.scope === "global" && checked.value.rules !== undefined) {
    if (!hasL2HumanGuardRule({ version: 1, roles: { oracle: [], reviewer: [] }, rules: checked.value.rules })) {
      return { ok: false, code: "GATE_RELAXATION_FORBIDDEN", error: `Global policy ${targetPath} cannot remove { when: { risk: L2 }, then: { action: human } } (INV-18).` };
    }
  }
  const yaml = stringifyYaml(checked.value);
  const hash = createHash("sha256").update(yaml, "utf8").digest("hex");
  return { ok: true, overlay: checked.value, yaml, hash };
}

function validateAndCommitLayer(
  input: BaseWriteInput,
  targetPath: string,
  nextObj: Record<string, unknown>,
  effectiveRepoRoot?: string,
): PolicyWriteResult {
  const prepared = prepareValidatedLayer(input, targetPath, nextObj);
  if (!prepared.ok) return prepared;
  if (input.scope === "repo") {
    const preCheck = reloadEffectiveForScope(input, targetPath, prepared.yaml);
    if (!preCheck.ok) return { ok: false, code: "POLICY_CONFIG_ERROR", error: preCheck.error };
  }
  try {
    const repoRootForExclude = input.scope === "repo" ? (effectiveRepoRoot ?? input.repoRoot ?? undefined) : undefined;
    writePolicyFileAtomic(targetPath, prepared.yaml, repoRootForExclude);
  } catch (err) {
    return { ok: false, code: "IO_ERROR", error: `Failed to write ${targetPath}: ${err instanceof Error ? err.message : String(err)}` };
  }
  const reloaded = reloadEffectiveForScope(input, targetPath);
  if (!reloaded.ok) return { ok: false, code: "POLICY_CONFIG_ERROR", error: reloaded.error };
  return { ok: true, path: targetPath, hash: prepared.hash, layer: prepared.overlay, policy: reloaded.policy, warnings: reloaded.warnings };
}

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

function getNested(obj: Record<string, unknown>, dottedKey: string): unknown {
  let cur: unknown = obj;
  for (const seg of dottedKey.split(".").filter(Boolean)) {
    if (FORBIDDEN_SEGMENTS.has(seg) || !isPlainObject(cur) || !Object.hasOwn(cur, seg)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

function setNested(obj: Record<string, unknown>, dottedKey: string, value: unknown): boolean {
  const parts = dottedKey.split(".").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => FORBIDDEN_SEGMENTS.has(p))) return false;
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i]!;
    if (!Object.hasOwn(cur, seg) || !isPlainObject(cur[seg])) cur[seg] = {};
    cur = cur[seg] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]!] = structuredClone(value);
  return true;
}

function deleteNested(obj: Record<string, unknown>, dottedKey: string): boolean {
  const parts = dottedKey.split(".").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => FORBIDDEN_SEGMENTS.has(p))) return false;
  const stack: Array<{ parent: Record<string, unknown>; key: string }> = [];
  let cur: unknown = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i]!;
    if (!isPlainObject(cur) || !Object.hasOwn(cur, seg)) return false;
    stack.push({ parent: cur, key: seg });
    cur = cur[seg];
  }
  const leaf = parts[parts.length - 1]!;
  if (!isPlainObject(cur) || !Object.hasOwn(cur, leaf)) return false;
  delete cur[leaf];
  for (let i = stack.length - 1; i >= 0; i--) {
    const { parent, key } = stack[i]!;
    if (isPlainObject(parent[key]) && Object.keys(parent[key]).length === 0) delete parent[key];
  }
  return true;
}

export function applyPolicyPatch(input: BaseWriteInput & { readonly patch: Record<string, unknown> }): PolicyWriteResult {
  const patchChecked = validateOwlGatePolicyOverlay(input.patch);
  if (!patchChecked.ok) {
    return { ok: false, code: "INVALID_POLICY_VALUE", error: `Invalid policy patch: ${patchChecked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}` };
  }
  const resolved = resolveTargetPath(input.repoRoot, input.scope, input.env, input.platform);
  if (!resolved.ok) return resolved;
  const locked = withPolicyFileLocks(
    [resolved.path],
    input.scope === "repo" ? resolved.effectiveRepoRoot : undefined,
    (): PolicyWriteResult => {
      const loaded = loadLayerForEdit(input);
      if (!loaded.ok) return loaded;
      const next = structuredClone(loaded.data);
      const { patch } = input;
      if (typeof patch["enforce"] === "boolean") next["enforce"] = patch["enforce"];
      const patchCf = isPlainObject(patch["cross_family"]) ? patch["cross_family"] : undefined;
      if (patchCf) {
        const cf = isPlainObject(next["cross_family"]) ? { ...next["cross_family"] } : {};
        if (patchCf["reviewer"] !== undefined) cf["reviewer"] = patchCf["reviewer"];
        if (patchCf["oracle"] !== undefined) cf["oracle"] = patchCf["oracle"];
        next["cross_family"] = cf;
      }
      if (isPlainObject(patch["roles"])) {
        const roles = isPlainObject(next["roles"]) ? { ...next["roles"] } : {};
        if (Array.isArray(patch["roles"]["oracle"])) roles["oracle"] = structuredClone(patch["roles"]["oracle"]);
        if (Array.isArray(patch["roles"]["reviewer"])) roles["reviewer"] = structuredClone(patch["roles"]["reviewer"]);
        next["roles"] = roles;
      }
      if (isPlainObject(patch["review"])) {
        const rev = isPlainObject(next["review"]) ? { ...next["review"] } : {};
        for (const [k, v] of Object.entries(patch["review"])) if (v !== undefined) rev[k] = v;
        if (patch["review"]["reviewer_family"] !== undefined && patchCf?.["reviewer"] === undefined) {
          const cf = isPlainObject(next["cross_family"]) ? { ...next["cross_family"] } : {};
          cf["reviewer"] = patch["review"]["reviewer_family"];
          next["cross_family"] = cf;
          delete rev["reviewer_family"];
        }
        next["review"] = rev;
      }
      if (isPlainObject(patch["oracle"])) {
        const ora = isPlainObject(next["oracle"]) ? { ...next["oracle"] } : {};
        for (const [k, v] of Object.entries(patch["oracle"])) if (v !== undefined) ora[k] = v;
        next["oracle"] = ora;
      }
      if (Array.isArray(patch["rules"])) next["rules"] = structuredClone(patch["rules"]);
      return validateAndCommitLayer(input, loaded.targetPath, next, resolved.effectiveRepoRoot);
    },
  );
  return locked.ok ? locked.value : locked;
}

export function setPolicyKey(input: BaseWriteInput & { readonly key: string; readonly value: unknown }): PolicyWriteResult {
  const resolved = resolveTargetPath(input.repoRoot, input.scope, input.env, input.platform);
  if (!resolved.ok) return resolved;
  const locked = withPolicyFileLocks(
    [resolved.path],
    input.scope === "repo" ? resolved.effectiveRepoRoot : undefined,
    (): PolicyWriteResult => {
      const loaded = loadLayerForEdit(input);
      if (!loaded.ok) return loaded;
      const next = structuredClone(loaded.data);
      const canonical = input.key === "review.reviewer_family" ? "cross_family.reviewer" : input.key;
      if (!setNested(next, canonical, input.value)) {
        return { ok: false, code: "INVALID_POLICY_VALUE", error: `Invalid policy key "${input.key}".` };
      }
      if (input.key === "review.reviewer_family") deleteNested(next, "review.reviewer_family");
      return validateAndCommitLayer(input, loaded.targetPath, next, resolved.effectiveRepoRoot);
    },
  );
  return locked.ok ? locked.value : locked;
}

export function unsetPolicyKeys(input: BaseWriteInput & { readonly keys: readonly string[] }): PolicyWriteResult {
  const resolved = resolveTargetPath(input.repoRoot, input.scope, input.env, input.platform);
  if (!resolved.ok) return resolved;
  const locked = withPolicyFileLocks(
    [resolved.path],
    input.scope === "repo" ? resolved.effectiveRepoRoot : undefined,
    (): PolicyWriteResult => {
      const loaded = loadLayerForEdit(input);
      if (!loaded.ok) return loaded;
      const next = structuredClone(loaded.data);
      let deleted = false;
      if (loaded.hash !== null) {
        for (const key of input.keys) {
          if (deleteNested(next, key)) deleted = true;
          if (
            (key === "cross_family.reviewer" || key === "review.reviewer_family") &&
            (deleteNested(next, "cross_family.reviewer") || deleteNested(next, "review.reviewer_family"))
          ) {
            deleted = true;
          }
        }
      }
      if (loaded.hash === null || !deleted) {
        const reloaded = reloadEffectiveForScope(input, loaded.targetPath);
        if (!reloaded.ok) return { ok: false, code: "POLICY_CONFIG_ERROR", error: reloaded.error };
        return {
          ok: true,
          path: loaded.targetPath,
          hash: loaded.hash ?? "",
          layer: loaded.data as OwlGatePolicyOverlay,
          policy: reloaded.policy,
          warnings: reloaded.warnings,
        };
      }
      return validateAndCommitLayer(input, loaded.targetPath, next, resolved.effectiveRepoRoot);
    },
  );
  return locked.ok ? locked.value : locked;
}

const PROMOTABLE_CONTAINER_CHILDREN: Readonly<Record<string, readonly string[]>> = {
  review: [...REVIEW_SCALAR_KEYS, "reviewer_family"],
  oracle: [...ORACLE_SCALAR_KEYS],
  cross_family: ["reviewer", "oracle"],
  roles: ["oracle", "reviewer"],
};

export function promotePolicyKeys(input: {
  readonly repoRoot: string;
  readonly keys: readonly string[];
  readonly expectRepoHash?: string;
  readonly expectGlobalHash?: string;
  readonly expectRepoPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
}):
  | { readonly ok: true; readonly promotedKeys: readonly string[]; readonly globalPath: string; readonly repoPath: string; readonly globalHash: string; readonly repoHash: string; readonly policy: OwlGatePolicy; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly code: PolicyWriteErrorCode; readonly error: string } {
  const repoIn: BaseWriteInput = { repoRoot: input.repoRoot, scope: "repo", ...(input.expectRepoHash !== undefined ? { expectHash: input.expectRepoHash } : {}), ...(input.expectRepoPath !== undefined ? { expectPath: input.expectRepoPath } : {}), ...(input.env ? { env: input.env } : {}), ...(input.platform ? { platform: input.platform } : {}) };
  const globalIn: BaseWriteInput = { repoRoot: input.repoRoot, scope: "global", ...(input.expectGlobalHash !== undefined ? { expectHash: input.expectGlobalHash } : {}), ...(input.env ? { env: input.env } : {}), ...(input.platform ? { platform: input.platform } : {}) };
  const repoTarget = resolveTargetPath(repoIn.repoRoot, "repo", input.env, input.platform);
  if (!repoTarget.ok) return repoTarget;
  const globalTarget = resolveTargetPath(globalIn.repoRoot, "global", input.env, input.platform);
  if (!globalTarget.ok) return globalTarget;

  const locked = withPolicyFileLocks(
    [repoTarget.path, globalTarget.path],
    repoTarget.effectiveRepoRoot,
    () => {
      const repoLoaded = loadLayerForEdit(repoIn);
      if (!repoLoaded.ok) return repoLoaded;
      const globalLoaded = loadLayerForEdit(globalIn);
      if (!globalLoaded.ok) return globalLoaded;

      const nextGlobal = structuredClone(globalLoaded.data);
      const nextRepo = structuredClone(repoLoaded.data);
      const promoted: string[] = [];
      const promoteSingleKey = (
        key: string,
        allowAliasLookup = true,
      ): Extract<PolicyWriteResult, { ok: false }> | null => {
        if (Object.hasOwn(PROMOTABLE_CONTAINER_CHILDREN, key)) {
          const container = getNested(repoLoaded.data, key);
          if (!isPlainObject(container)) return null;
          const hasCanonicalReviewer = getNested(repoLoaded.data, "cross_family.reviewer") !== undefined;
          const children = PROMOTABLE_CONTAINER_CHILDREN[key]!;
          for (const child of children) {
            if (!Object.hasOwn(container, child)) continue;
            // Skip shadowed legacy review.reviewer_family when canonical cross_family.reviewer takes precedence.
            if (key === "review" && child === "reviewer_family" && hasCanonicalReviewer) continue;
            const childErr = promoteSingleKey(`${key}.${child}`, false);
            if (childErr) return childErr;
          }
          return null;
        }
        const isReviewerFamily = key === "cross_family.reviewer" || key === "review.reviewer_family";
        const val =
          isReviewerFamily && allowAliasLookup
            ? (getNested(repoLoaded.data, "cross_family.reviewer") ?? getNested(repoLoaded.data, "review.reviewer_family"))
            : getNested(repoLoaded.data, key);
        if (val === undefined) return null;
        if (isPlainObject(val)) {
          return {
            ok: false,
            code: "INVALID_POLICY_VALUE",
            error: `Cannot promote container key "${key}" directly; specify concrete leaf keys.`,
          };
        }
        const canonical = isReviewerFamily ? "cross_family.reviewer" : key;
        if (!promoted.includes(canonical)) {
          if (!setNested(nextGlobal, canonical, val)) {
            return { ok: false, code: "INVALID_POLICY_VALUE", error: `Invalid policy key "${key}".` };
          }
          promoted.push(canonical);
        }
        deleteNested(nextRepo, key);
        if (isReviewerFamily) {
          deleteNested(nextRepo, "cross_family.reviewer");
          deleteNested(nextRepo, "review.reviewer_family");
        }
        return null;
      };

      for (const key of input.keys) {
        const err = promoteSingleKey(key);
        if (err) return err;
      }
      if (promoted.length === 0) {
        return { ok: false as const, code: "KEY_NOT_FOUND" as const, error: `None of the requested keys exist in ${repoLoaded.targetPath}: ${input.keys.join(", ")}` };
      }
      // Pre-validate both layers before touching disk so a validation error never leaves partial state.
      const globalPrep = prepareValidatedLayer(globalIn, globalLoaded.targetPath, nextGlobal);
      if (!globalPrep.ok) return globalPrep;
      const repoPrep = prepareValidatedLayer(repoIn, repoLoaded.targetPath, nextRepo);
      if (!repoPrep.ok) return repoPrep;
      // Write global layer first so a partial I/O failure never changes this repo's effective policy.
      const globalWrite = validateAndCommitLayer(globalIn, globalLoaded.targetPath, nextGlobal);
      if (!globalWrite.ok) return globalWrite;
      const repoWrite = validateAndCommitLayer(repoIn, repoLoaded.targetPath, nextRepo, repoTarget.effectiveRepoRoot);
      if (!repoWrite.ok) return repoWrite;
      return {
        ok: true as const,
        promotedKeys: promoted,
        globalPath: globalWrite.path,
        repoPath: repoWrite.path,
        globalHash: globalWrite.hash,
        repoHash: repoWrite.hash,
        policy: repoWrite.policy,
        warnings: [
          ...repoWrite.warnings,
          `已将 ${promoted.join(", ")} 提升至全局策略 ${globalWrite.path}：本仓库合并结果不变，但同主机其他仓库的默认策略将随之更新。`,
        ],
      };
    },
  );
  return locked.ok ? locked.value : locked;
}
