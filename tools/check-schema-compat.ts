import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { parseChangesetFile } from "@changesets/parse";

const ROOT = resolve(import.meta.dirname, "..");

export interface SchemaBreakingChange {
  readonly schema: string;
  readonly path: string;
  readonly reason: string;
}

type JsonObj = Record<string, unknown>;

function isObj(v: unknown): v is JsonObj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function uniqueNumberBranch(node: JsonObj, branches: readonly unknown[]): JsonObj | null {
  if (Object.keys(node).length !== 1) return null;
  let numeric: JsonObj | null = null;
  for (const branch of branches) {
    // Draft-07 refs ignore sibling types, and an integer alternative can cover a lost value.
    if (!isObj(branch) || "$ref" in branch || typeof branch["type"] !== "string") return null;
    if (branch["type"] === "integer") return null;
    if (branch["type"] !== "number") continue;
    if (numeric || Object.keys(branch).some((k) => !["type", "minimum", "maximum"].includes(k))) {
      return null;
    }
    numeric = branch;
  }
  return numeric;
}

function isEmptyNumberInterval({ minimum, maximum }: JsonObj): boolean {
  return typeof minimum === "number" && typeof maximum === "number" && minimum > maximum;
}

function normalizeSchemaTypes(raw: unknown): readonly string[] | null {
  if (typeof raw === "string") return [raw];
  if (Array.isArray(raw) && raw.every((x) => typeof x === "string")) {
    return [...new Set(raw as string[])].sort();
  }
  return null;
}

function schemaTypesEqual(prevType: unknown, nextType: unknown): boolean {
  const prevNorm = normalizeSchemaTypes(prevType);
  const nextNorm = normalizeSchemaTypes(nextType);
  if (prevNorm && nextNorm) {
    return prevNorm.length === nextNorm.length && prevNorm.every((t, idx) => t === nextNorm[idx]);
  }
  return JSON.stringify(prevType) === JSON.stringify(nextType);
}

function resolveLocalRef(node: JsonObj, root: JsonObj): JsonObj | null {
  let cur: JsonObj = node;
  const defs = isObj(root["definitions"]) ? root["definitions"] : null, seenRefs = new Set<string>();
  while (typeof cur["$ref"] === "string") {
    const ref = cur["$ref"];
    if (!ref.startsWith("#/definitions/") || seenRefs.has(ref)) return null;
    seenRefs.add(ref);
    const target = defs?.[ref.slice("#/definitions/".length)];
    if (!isObj(target)) return null;
    cur = target;
  }
  return cur;
}

function matchJsonType(v: unknown, t: string): boolean {
  return (t === "null" && v === null) || (t === "boolean" && typeof v === "boolean") || (t === "string" && typeof v === "string") || (t === "number" && typeof v === "number" && Number.isFinite(v)) || (t === "integer" && typeof v === "number" && Number.isInteger(v)) || (t === "array" && Array.isArray(v)) || (t === "object" && isObj(v));
}

function schemaAcceptsValue(val: unknown, rawNode: JsonObj, root: JsonObj, seen: Set<JsonObj> = new Set()): boolean {
  const s = resolveLocalRef(rawNode, root);
  if (!s || seen.has(s)) return false;
  seen.add(s);
  const types = s["type"] === undefined ? null : normalizeSchemaTypes(s["type"]);
  if ((s["type"] !== undefined && (!types || !types.some((t) => matchJsonType(val, t)))) || (s["const"] !== undefined && !isDeepStrictEqual(s["const"], val)) || (Array.isArray(s["enum"]) && !s["enum"].some((x) => isDeepStrictEqual(x, val)))) return false;
  if (typeof val === "number" && ((typeof s["minimum"] === "number" && val < s["minimum"]) || (typeof s["maximum"] === "number" && val > s["maximum"]))) return false;
  if (typeof val === "string" && ((typeof s["minLength"] === "number" && [...val].length < s["minLength"]) || (typeof s["maxLength"] === "number" && [...val].length > s["maxLength"]) || (typeof s["pattern"] === "string" && !new RegExp(s["pattern"], "u").test(val)))) return false;
  if (Array.isArray(val) && ((typeof s["minItems"] === "number" && val.length < s["minItems"]) || (isObj(s["items"]) && !val.every((item) => schemaAcceptsValue(item, s["items"] as JsonObj, root))))) return false;
  if (isObj(val)) {
    const keys = Object.keys(val), props = isObj(s["properties"]) ? s["properties"] : {};
    if ((typeof s["minProperties"] === "number" && keys.length < s["minProperties"]) || (Array.isArray(s["required"]) && s["required"].some((k) => typeof k === "string" && !Object.hasOwn(val, k))) || (isObj(s["propertyNames"]) && !keys.every((k) => schemaAcceptsValue(k, s["propertyNames"] as JsonObj, root)))) return false;
    for (const k of keys) if (isObj(props[k]) ? !schemaAcceptsValue(val[k], props[k] as JsonObj, root) : s["additionalProperties"] === false || (isObj(s["additionalProperties"]) && !schemaAcceptsValue(val[k], s["additionalProperties"] as JsonObj, root))) return false;
  }
  return (!Array.isArray(s["anyOf"]) || s["anyOf"].some((b) => isObj(b) && schemaAcceptsValue(val, b, root, new Set(seen)))) && (!Array.isArray(s["oneOf"]) || s["oneOf"].filter((b) => isObj(b) && schemaAcceptsValue(val, b, root, new Set(seen))).length === 1);
}

