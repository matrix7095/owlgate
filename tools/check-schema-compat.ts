import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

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

export function diffSchemas(
  schemaName: string,
  prev: JsonObj,
  next: JsonObj,
  path = "#",
): SchemaBreakingChange[] {
  const issues: SchemaBreakingChange[] = [];

  if (prev["type"] !== undefined && !schemaTypesEqual(prev["type"], next["type"])) {
    issues.push({
      schema: schemaName,
      path,
      reason: `type changed from ${JSON.stringify(prev["type"])} to ${JSON.stringify(next["type"])}`,
    });
  }

  if (prev["const"] !== undefined && JSON.stringify(prev["const"]) !== JSON.stringify(next["const"])) {
    issues.push({
      schema: schemaName,
      path,
      reason: `const changed from ${JSON.stringify(prev["const"])} to ${JSON.stringify(next["const"])}`,
    });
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
  }

  if (prev["additionalProperties"] !== false && next["additionalProperties"] === false) {
    issues.push({
      schema: schemaName,
      path,
      reason: "additionalProperties tightened to false",
    });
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
  if (typeof prev["pattern"] === "string" && next["pattern"] !== prev["pattern"]) {
    issues.push({
      schema: schemaName,
      path,
      reason: `pattern changed from ${JSON.stringify(prev["pattern"])} to ${JSON.stringify(next["pattern"])}`,
    });
  }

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
        issues.push(...diffSchemas(schemaName, prevProp, nextProp, `${path}.properties.${propName}`));
      }
    }
  }

  if (isObj(prev["definitions"]) && isObj(next["definitions"])) {
    for (const [defName, prevDef] of Object.entries(prev["definitions"])) {
      const nextDef = next["definitions"][defName];
      if (!isObj(nextDef)) {
        issues.push({
          schema: schemaName,
          path: `${path}.definitions.${defName}`,
          reason: `definition "${defName}" deleted`,
        });
      } else if (isObj(prevDef)) {
        issues.push(...diffSchemas(schemaName, prevDef, nextDef, `${path}.definitions.${defName}`));
      }
    }
  }

  if (isObj(prev["items"]) && isObj(next["items"])) {
    issues.push(...diffSchemas(schemaName, prev["items"], next["items"], `${path}.items`));
  }

  return issues;
}

export function hasMajorChangeset(changesetDir: string): boolean {
  if (!existsSync(changesetDir)) return false;
  for (const file of readdirSync(changesetDir)) {
    if (!file.endsWith(".md") || file === "README.md") continue;
    const text = readFileSync(join(changesetDir, file), "utf8");
    if (/^["']?owlgate["']?\s*:\s*major\b/m.test(text)) {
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

function main(): void {
  const baseRef = findComparisonRef(ROOT);
  if (!baseRef) {
    console.log("OK: No prior release tag or base ref yet; schema compatibility baseline established.");
    return;
  }
  const prevSchemas = readGitSchemas(ROOT, baseRef);
  if (prevSchemas.size === 0) {
    console.log(`OK: No schemas present at ${baseRef}; skipping compat diff.`);
    return;
  }

  const schemasDir = join(ROOT, "contracts", "schemas");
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
    console.log(`OK: All schemas backward-compatible against ${baseRef}.`);
    return;
  }

  const currentVersion = readPackageVersion(ROOT);
  const baseVersion = resolveBaseVersion(ROOT, baseRef);
  const coverage = isBreakingSchemaChangeCovered({
    changesetDir: join(ROOT, ".changeset"),
    baseVersion,
    currentVersion,
  });

  if (coverage.covered) {
    if (coverage.reason === "major-changeset") {
      console.log(
        `OK: ${breaking.length} breaking schema change(s) detected against ${baseRef}, covered by major changeset.`,
      );
    } else {
      console.log(
        `OK: ${breaking.length} breaking schema change(s) detected against ${baseRef}, covered by consumed major version bump (${baseVersion} -> ${currentVersion}).`,
      );
    }
    return;
  }

  console.error(
    `ERROR: Breaking schema changes detected against ${baseRef} without a major changeset or major version bump:`,
  );
  for (const b of breaking) {
    console.error(`  - ${b.schema} (${b.path}): ${b.reason}`);
  }
  console.error('Run `pnpm run changeset` and mark "owlgate": major, plus attach an ADR.');
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
