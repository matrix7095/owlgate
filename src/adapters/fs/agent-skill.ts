import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { AgentSkillState, AgentSkillStatus, GuidanceAgentId } from "../../kernel/guidance-types.js";
import { compareSemver, isPlainObject } from "../../kernel/utils.js";
import {
  discoverAntigravityHookPaths, discoverClaudeSettingsPaths, discoverCodexHookLocations,
  resolveHome, resolveOpenCodeGlobalConfigDir, resolvePiAgentDir, type ClientHooksOptions,
} from "./client-hooks.js";
import { getEmbeddedPackagedAssets, SKILL_ASSET_PREFIX } from "./package-asset.js";

const SKILL = "owlgate", MANIFEST = ".owlgate-managed.json";
export interface AgentSkillOptions extends ClientHooksOptions { readonly cliVersion?: string; }
export interface AgentSkillMutationResult { readonly updatedPaths: readonly string[]; readonly warnings: readonly string[]; }

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const bundledFiles = (): Record<string, string> => {
  const files = Object.fromEntries(Object.entries(getEmbeddedPackagedAssets())
    .filter(([rel]) => rel.startsWith(SKILL_ASSET_PREFIX))
    .map(([rel, text]) => [rel.slice(SKILL_ASSET_PREFIX.length), text]));
  if (files["SKILL.md"] === undefined) throw new Error("the bundled skill is missing from this build");
  return files;
};

/** Read from the shipped manual, never an installed or project-owned copy. */
export function reminderRule(name: "plan" | "confirm" | "review" | "delegation"): string {
  const topic = name === "confirm" ? "plan" : name;
  const text = getEmbeddedPackagedAssets()[`${SKILL_ASSET_PREFIX}references/${topic}.md`];
  const line = text?.split(`<!-- owlgate:${name} -->`)[1]?.trim().split(/\r?\n\r?\n/)[0];
  if (!line) throw new Error(`Missing bundled reminder: ${name}`);
  return line;
}

const entryExists = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => !e.isDirectory())
    .map((e) => relative(dir, join(e.parentPath, e.name)).replaceAll("\\", "/"));
}

function readManagedVersion(dir: string): string | null {
  if (!lstatSync(dir).isDirectory()) return null;
  const manifestPath = join(dir, MANIFEST);
  if (!existsSync(manifestPath)) return null;
  const raw: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!isPlainObject(raw) || typeof raw["version"] !== "string" || !isPlainObject(raw["files"])) return null;
  const expected = raw["files"], actual = listFiles(dir).filter((rel) => rel !== MANIFEST);
  if (actual.length !== Object.keys(expected).length) return null;
  return actual.every((rel) => expected[rel] === sha256(readFileSync(join(dir, rel), "utf8"))) ? raw["version"] : null;
}

function inspectSkillDir(dir: string, cliVersion = "0.0.0"): AgentSkillState {
  try {
    if (!entryExists(dir)) return "missing";
    const version = readManagedVersion(dir);
    if (version === null) return "external";
    const bundled = bundledFiles(), names = Object.keys(bundled);
    const current = listFiles(dir).length === names.length + 1
      && names.every((rel) => existsSync(join(dir, rel)) && readFileSync(join(dir, rel), "utf8") === bundled[rel]);
    return current || compareSemver(cliVersion, version) < 0 ? "ready" : "outdated";
  } catch { return "external"; }
}

const sharedSkillDir = (opts?: AgentSkillOptions): string => join(resolveHome(opts), ".agents", "skills", SKILL);

function skillTargets(agent: GuidanceAgentId, opts?: AgentSkillOptions): string[] {
  const at = (...parts: string[]) => join(...parts, "skills", SKILL), withAgent = { ...opts, agentInstalled: true };
  if (agent === "claude") return discoverClaudeSettingsPaths(withAgent).map((p) => at(dirname(p)));
  if (agent === "antigravity") return discoverAntigravityHookPaths(withAgent).map((p) => at(dirname(p)));
  const own = agent === "codex" ? at(dirname(discoverCodexHookLocations(opts).hooksJsonPath))
    : agent === "opencode" ? at(resolveOpenCodeGlobalConfigDir(opts)) : at(resolvePiAgentDir(opts));
  return [existsSync(join(own, "SKILL.md")) ? own : sharedSkillDir(opts)];
}