export function diffSchemas(schemaName: string, rawPrev: JsonObj, rawNext: JsonObj, path = "#", rootPrev: JsonObj = rawPrev, rootNext: JsonObj = rawNext, seen: WeakMap<JsonObj, WeakSet<JsonObj>> = new WeakMap()): SchemaBreakingChange[] {
  const issues: SchemaBreakingChange[] = [];
  let defsChecked = false;
  const sub = (p: JsonObj, n: JsonObj, sp: string) => issues.push(...diffSchemas(schemaName, p, n, sp, rootPrev, rootNext, seen));
  const checkRootDefs = (): void => {
    if (defsChecked || path !== "#" || !isObj(rawPrev["definitions"])) return;
    defsChecked = true;
    const nextDefs = isObj(rawNext["definitions"]) ? rawNext["definitions"] : {};
    for (const [defName, prevDef] of Object.entries(rawPrev["definitions"])) {
      if (!isObj(nextDefs[defName])) issues.push({ schema: schemaName, path: `${path}.definitions.${defName}`, reason: `definition "${defName}" deleted` });
      else if (isObj(prevDef)) sub(prevDef, nextDefs[defName], `${path}.definitions.${defName}`);
    }
  };
  const prevRef = typeof rawPrev["$ref"] === "string" ? rawPrev["$ref"] : null, nextRef = typeof rawNext["$ref"] === "string" ? rawNext["$ref"] : null;
  const prev = resolveLocalRef(rawPrev, rootPrev), next = resolveLocalRef(rawNext, rootNext);
  if (!next || !prev) {
    if (prevRef !== nextRef) issues.push({ schema: schemaName, path, reason: `$ref changed from ${JSON.stringify(prevRef)} to ${JSON.stringify(nextRef)}` });
    checkRootDefs(); return issues;
  }
  if (seen.get(prev)?.has(next)) { checkRootDefs(); return issues; }
  if (!seen.get(prev)) seen.set(prev, new WeakSet());
  seen.get(prev)!.add(next);
  if (prev["const"] !== undefined) {
    if (next["const"] !== undefined && !isDeepStrictEqual(prev["const"], next["const"])) issues.push({ schema: schemaName, path, reason: `const changed from ${JSON.stringify(prev["const"])} to ${JSON.stringify(next["const"])}` });
    else if (next["const"] === undefined && !schemaAcceptsValue(prev["const"], next, rootNext)) issues.push({ schema: schemaName, path, reason: `const ${JSON.stringify(prev["const"])} excluded by replacement schema` });
    checkRootDefs(); return issues;
  }

  if (prev["type"] !== undefined && next["type"] !== undefined && !schemaTypesEqual(prev["type"], next["type"])) {
    const pN = normalizeSchemaTypes(prev["type"]), nN = normalizeSchemaTypes(next["type"]);
    if (!(pN && nN && pN.every((t) => nN.includes(t)))) {
      issues.push({
        schema: schemaName,
        path,
        reason: `type changed from ${JSON.stringify(prev["type"])} to ${JSON.stringify(next["type"])}`,
      });
    }
  } else if (prev["type"] === undefined && next["type"] !== undefined && prev["const"] === undefined && prev["enum"] === undefined && prev["oneOf"] === undefined && prev["anyOf"] === undefined) {
    issues.push({ schema: schemaName, path, reason: `type constraint ${JSON.stringify(next["type"])} added` });
  }

  if (prev["const"] === undefined && next["const"] !== undefined) {
    issues.push({ schema: schemaName, path, reason: `const constraint ${JSON.stringify(next["const"])} added` });
  }

  if (Array.isArray(prev["enum"])) {
    const nextEnum = Array.isArray(next["enum"]) ? new Set(next["enum"].map((x) => JSON.stringify(x))) : null;
    if (!nextEnum) {
      issues.push({ schema: schemaName, path, reason: "enum constraint removed or replaced incompatibly" });
    } else {
      for (const val of prev["enum"]) {
        if (!nextEnum.has(JSON.stringify(val))) {
          issues.push({
            schema: schemaName,
            path,
            reason: `enum value ${JSON.stringify(val)} removed (tightening enum)`,
          });
        }
      }
    }
  } else if (prev["const"] === undefined && Array.isArray(next["enum"])) {
    issues.push({ schema: schemaName, path, reason: "enum constraint added" });
  }

  if (prev["additionalProperties"] !== false && next["additionalProperties"] === false) {
    issues.push({
      schema: schemaName,
      path,
      reason: "additionalProperties tightened to false",
    });
  } else if ((prev["additionalProperties"] === undefined || prev["additionalProperties"] === true) && isObj(next["additionalProperties"])) {
    issues.push({ schema: schemaName, path, reason: "additionalProperties tightened to schema" });
  } else if (isObj(prev["additionalProperties"]) && isObj(next["additionalProperties"])) {
    sub(prev["additionalProperties"], next["additionalProperties"], `${path}.additionalProperties`);
  }

  if (typeof prev["minLength"] === "number" && typeof next["minLength"] === "number" && next["minLength"] > prev["minLength"]) {
    issues.push({ schema: schemaName, path, reason: `minLength increased (${prev["minLength"]} -> ${next["minLength"]})` });
  }
  if (typeof prev["maxLength"] === "number" && typeof next["maxLength"] === "number" && next["maxLength"] < prev["maxLength"]) {
    issues.push({ schema: schemaName, path, reason: `maxLength decreased (${prev["maxLength"]} -> ${next["maxLength"]})` });
  }
  if (typeof prev["minimum"] === "number" && typeof next["minimum"] === "number" && next["minimum"] > prev["minimum"]) {
    issues.push({ schema: schemaName, path, reason: `minimum increased (${prev["minimum"]} -> ${next["minimum"]})` });
  }
  if (typeof prev["maximum"] === "number" && typeof next["maximum"] === "number" && next["maximum"] < prev["maximum"]) {
    issues.push({ schema: schemaName, path, reason: `maximum decreased (${prev["maximum"]} -> ${next["maximum"]})` });
  }
  for (const kw of ["minItems", "minProperties"] as const) if (typeof prev[kw] === "number" && typeof next[kw] === "number" && next[kw] > prev[kw]) issues.push({ schema: schemaName, path, reason: `${kw} increased (${prev[kw]} -> ${next[kw]})` });
  for (const kw of ["minLength", "minimum", "minItems", "minProperties", "maxLength", "maximum"] as const) if (prev[kw] === undefined && typeof next[kw] === "number" && (kw === "minimum" || kw === "maxLength" || kw === "maximum" || next[kw] > 0)) issues.push({ schema: schemaName, path, reason: `${kw} constraint added (${next[kw]})` });
  if (typeof prev["pattern"] === "string" && typeof next["pattern"] === "string" && next["pattern"] !== prev["pattern"]) {
    issues.push({
      schema: schemaName,
      path,
      reason: `pattern changed from ${JSON.stringify(prev["pattern"])} to ${JSON.stringify(next["pattern"])}`,
    });
  } else if (prev["pattern"] === undefined && typeof next["pattern"] === "string") {
    issues.push({ schema: schemaName, path, reason: `pattern constraint ${JSON.stringify(next["pattern"])} added` });
  }
  if (prev["propertyNames"] === undefined && isObj(next["propertyNames"])) issues.push({ schema: schemaName, path, reason: "propertyNames constraint added" });
  else if (isObj(prev["propertyNames"]) && isObj(next["propertyNames"])) sub(prev["propertyNames"], next["propertyNames"], `${path}.propertyNames`);

  const prevReq = new Set(Array.isArray(prev["required"]) ? (prev["required"] as string[]) : []);
  const nextReq = Array.isArray(next["required"]) ? (next["required"] as string[]) : [];
  for (const field of nextReq) {
    if (!prevReq.has(field)) {
      issues.push({
        schema: schemaName,
        path,
        reason: `field "${field}" added to required`,
      });
    }
  }

  if (isObj(prev["properties"])) {
    const nextProps = isObj(next["properties"]) ? next["properties"] : {};
    for (const [propName, prevProp] of Object.entries(prev["properties"])) {
      const nextProp = nextProps[propName];
      if (!isObj(nextProp)) {
        issues.push({
          schema: schemaName,
          path: `${path}.properties.${propName}`,
          reason: `property "${propName}" deleted`,
        });
      } else if (isObj(prevProp)) {
        sub(prevProp, nextProp, `${path}.properties.${propName}`);
      }
    }
  }

  if (isObj(next["dependencies"])) {
    const prevDeps = isObj(prev["dependencies"]) ? prev["dependencies"] : {};
    for (const [depKey, nextDep] of Object.entries(next["dependencies"])) {
      const prevDep = prevDeps[depKey], depPath = `${path}.dependencies.${depKey}`;
      if (prevDep === undefined) issues.push({ schema: schemaName, path: depPath, reason: `dependency "${depKey}" added` });
      else if (Array.isArray(prevDep) && Array.isArray(nextDep)) {
        for (const rk of nextDep) if (typeof rk === "string" && !prevDep.includes(rk)) issues.push({ schema: schemaName, path: depPath, reason: `dependent required field "${rk}" added` });
      } else if (isObj(prevDep) && isObj(nextDep)) sub(prevDep, nextDep, depPath);
    }
  }

  checkRootDefs();

  if (isObj(prev["items"]) && isObj(next["items"])) {
    sub(prev["items"], next["items"], `${path}.items`);
  } else if (prev["items"] === undefined && isObj(next["items"])) {
    issues.push({ schema: schemaName, path: `${path}.items`, reason: "items schema constraint added" });
  }

  for (const kw of ["oneOf", "anyOf"] as const) {
    if (prev[kw] === undefined && Array.isArray(next[kw])) issues.push({ schema: schemaName, path: `${path}.${kw}`, reason: `${kw} constraint added` });
    else if (Array.isArray(prev[kw])) {
      const nb = next[kw];
      if (!Array.isArray(nb)) issues.push({ schema: schemaName, path: `${path}.${kw}`, reason: `${kw} constraint removed or replaced incompatibly` });
      else {
        if (nb.length < prev[kw].length) issues.push({ schema: schemaName, path: `${path}.${kw}`, reason: `${kw} branches reduced (${prev[kw].length} -> ${nb.length})` });
        if (kw === "anyOf" && nb.length === prev[kw].length) {
          const before = uniqueNumberBranch(prev, prev[kw]);
          const after = uniqueNumberBranch(next, nb);
          if (before && after && !isEmptyNumberInterval(before)) {
            sub(before, after, `${path}.anyOf[${nb.indexOf(after)}]`);
          }
        }
        const nextRefs = new Set(nb.map((b) => (isObj(b) && typeof b["$ref"] === "string" ? b["$ref"] : null)).filter(Boolean));
        for (const b of prev[kw]) if (isObj(b) && typeof b["$ref"] === "string" && !nextRefs.has(b["$ref"])) issues.push({ schema: schemaName, path: `${path}.${kw}`, reason: `branch $ref ${JSON.stringify(b["$ref"])} removed from ${kw}` });
      }
    }
  }

  return issues;
}

