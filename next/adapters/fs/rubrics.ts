import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, sep, win32 } from "node:path";
import { parse as parseYaml } from "yaml";
import { validateRubricDocument, type RubricDocument, type RubricNamespace } from "../../kernel/rubrics.js";
import { parseTreeZ } from "../../kernel/git-output.js";
import { resolvePrimaryRepoRoot, runGitRaw } from "../git/index.js";
import { readBlobs } from "../git/objects.js";
import { BUILTIN_RUBRIC_ASSET_REL_PATHS, getEmbeddedPackagedAssets, resolvePackagedAsset } from "./package-asset.js";
import { resolveGlobalPolicyPath } from "./policy-paths.js";

export const REPO_RUBRICS_REL_DIR = ".owlgate/rubrics";
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n([\s\S]*))?$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

export interface RubricCatalogLoadResult {
  readonly docs: readonly RubricDocument[];
  readonly warnings: readonly string[];
}

export interface LoadRubricCatalogOptions {
  readonly repoRoot?: string | null;
  readonly repoMode: "worktree" | "git_ref" | "none";
  readonly gitRef?: string | null;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly ignoreGlobal?: boolean;
  readonly globalRubricsDirOverride?: string | null;
}

export function resolveGlobalRubricsDir(env?: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string | null {
  const policyPath = resolveGlobalPolicyPath(env, platform);
  if (!policyPath) return null;
  const pathMod = platform === "win32" ? win32 : posix;
  return pathMod.join(pathMod.dirname(policyPath), "rubrics");
}

export function parseRubricMarkdown(
  raw: string,
  expectedNamespace: RubricNamespace,
  sourcePath: string,
): { readonly ok: true; readonly doc: RubricDocument } | { readonly ok: false; readonly error: string } {
  const match = FRONTMATTER_RE.exec(raw.replace(/^\uFEFF/, ""));
  if (!match) {
    return { ok: false, error: `${sourcePath}: missing YAML frontmatter delimited by ---.` };
  }
  let frontmatter: unknown;
  try {
    frontmatter = parseYaml(match[1] ?? "");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `${sourcePath}: invalid YAML frontmatter: ${msg}` };
  }
  return validateRubricDocument(frontmatter, match[2] ?? "", expectedNamespace, sourcePath);
}

let cachedBuiltinRubrics: RubricCatalogLoadResult | null = null;

export function loadBuiltinRubrics(): RubricCatalogLoadResult {
  if (cachedBuiltinRubrics) return { docs: [...cachedBuiltinRubrics.docs], warnings: [...cachedBuiltinRubrics.warnings] };
  const docs: RubricDocument[] = [];
  const warnings: string[] = [];
  const embedded = getEmbeddedPackagedAssets();
  for (const rel of BUILTIN_RUBRIC_ASSET_REL_PATHS) {
    let raw: string | null = null;
    const packaged = resolvePackagedAsset(...rel.split("/"));
    if (packaged && existsSync(packaged)) {
      try { raw = readFileSync(packaged, "utf8"); } catch {}
    }
    if (raw === null && typeof embedded[rel] === "string") raw = embedded[rel]!;
    if (raw === null) {
      warnings.push(`Built-in rubric asset missing: ${rel}`);
      continue;
    }
    const parsed = parseRubricMarkdown(raw, "owlgate", rel);
    if (parsed.ok) docs.push(Object.freeze(parsed.doc));
    else warnings.push(parsed.error);
  }
  cachedBuiltinRubrics = { docs, warnings };
  return { docs: [...docs], warnings: [...warnings] };
}