const STATE_PRIORITY: readonly AgentSkillState[] = ["missing", "outdated", "external", "ready"];

export function inspectAgentSkill(agent: GuidanceAgentId, opts?: AgentSkillOptions): AgentSkillStatus {
  const found = skillTargets(agent, opts).map((path) => {
    const state = inspectSkillDir(path, opts?.cliVersion);
    return { path, state: state === "external" && !existsSync(join(path, "SKILL.md")) ? "missing" as const : state };
  });
  return found.sort((a, b) => STATE_PRIORITY.indexOf(a.state) - STATE_PRIORITY.indexOf(b.state))[0]!;
}

function writeSkillDir(dir: string, version: string): void {
  const files = bundledFiles(), id = `${process.pid}-${randomBytes(4).toString("hex")}`, parent = dirname(dir);
  mkdirSync(parent, { recursive: true });
  const staging = join(parent, `.owlgate-skill-${id}`), backup = join(parent, `.owlgate-skill-old-${id}`);
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(staging, rel)), { recursive: true });
      writeFileSync(join(staging, rel), text, "utf8");
    }
    const hashes = Object.fromEntries(Object.entries(files).map(([rel, text]) => [rel, sha256(text)]));
    writeFileSync(join(staging, MANIFEST), `${JSON.stringify({ version, files: hashes }, null, 2)}\n`, "utf8");
    const hadPrevious = entryExists(dir);
    if (hadPrevious) renameSync(dir, backup);
    try { renameSync(staging, dir); } catch (err) {
      if (hadPrevious) { if (entryExists(dir)) rmSync(backup, { recursive: true, force: true }); else renameSync(backup, dir); }
      throw err;
    }
  } catch (err) { rmSync(staging, { recursive: true, force: true }); throw err; }
  rmSync(backup, { recursive: true, force: true });
}

const realDir = (path: string): string => { try { return realpathSync(path); } catch { return path; } };
const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function installAgentSkill(agent: GuidanceAgentId, opts?: AgentSkillOptions, only?: "outdated"): AgentSkillMutationResult {
  const updatedPaths: string[] = [], warnings: string[] = [];
  for (const dir of skillTargets(agent, opts)) {
    try {
      const exists = entryExists(dir), state = inspectSkillDir(dir, opts?.cliVersion);
      if (exists && state === "external" && !existsSync(join(dir, "SKILL.md"))) warnings.push(`Skill path exists but is not managed by OwlGate; left unchanged: ${dir}`);
      if (state !== "outdated" && (state !== "missing" || only)) continue;
      writeSkillDir(dir, opts?.cliVersion ?? "0.0.0");
      updatedPaths.push(dir);
    } catch (err) { warnings.push(`Could not install the OwlGate skill: ${dir} (${errMsg(err)})`); }
  }
  return { updatedPaths, warnings };
}

export function uninstallAgentSkill(agent: GuidanceAgentId, stillUsedBy: readonly GuidanceAgentId[], opts?: AgentSkillOptions): AgentSkillMutationResult {
  const updatedPaths: string[] = [], warnings: string[] = [];
  const kept = new Set(stillUsedBy.flatMap((id) => skillTargets(id, opts)).map(realDir));
  const shared = agent === "claude" || agent === "antigravity" ? [] : [sharedSkillDir(opts)];
  for (const dir of new Set([...skillTargets(agent, opts), ...shared])) {
    const state = inspectSkillDir(dir, opts?.cliVersion);
    if (state === "missing" || state === "external" || kept.has(realDir(dir))) continue;
    try { rmSync(dir, { recursive: true }); updatedPaths.push(dir); }
    catch (err) { warnings.push(`Could not remove the OwlGate skill: ${dir} (${errMsg(err)})`); }
  }
  return { updatedPaths, warnings };
}
