import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { loadPolicy, POLICY_REL_PATH } from "../../adapters/fs/policy.js";
import { resolveRepoRoot } from "../../adapters/git/index.js";
import { validateOwlGatePolicy, type OwlGatePolicy } from "../../contracts/index.js";
import { DEFAULT_REVIEW_CONFIG } from "../../kernel/policy.js";
import { emptyPolicySummary, policyObjectToSummaryView, type PolicyCandidateView, type PolicyFieldSource, type PolicySavePatch, type PolicySummaryView } from "./v1-panel-service.js";

export type PolicyScope = "global" | "repo";
type FamilyMode = "prefer_cross" | "require_cross" | "any";
const REVIEW_SCALARS = ["arbitrate_after", "max_rounds", "rotate_after_rounds", "rotate_after_tokens", "timeout_minutes"] as const;
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const asFamily = (v: unknown): FamilyMode | undefined => (v === "prefer_cross" || v === "require_cross" || v === "any" ? v : undefined);

export function resolveLocalGlobalPolicyPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const override = env["OWLGATE_GLOBAL_POLICY_PATH"]?.trim();
  if (override) return override;
  return platform === "win32"
    ? join(env["APPDATA"]?.trim() || join(homedir(), "AppData", "Roaming"), "owlgate", "policy.yaml")
    : join(env["XDG_CONFIG_HOME"]?.trim() || join(homedir(), ".config"), "owlgate", "policy.yaml");
}

function ensureGitExcludeBackup(repoRoot: string): void {
  try {
    const rawGitDir = execFileSync("git", ["rev-parse", "--git-dir"], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (!rawGitDir) return;
    const gitDir = isAbsolute(rawGitDir) ? rawGitDir : resolve(repoRoot, rawGitDir);
    const excludePath = join(gitDir, "info", "exclude");
    const entry = `${POLICY_REL_PATH}.bak`;
    const cur = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
    if (cur.split(/\r?\n/).some((line) => line.trim() === entry)) return;
    mkdirSync(dirname(excludePath), { recursive: true });
    writeFileSync(excludePath, `${cur}${cur.length > 0 && !cur.endsWith("\n") ? "\n" : ""}${entry}\n`, "utf8");
  } catch {
  }
}

export function computeLocalFileHash(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  try { return createHash("sha256").update(readFileSync(filePath)).digest("hex"); } catch { return null; }
}

function checkHash(filePath: string, expectHash?: string): boolean {
  if (expectHash === undefined) return true;
  const actual = computeLocalFileHash(filePath);
  return actual === null ? expectHash === "absent" : actual === expectHash;
}

function writeAtomicWithBackup(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  if (existsSync(filePath)) copyFileSync(filePath, `${filePath}.bak`);
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, content, "utf8");
  try { renameSync(tmp, filePath); } catch (err) { rmSync(tmp, { force: true }); throw err; }
}