export function hasMajorChangeset(changesetDir: string): boolean {
  if (!existsSync(changesetDir)) return false;
  for (const file of readdirSync(changesetDir)) {
    if (!file.endsWith(".md") || file === "README.md") continue;
    const text = readFileSync(join(changesetDir, file), "utf8");
    let changeset;
    try {
      changeset = parseChangesetFile(text);
    } catch {
      continue;
    }
    if (changeset.releases.some(({ name, type }) => name === "owlgate" && type === "major")) {
      return true;
    }
  }
  return false;
}

const SEMVER_MAJOR_RE = /^v?(\d+)\.\d+\.\d+(?:[-+].*)?$/;

export function parseMajorVersion(versionOrTag: string): number | null {
  const match = SEMVER_MAJOR_RE.exec(versionOrTag.trim());
  if (!match?.[1]) return null;
  return Number.parseInt(match[1], 10);
}

export function hasConsumedMajorVersionBump(baseVersion: string | null, currentVersion: string | null): boolean {
  if (!baseVersion || !currentVersion) return false;
  const baseMajor = parseMajorVersion(baseVersion);
  const currentMajor = parseMajorVersion(currentVersion);
  if (baseMajor === null || currentMajor === null) return false;
  return currentMajor > baseMajor;
}

export function isBreakingSchemaChangeCovered(input: {
  readonly changesetDir: string;
  readonly baseVersion: string | null;
  readonly currentVersion: string | null;
}): { readonly covered: boolean; readonly reason: "major-changeset" | "major-version-bump" | "uncovered" } {
  if (hasMajorChangeset(input.changesetDir)) {
    return { covered: true, reason: "major-changeset" };
  }
  if (hasConsumedMajorVersionBump(input.baseVersion, input.currentVersion)) {
    return { covered: true, reason: "major-version-bump" };
  }
  return { covered: false, reason: "uncovered" };
}