function isRealPathInsideRoot(rootReal: string, fileReal: string): boolean {
  const normRoot = process.platform === "win32" ? rootReal.toLowerCase() : rootReal;
  const normFile = process.platform === "win32" ? fileReal.toLowerCase() : fileReal;
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`;
  return normFile.startsWith(prefix);
}

export function loadDirectoryRubrics(dirPath: string, expectedNamespace: "user" | "repo"): RubricCatalogLoadResult {
  const docs: RubricDocument[] = [];
  const warnings: string[] = [];
  if (!existsSync(dirPath)) return { docs, warnings };
  let dirReal: string;
  try {
    if (!statSync(dirPath).isDirectory()) return { docs, warnings: [`Rubrics path is not a directory: ${dirPath}`] };
    dirReal = realpathSync.native(dirPath);
  } catch (err) {
    return { docs, warnings: [`Failed to inspect rubrics directory ${dirPath}: ${err instanceof Error ? err.message : String(err)}`] };
  }

  let entries: string[];
  try {
    entries = readdirSync(dirPath).filter((name) => name.toLowerCase().endsWith(".md")).sort();
  } catch (err) {
    return { docs, warnings: [`Failed to list rubrics directory ${dirPath}: ${err instanceof Error ? err.message : String(err)}`] };
  }

  const seenIds = new Set<string>();
  for (const name of entries) {
    const abs = join(dirPath, name);
    let fileReal: string;
    try {
      fileReal = realpathSync.native(abs);
      if (!isRealPathInsideRoot(dirReal, fileReal)) {
        warnings.push(`Rejected rubric outside allowed directory (symlink escape): ${abs}`);
        continue;
      }
      if (!statSync(fileReal).isFile()) continue;
    } catch (err) {
      warnings.push(`Failed to resolve rubric ${abs}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    try {
      const raw = readFileSync(fileReal, "utf8");
      const parsed = parseRubricMarkdown(raw, expectedNamespace, abs);
      if (!parsed.ok) { warnings.push(parsed.error); continue; }
      if (seenIds.has(parsed.doc.id)) { warnings.push(`Duplicate rubric id "${parsed.doc.id}" in ${abs}; ignored.`); continue; }
      seenIds.add(parsed.doc.id);
      docs.push(parsed.doc);
    } catch (err) {
      warnings.push(`Failed to read rubric ${abs}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { docs, warnings };
}

/** Why an entry of the rubrics folder is not read, or null. */
function refuseEntry(mode: string, path: string, where: string): string | null {
  if (mode !== "100644" && mode !== "100755") return `Rejected non-regular rubric entry (${mode}) at ${where}`;
  return path.includes("..") || !path.startsWith(`${REPO_RUBRICS_REL_DIR}/`) ? `Rejected unsafe rubric path at ${where}` : null;
}

export function loadRepoRubricsAtRef(repoRoot: string, gitRef: string): RubricCatalogLoadResult {
  const docs: RubricDocument[] = [], warnings: string[] = [], seenIds = new Set<string>();
  let tree = "";
  try { tree = runGitRaw(repoRoot, ["ls-tree", "-r", "-z", gitRef, "--", REPO_RUBRICS_REL_DIR]); } catch { return { docs, warnings }; }
  const entries = parseTreeZ(tree).filter((e) => e.path.trim().toLowerCase().endsWith(".md")).map(({ mode, sha, path }) => {
    const relPath = path.trim(), where = `${gitRef}:${relPath}`;
    return { sha, where, refused: refuseEntry(mode, relPath, where) };
  });
  const blobs = readBlobs(repoRoot, [...new Set(entries.filter((e) => !e.refused).map((e) => e.sha))]);
  for (const { sha, where, refused } of entries) {
    const blob = blobs.get(sha), parsed = !refused && blob?.ok ? parseRubricMarkdown(blob.raw, "repo", where) : null;
    if (refused) warnings.push(refused);
    else if (!blob?.ok) warnings.push(`Failed to read ${where}: ${blob?.err ?? "unknown error"}`);
    else if (!parsed?.ok) warnings.push(parsed!.error);
    else if (seenIds.has(parsed.doc.id)) warnings.push(`Duplicate rubric id "${parsed.doc.id}" at ${where}; ignored.`);
    else {
      seenIds.add(parsed.doc.id);
      docs.push(parsed.doc);
    }
  }
  return { docs, warnings };
}

export function loadRubricCatalog(options: LoadRubricCatalogOptions): RubricCatalogLoadResult {
  const docs: RubricDocument[] = [];
  const warnings: string[] = [];
  const seenIds = new Set<string>();
  const append = (res: RubricCatalogLoadResult) => {
    warnings.push(...res.warnings);
    for (const doc of res.docs) {
      if (seenIds.has(doc.id)) { warnings.push(`Duplicate rubric id "${doc.id}" from ${doc.sourcePath}; ignored.`); continue; }
      seenIds.add(doc.id);
      docs.push(doc);
    }
  };

  append(loadBuiltinRubrics());
  if (!options.ignoreGlobal) {
    const globalDir = options.globalRubricsDirOverride !== undefined
      ? options.globalRubricsDirOverride
      : resolveGlobalRubricsDir(options.env, options.platform);
    if (globalDir) append(loadDirectoryRubrics(globalDir, "user"));
  }
  if (options.repoRoot && options.repoMode !== "none") {
    if (options.repoMode === "git_ref") {
      if (options.gitRef?.trim()) append(loadRepoRubricsAtRef(options.repoRoot, options.gitRef.trim()));
    } else {
      const localDir = join(options.repoRoot, REPO_RUBRICS_REL_DIR);
      const effRoot = existsSync(localDir) ? options.repoRoot : (resolvePrimaryRepoRoot(options.repoRoot) ?? options.repoRoot);
      append(loadDirectoryRubrics(join(effRoot, REPO_RUBRICS_REL_DIR), "repo"));
    }
  }
  return { docs, warnings };
}

export function createStarterRubricFile(
  repoRoot: string,
  rawSlug: string,
): { readonly ok: true; readonly id: string; readonly path: string } | { readonly ok: false; readonly error: string } {
  const slug = rawSlug.trim().toLowerCase();
  if (!SLUG_RE.test(slug)) {
    return { ok: false, error: `Invalid rubric name "${rawSlug}" (expected lowercase letters, digits, and hyphens).` };
  }
  const dir = join(repoRoot, REPO_RUBRICS_REL_DIR);
  const filePath = join(dir, `${slug}.md`);
  if (existsSync(filePath)) {
    return { ok: false, error: `Rubric file already exists: ${filePath}` };
  }
  const id = `repo/${slug}`;
  const template = [
    "---",
    `id: ${id}`,
    "version: 1",
    `description: Custom repository rubric (${slug}).`,
    "roles: [reviewer]",
    "stages: [review]",
    'paths: ["**/*"]',
    "default_enforcement: advisory",
    "---",
    "",
    `### ${slug} Rubric`,
    "1. Describe one concrete, verifiable condition to check in changed code.",
    "2. Require concrete file, line, and trigger evidence for every finding.",
    `3. Tag findings raised strictly by this rubric with \`rubric_id: "${id}"\`.`,
    "",
  ].join("\n");
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, template, { encoding: "utf8", flag: "wx" });
    return { ok: true, id, path: filePath };
  } catch (err) {
    return { ok: false, error: `Failed to create rubric template ${filePath}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export function formatRubricCatalogViews(docs: readonly RubricDocument[]) {
  return docs.map((d) => ({
    id: d.id, namespace: d.namespace, version: d.version, description: d.description,
    roles: d.roles, stages: d.stages, paths: d.paths, defaultEnforcement: d.defaultEnforcement,
    estimatedTokens: d.estimatedTokens, sourcePath: d.sourcePath, hasPrecheck: Boolean(d.precheck),
    preview: d.body.split(/\r?\n/).filter((l) => l.trim()).slice(0, 4).join("\n"),
  }));
}