function parseOverlayFile(filePath: string): { readonly ok: true; readonly data: Record<string, unknown> } | { readonly ok: false; readonly error: string } {
  if (!existsSync(filePath)) return { ok: true, data: {} };
  try {
    const parsed = parseYaml(readFileSync(filePath, "utf8"));
    if (parsed == null) return { ok: true, data: {} };
    return isObj(parsed) ? { ok: true, data: parsed } : { ok: false, error: `${filePath} 必须是 YAML 对象` };
  } catch (err) {
    return { ok: false, error: `${filePath}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function extractCandidates(raw: unknown): PolicyCandidateView[] | null {
  if (!Array.isArray(raw)) return null;
  return raw
    .filter((i): i is Record<string, unknown> => isObj(i) && typeof i["agent"] === "string" && typeof i["model"] === "string")
    .map((i) => ({ agent: String(i["agent"]), model: String(i["model"]), effort: typeof i["effort"] === "string" ? i["effort"] : "high", ...(i["enabled"] === false ? { enabled: false } : {}) }));
}

export function parsePolicyObjectCompat(
  raw: unknown,
  source: "repo" | "global" | "default",
  path: string,
  meta: { readonly layers?: { readonly global?: string | null; readonly repo?: string | null }; readonly fieldSources?: Readonly<Record<string, PolicyFieldSource>>; readonly hashes?: { readonly global: string | null; readonly repo: string | null } } = {},
): PolicySummaryView | null {
  if (!isObj(raw)) return null;
  const stripped = structuredClone(raw);
  delete stripped["cross_family"];
  if (isObj(stripped["roles"])) {
    for (const r of ["oracle", "reviewer"] as const) {
      if (Array.isArray(stripped["roles"][r])) stripped["roles"][r] = (stripped["roles"][r] as unknown[]).map((c) => (isObj(c) ? (({ enabled: _e, ...rest }) => rest)(c) : c));
    }
  }
  const checked = validateOwlGatePolicy(stripped);
  if (!checked.ok) return null;
  const base = policyObjectToSummaryView(checked.value as OwlGatePolicy, source, path);
  const rawCf = isObj(raw["cross_family"]) ? raw["cross_family"] : undefined;
  const reviewer = asFamily(rawCf?.["reviewer"]) ?? base.reviewerFamily;
  const oracle = asFamily(rawCf?.["oracle"]) ?? "prefer_cross";
  const rawRoles = isObj(raw["roles"]) ? raw["roles"] : undefined;
  return {
    ...base, reviewerFamily: reviewer, crossFamily: { reviewer, oracle },
    oracleCandidates: extractCandidates(rawRoles?.["oracle"]) ?? base.oracleCandidates,
    reviewerCandidates: extractCandidates(rawRoles?.["reviewer"]) ?? base.reviewerCandidates,
    ...(meta.layers ? { layers: meta.layers } : {}), ...(meta.fieldSources ? { fieldSources: meta.fieldSources } : {}), ...(meta.hashes ? { hashes: meta.hashes } : {}),
  };
}

export function mergeScopedPolicyOverlays(
  globalOverlay: Record<string, unknown>,
  repoOverlay: Record<string, unknown>,
  meta: { readonly globalPath: string; readonly repoPath: string | null; readonly globalExists: boolean; readonly repoExists: boolean; readonly hashes: { readonly global: string | null; readonly repo: string | null } },
): PolicySummaryView {
  const def = loadPolicy(join(tmpdir(), "owlgate-default-only-nonexistent"));
  const merged: Record<string, unknown> = def.ok
    ? (structuredClone(def.policy) as unknown as Record<string, unknown>)
    : { version: 1, enforce: true, review: { ...DEFAULT_REVIEW_CONFIG }, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] };
  const fieldSources: Record<string, PolicyFieldSource> = { enforce: "default", "cross_family.reviewer": "default", "cross_family.oracle": "default", "roles.reviewer": "default", "roles.oracle": "default", rules: "default" };
  for (const k of REVIEW_SCALARS) fieldSources[`review.${k}`] = "default";

  const applyLayer = (ov: Record<string, unknown>, src: "global" | "repo") => {
    if (typeof ov["enforce"] === "boolean") { merged["enforce"] = ov["enforce"]; fieldSources["enforce"] = src; }
    const review = isObj(merged["review"]) ? { ...merged["review"] } : {};
    if (isObj(ov["review"])) {
      for (const k of REVIEW_SCALARS) if (ov["review"][k] !== undefined) { review[k] = ov["review"][k]; fieldSources[`review.${k}`] = src; }
      if (asFamily(ov["review"]["reviewer_family"])) { review["reviewer_family"] = ov["review"]["reviewer_family"]; fieldSources["cross_family.reviewer"] = src; }
    }
    merged["review"] = review;
    const cf = isObj(merged["cross_family"]) ? { ...merged["cross_family"] } : { reviewer: asFamily(review["reviewer_family"]) ?? "prefer_cross", oracle: "prefer_cross" };
    if (isObj(ov["cross_family"])) {
      const revF = asFamily(ov["cross_family"]["reviewer"]);
      const oraF = asFamily(ov["cross_family"]["oracle"]);
      if (revF) { cf["reviewer"] = revF; review["reviewer_family"] = revF; fieldSources["cross_family.reviewer"] = src; }
      if (oraF) { cf["oracle"] = oraF; fieldSources["cross_family.oracle"] = src; }
    } else if (isObj(ov["review"])) {
      const legacyF = asFamily(ov["review"]["reviewer_family"]);
      if (legacyF) cf["reviewer"] = legacyF;
    }
    merged["cross_family"] = cf;
    const roles = isObj(merged["roles"]) ? { ...merged["roles"] } : {};
    if (isObj(ov["roles"])) {
      if (Array.isArray(ov["roles"]["reviewer"])) { roles["reviewer"] = ov["roles"]["reviewer"]; fieldSources["roles.reviewer"] = src; }
      if (Array.isArray(ov["roles"]["oracle"])) { roles["oracle"] = ov["roles"]["oracle"]; fieldSources["roles.oracle"] = src; }
    }
    merged["roles"] = roles;
    if (Array.isArray(ov["rules"])) { merged["rules"] = ov["rules"]; fieldSources["rules"] = src; }
  };

  if (meta.globalExists) applyLayer(globalOverlay, "global");
  if (meta.repoExists) applyLayer(repoOverlay, "repo");
  const source: "repo" | "global" | "default" = meta.repoExists ? "repo" : meta.globalExists ? "global" : "default";
  const path = meta.repoExists && meta.repoPath ? meta.repoPath : meta.globalExists ? meta.globalPath : (def.ok ? def.path : "policy/default.yaml");
  const layers = { global: meta.globalExists ? meta.globalPath : null, repo: meta.repoExists && meta.repoPath ? meta.repoPath : null };
  return parsePolicyObjectCompat(merged, source, path, { layers, fieldSources, hashes: meta.hashes }) ?? emptyPolicySummary("error", path, "合并策略配置失败");
}

export function loadLocalScopedPolicy(scope: PolicyScope, repoPath: string | null, opts: { readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform } = {}): PolicySummaryView {
  const globalPath = resolveLocalGlobalPolicyPath(opts.env, opts.platform);
  const globalExists = existsSync(globalPath);
  const gParsed = parseOverlayFile(globalPath);
  let resolvedRepo: string | null = null;
  if (scope === "repo" && repoPath) { try { resolvedRepo = resolveRepoRoot(repoPath); } catch { resolvedRepo = repoPath; } }
  const repoPolicyPath = resolvedRepo ? join(resolvedRepo, POLICY_REL_PATH) : null;
  const repoExists = Boolean(repoPolicyPath && existsSync(repoPolicyPath));
  const hashes = { global: computeLocalFileHash(globalPath), repo: repoPolicyPath ? computeLocalFileHash(repoPolicyPath) : null };
  if (!gParsed.ok) return { ...emptyPolicySummary("error", globalPath, gParsed.error), layers: { global: globalPath, repo: repoExists ? repoPolicyPath : null }, hashes };
  const rParsed = repoPolicyPath && repoExists ? parseOverlayFile(repoPolicyPath) : { ok: true as const, data: {} };
  if (!rParsed.ok) return { ...emptyPolicySummary("error", repoPolicyPath!, rParsed.error), layers: { global: globalExists ? globalPath : null, repo: repoPolicyPath }, hashes };
  return mergeScopedPolicyOverlays(gParsed.data, rParsed.data, { globalPath, repoPath: repoPolicyPath, globalExists, repoExists, hashes });
}

function mutateKey(obj: Record<string, unknown>, key: string, op: "get" | "del" | "set", val?: unknown): unknown {
  const [head, tail] = key.split(".");
  if (!head) return op === "del" ? false : undefined;
  if (!tail) {
    if (op === "get") return obj[head];
    if (op === "del") {
      if (!(head in obj)) return false;
      delete obj[head];
      return true;
    }
    obj[head] = val;
    return undefined;
  }
  if (op === "get") {
    if (key === "cross_family.reviewer") {
      if (isObj(obj["cross_family"]) && obj["cross_family"]["reviewer"] !== undefined) return obj["cross_family"]["reviewer"];
      if (isObj(obj["review"]) && obj["review"]["reviewer_family"] !== undefined) return obj["review"]["reviewer_family"];
      return undefined;
    }
    return isObj(obj[head]) ? obj[head][tail] : undefined;
  }
  if (op === "del") {
    let removed = false;
    if (isObj(obj[head]) && tail in obj[head]) { delete obj[head][tail]; removed = true; if (Object.keys(obj[head]).length === 0) delete obj[head]; }
    if (key === "cross_family.reviewer" && isObj(obj["review"]) && "reviewer_family" in obj["review"]) { delete obj["review"]["reviewer_family"]; removed = true; if (Object.keys(obj["review"]).length === 0) delete obj["review"]; }
    return removed;
  }
  const sub = isObj(obj[head]) ? { ...obj[head] } : {};
  sub[tail] = val;
  obj[head] = sub;
  return undefined;
}

const CONFLICT_ERR = { ok: false as const, conflict: true as const, error: "文件已被其他地方修改，已重新读取" };

type LocalMutationResult = { readonly ok: true; readonly path: string } | { readonly ok: false; readonly conflict?: boolean; readonly error: string };

function validateCandidateOverlays(
  globalOverlay: Record<string, unknown>,
  repoOverlay: Record<string, unknown>,
  meta: { readonly globalPath: string; readonly repoPath: string | null; readonly globalExists: boolean; readonly repoExists: boolean },
): string | null {
  const checked = mergeScopedPolicyOverlays(globalOverlay, repoOverlay, { ...meta, hashes: { global: null, repo: null } });
  if (checked.source === "error") return checked.error ?? "策略配置校验失败";
  if (checked.review && checked.review.max_rounds < checked.review.arbitrate_after) return "轮数上限不能小于自动仲裁轮数";
  return null;
}

function editLocalOverlay(
  opts: { readonly scope: PolicyScope; readonly repoRoot: string | null; readonly expectHash?: string; readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform; readonly skipIfMissing?: boolean },
  mutate: (next: Record<string, unknown>) => boolean,
): LocalMutationResult {
  try {
    const globalPath = resolveLocalGlobalPolicyPath(opts.env, opts.platform);
    const resolvedRepo = opts.scope === "repo" ? resolveRepoRoot(opts.repoRoot!) : null;
    const targetPath = opts.scope === "global" ? globalPath : join(resolvedRepo!, POLICY_REL_PATH);
    if (!checkHash(targetPath, opts.expectHash)) return CONFLICT_ERR;
    if (opts.skipIfMissing && !existsSync(targetPath)) return { ok: true, path: targetPath };
    const cur = parseOverlayFile(targetPath);
    if (!cur.ok) return { ok: false, error: cur.error };
    const next = structuredClone(cur.data);
    if (!mutate(next)) return { ok: true, path: targetPath };
    const otherParsed = opts.scope === "repo" ? parseOverlayFile(globalPath) : { ok: true as const, data: {} };
    if (!otherParsed.ok) return { ok: false, error: otherParsed.error };
    const invalid = validateCandidateOverlays(
      opts.scope === "global" ? next : otherParsed.data,
      opts.scope === "repo" ? next : {},
      { globalPath, repoPath: opts.scope === "repo" ? targetPath : null, globalExists: opts.scope === "global" || existsSync(globalPath), repoExists: opts.scope === "repo" },
    );
    if (invalid) return { ok: false, error: invalid };
    if (resolvedRepo) ensureGitExcludeBackup(resolvedRepo);
    writeAtomicWithBackup(targetPath, stringifyYaml(next));
    return { ok: true, path: targetPath };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function saveLocalScopedPolicyPatch(opts: { readonly scope: PolicyScope; readonly repoRoot: string | null; readonly patch: PolicySavePatch; readonly expectHash?: string; readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform }): LocalMutationResult {
  return editLocalOverlay(opts, (next) => {
    if (typeof opts.patch.enforce === "boolean") next["enforce"] = opts.patch.enforce;
    if (opts.patch.roles) {
      const roles = isObj(next["roles"]) ? { ...next["roles"] } : {};
      for (const r of ["oracle", "reviewer"] as const) {
        if (opts.patch.roles[r]) roles[r] = opts.patch.roles[r]!.map((c) => ({ agent: c.agent, model: c.model, ...(c.effort ? { effort: c.effort } : {}), ...(c.enabled === false ? { enabled: false } : {}) }));
      }
      next["roles"] = roles;
    }
    if (opts.patch.review) {
      const review = isObj(next["review"]) ? { ...next["review"] } : {};
      for (const [k, v] of Object.entries(opts.patch.review)) if (v !== undefined) review[k] = v;
      next["review"] = review;
    }
    if (opts.patch.cross_family) {
      const cf = isObj(next["cross_family"]) ? { ...next["cross_family"] } : {};
      if (opts.patch.cross_family.reviewer) cf["reviewer"] = opts.patch.cross_family.reviewer;
      if (opts.patch.cross_family.oracle) cf["oracle"] = opts.patch.cross_family.oracle;
      next["cross_family"] = cf;
      if (isObj(next["review"])) { delete next["review"]["reviewer_family"]; if (Object.keys(next["review"]).length === 0) delete next["review"]; }
    }
    if (next["version"] === undefined) next["version"] = 1;
    return true;
  });
}

export function unsetLocalPolicyKeys(opts: { readonly scope: PolicyScope; readonly repoRoot: string | null; readonly keys: readonly string[]; readonly expectHash?: string; readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform }): LocalMutationResult {
  return editLocalOverlay({ ...opts, skipIfMissing: true }, (next) => {
    let removed = false;
    for (const k of opts.keys) if (mutateKey(next, k, "del") === true) removed = true;
    return removed;
  });
}

export function promoteLocalPolicyKeys(opts: { readonly repoRoot: string; readonly keys: readonly string[]; readonly expectRepoHash?: string; readonly expectGlobalHash?: string; readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform }): { readonly ok: true; readonly globalPath: string; readonly repoPath: string } | { readonly ok: false; readonly conflict?: boolean; readonly error: string } {
  try {
    const resolvedRepo = resolveRepoRoot(opts.repoRoot);
    const repoPath = join(resolvedRepo, POLICY_REL_PATH);
    const globalPath = resolveLocalGlobalPolicyPath(opts.env, opts.platform);
    if (!checkHash(repoPath, opts.expectRepoHash) || !checkHash(globalPath, opts.expectGlobalHash)) return CONFLICT_ERR;
    const [rParsed, gParsed] = [parseOverlayFile(repoPath), parseOverlayFile(globalPath)];
    if (!rParsed.ok) return { ok: false, error: rParsed.error };
    if (!gParsed.ok) return { ok: false, error: gParsed.error };
    const nextRepo = structuredClone(rParsed.data);
    const nextGlobal = structuredClone(gParsed.data);
    let moved = 0;
    for (const k of opts.keys) {
      const val = mutateKey(nextRepo, k, "get");
      if (val !== undefined) { mutateKey(nextGlobal, k, "set", val); mutateKey(nextRepo, k, "del"); moved += 1; }
    }
    if (moved === 0) return { ok: false, error: "当前仓库未覆盖所选字段" };
    if (nextGlobal["version"] === undefined) nextGlobal["version"] = 1;
    const invalid = validateCandidateOverlays(nextGlobal, nextRepo, { globalPath, repoPath, globalExists: true, repoExists: true });
    if (invalid) return { ok: false, error: invalid };
    ensureGitExcludeBackup(resolvedRepo);
    writeAtomicWithBackup(globalPath, stringifyYaml(nextGlobal));
    writeAtomicWithBackup(repoPath, stringifyYaml(nextRepo));
    return { ok: true, globalPath, repoPath };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