function readPackageVersion(repoRoot: string): string | null {
  const pkgPath = join(repoRoot, "package.json");
  if (!existsSync(pkgPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version.trim() : null;
  } catch {
    return null;
  }
}

function readGitPackageVersion(repoRoot: string, ref: string): string | null {
  try {
    const raw = execFileSync("git", ["show", `${ref}:package.json`], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version.trim() : null;
  } catch {
    return null;
  }
}

function resolveBaseVersion(repoRoot: string, baseRef: string): string | null {
  if (parseMajorVersion(baseRef) !== null) return baseRef;
  return readGitPackageVersion(repoRoot, baseRef);
}

function findComparisonRef(repoRoot: string): string | null {
  const explicit = process.env["OWLGATE_SCHEMA_BASE_REF"];
  if (explicit) return explicit;
  try {
    const tag = execFileSync("git", ["describe", "--tags", "--abbrev=0"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (tag) return tag;
  } catch {
  }
  return null;
}

export function readGitSchemas(repoRoot: string, ref: string): Map<string, JsonObj> {
  const out = new Map<string, JsonObj>();
  let listRaw = "";
  try {
    listRaw = execFileSync("git", ["ls-tree", "-r", "--name-only", ref, "contracts/schemas"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return out;
  }
  for (const relPath of listRaw.split("\n").filter((f) => f.endsWith(".schema.json"))) {
    const file = relPath.split("/").pop()!;
    const raw = execFileSync("git", ["show", `${ref}:${relPath}`], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    out.set(file, JSON.parse(raw) as JsonObj);
  }
  return out;
}

export function runSchemaCompatCheck(repoRoot: string = ROOT): { readonly ok: boolean; readonly summary: string; readonly errors: readonly string[] } {
  const baseRef = findComparisonRef(repoRoot);
  if (!baseRef) {
    return { ok: true, summary: "OK: No prior release tag or base ref yet; schema compatibility baseline established.", errors: [] };
  }
  const prevSchemas = readGitSchemas(repoRoot, baseRef);
  if (prevSchemas.size === 0) {
    return { ok: true, summary: `OK: No schemas present at ${baseRef}; skipping compat diff.`, errors: [] };
  }

  const schemasDir = join(repoRoot, "contracts", "schemas");
  const breaking: SchemaBreakingChange[] = [];

  for (const [file, prev] of prevSchemas) {
    const curPath = join(schemasDir, file);
    if (!existsSync(curPath)) {
      breaking.push({ schema: file, path: "#", reason: "schema file deleted" });
      continue;
    }
    const next = JSON.parse(readFileSync(curPath, "utf8")) as JsonObj;
    breaking.push(...diffSchemas(file, prev, next));
  }

  if (breaking.length === 0) {
    return { ok: true, summary: `OK: All schemas backward-compatible against ${baseRef}.`, errors: [] };
  }

  const currentVersion = readPackageVersion(repoRoot);
  const baseVersion = resolveBaseVersion(repoRoot, baseRef);
  const coverage = isBreakingSchemaChangeCovered({
    changesetDir: join(repoRoot, ".changeset"),
    baseVersion,
    currentVersion,
  });

  if (coverage.covered) {
    const detail = coverage.reason === "major-changeset" ? "covered by major changeset" : `covered by consumed major version bump (${baseVersion} -> ${currentVersion})`;
    return { ok: true, summary: `OK: ${breaking.length} breaking schema change(s) detected against ${baseRef}, ${detail}.`, errors: [] };
  }

  return { ok: false, summary: `ERROR: Breaking schema changes detected against ${baseRef} without a major changeset or major version bump:`, errors: breaking.map((b) => `${b.schema} (${b.path}): ${b.reason}`) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const res = runSchemaCompatCheck(ROOT);
  if (!res.ok) {
    console.error(res.summary);
    for (const e of res.errors) console.error(`  - ${e}`);
    console.error('Run `pnpm run changeset` and mark "owlgate": major, plus attach an ADR.');
    process.exit(1);
  }
  console.log(res.summary);
}
