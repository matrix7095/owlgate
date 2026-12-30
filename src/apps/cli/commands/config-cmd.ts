import { existsSync } from "node:fs";
import { stringify as stringifyYaml } from "yaml";
import { applyPolicyPatch, promotePolicyKeys, setPolicyKey, unsetPolicyKeys, type PolicyWriteResult } from "../../../adapters/fs/policy-writer.js";
import { createStarterRubricFile } from "../../../adapters/fs/rubrics.js";
import { isSameFsPath, resolveRepoRoot } from "../../../adapters/git/index.js";
import { readEffectivePolicy, readPolicyLayer, resolvePolicyPath } from "../../../usecases/config.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { checkGateInitiationWithDb } from "../../../usecases/start-guard.js";
import { stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { errorOutput, okOutput, type CommandResult } from "../output.js";

/** `owlgate config`: shows and edits the policy layers. */

/** The layer that a command is about. The owner's own layer has no repository. */
interface Target { readonly scope: "global" | "repo"; readonly repoRoot: string | null }

const HELP = "owlgate config --help", SHOW = "owlgate config show";
const NO_GLOBAL_PATH = "Unable to resolve global policy path (no HOME, XDG_CONFIG_HOME, APPDATA, or OWLGATE_GLOBAL_POLICY_PATH set).";
const refuse = (code: string, message: string, next?: string): CommandResult => errorOutput("config", code, message, 2, next);
const isResult = (v: unknown): v is CommandResult => typeof v === "object" && v !== null && "output" in v;
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const warningLines = (warnings: readonly string[], prefix = "Warning"): string => warnings.map((w) => `${prefix}: ${w}\n`).join("");
const envOf = ({ env }: CliRuntimeContext): { readonly env?: NodeJS.ProcessEnv } => (env ? { env } : {});
const keysOf = ({ positionals }: ParsedArgs): readonly string[] => positionals.slice(2).map((k) => k.trim()).filter(Boolean);

type Handler = (args: ParsedArgs, ctx: CliRuntimeContext) => CommandResult;
const READERS: Readonly<Record<string, Handler>> = { show, path: showPath }, WRITERS: Readonly<Record<string, Handler>> = { "rubric-init": initRubric, set, unset, promote };

export async function handleConfig(args: ParsedArgs, ctx: CliRuntimeContext): Promise<CommandResult> {
  const sub = args.positionals[1] ?? "show";
  if (Object.hasOwn(READERS, sub)) return READERS[sub]!(args, ctx);
  if (!Object.hasOwn(WRITERS, sub)) return refuse("INVALID_SUBCOMMAND", `Unknown config subcommand "${sub}". Use: owlgate config show | set | unset | promote | path | rubric-init`, SHOW);
  const gate = checkGateInitiationWithDb(ctx);
  return gate.allowed ? WRITERS[sub]!(args, ctx) : refuse("RECURSIVE_GATE_BLOCKED", gate.reason);
}

function findRoot({ flags }: ParsedArgs, ctx: CliRuntimeContext): string | CommandResult {
  const named = stringFlag(flags, "repo-root");
  try {
    const root = resolveRepoRoot(named ?? ctx.cwd);
    return named && !isSameFsPath(named, root) ? refuse("NOT_A_GIT_ROOT", `Path "${named}" is inside Git repository "${root}", not a repository root.`, SHOW) : root;
  } catch (err) { return refuse("NOT_A_GIT_REPO", messageOf(err), "owlgate config show --scope global"); }
}
const tryFindRoot = (args: ParsedArgs, ctx: CliRuntimeContext): string | null => { try { return resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd); } catch { return null; } };

/** The named flags that were given. An empty one is a mistake, so that no script writes with an empty hash. */
function readOptions<const K extends string>({ flags }: ParsedArgs, names: readonly K[], code = "INVALID_USAGE", next = HELP): Partial<Record<K, string>> | CommandResult {
  const values: Partial<Record<K, string>> = {};
  for (const name of names) {
    if (!flags.has(name)) continue;
    const value = stringFlag(flags, name)?.trim();
    if (!value) return refuse(code, `Flag --${name} requires a non-empty value.`, next);
    values[name] = value;
  }
  return values;
}

function findTarget(args: ParsedArgs, ctx: CliRuntimeContext, fallback: "repo" | null, message: string): Target | CommandResult {
  const options = readOptions(args, ["scope"], "INVALID_SCOPE", SHOW);
  if (isResult(options)) return options;
  const scope = options.scope ?? fallback;
  if (scope === "global") return { scope, repoRoot: null };
  if (scope !== "repo") return refuse("INVALID_SCOPE", message, SHOW);
  const repoRoot = findRoot(args, ctx);
  return isResult(repoRoot) ? repoRoot : { scope, repoRoot };
}

function showPath(args: ParsedArgs, ctx: CliRuntimeContext): CommandResult {
  const target = findTarget(args, ctx, "repo", 'Invalid --scope. Expected "repo" or "global".');
  if (isResult(target)) return target;
  const { scope, repoRoot } = target, path = resolvePolicyPath(repoRoot, ctx.env);
  return path ? { ...okOutput("config", { scope, path, exists: existsSync(path), ...(repoRoot ? { repoRoot } : {}) }), plainText: `${path}\n` } : refuse("POLICY_CONFIG_ERROR", NO_GLOBAL_PATH);
}

function show(args: ParsedArgs, ctx: CliRuntimeContext): CommandResult {
  const options = readOptions(args, ["scope"], "INVALID_SCOPE", SHOW);
  if (isResult(options)) return options;
  const { scope = "effective" } = options;
  if (scope === "global" || scope === "repo") return showLayer(scope, scope === "repo" ? findRoot(args, ctx) : tryFindRoot(args, ctx), ctx);
  return scope === "effective" ? showEffective(tryFindRoot(args, ctx), ctx) : refuse("INVALID_SCOPE", `Invalid --scope "${scope}". Expected: effective | global | repo.`, SHOW);
}

function showLayer(scope: "global" | "repo", repoRoot: string | null | CommandResult, { env }: CliRuntimeContext): CommandResult {
  if (isResult(repoRoot)) return repoRoot;
  const path = resolvePolicyPath(scope === "global" ? null : repoRoot, env);
  if (!path) return refuse("POLICY_CONFIG_ERROR", NO_GLOBAL_PATH);
  const read = readPolicyLayer(path, scope, repoRoot, env);
  if (!("layer" in read)) return errorOutput("config", "POLICY_CONFIG_ERROR", read.error, 2, `Check ${read.path}`, scope === "global" ? read : undefined);
  return { ...okOutput("config", read), plainText: `# scope: ${scope} (${path}${read.exists ? "" : ", absent"})\n${stringifyYaml(read.layer)}` };
}

function showEffective(repoRoot: string | null, { cwd, env }: CliRuntimeContext): CommandResult {
  const read = readEffectivePolicy(cwd, repoRoot, env);
  if ("error" in read) return refuse("POLICY_CONFIG_ERROR", read.error, `Check ${read.path}`);
  const { loaded: { source, path, layers, fieldSources, rubricFieldSources, hashes, policy }, redundantRepoKeys, rubricsCatalog, warnings } = read;
  return {
    ...okOutput("config", { scope: "effective", source, path, layers, fieldSources, rubricFieldSources, hashes, redundantRepoKeys, policy, rubricsCatalog }, warnings),
    plainText: `# source: ${source} (${path})\n${warningLines(warnings, "# warning")}${stringifyYaml(policy)}`,
  };
}

function initRubric(args: ParsedArgs, ctx: CliRuntimeContext): CommandResult {
  const slug = args.positionals[2]?.trim();
  if (!slug) return refuse("INVALID_USAGE", "Usage: owlgate config rubric-init <slug> [--repo-root <p>]", HELP);
  const root = findRoot(args, ctx);
  if (isResult(root)) return root;
  const created = createStarterRubricFile(root, slug);
  if (!created.ok) return refuse("RUBRIC_INIT_FAILED", created.error, SHOW);
  const { id, path } = created;
  return { ...okOutput("config", { created: true, id, path }), plainText: `Created rubric template ${id} at ${path}\n` };
}

/** Where to write, and what the caller expects to find there. */
function readWrite(args: ParsedArgs, ctx: CliRuntimeContext, target: Target | CommandResult) {
  if (isResult(target)) return target;
  const options = readOptions(args, ["expect-hash", "expect-path"]);
  if (isResult(options)) return options;
  const { "expect-hash": expectHash, "expect-path": expectPath } = options;
  return { ...target, ...envOf(ctx), ...(expectHash !== undefined ? { expectHash } : {}), ...(expectPath !== undefined ? { expectPath } : {}) };
}

function showWrite(written: PolicyWriteResult, { scope }: Target, what: string, data: Record<string, unknown> = {}): CommandResult {
  if (!written.ok) return refuse(written.code, written.error, SHOW);
  const { path, hash, policy, warnings } = written;
  return { ...okOutput("config", { updated: true, scope, path, hash, ...data, policy }, warnings), plainText: `${what} ${path}\n${warningLines(warnings)}` };
}

function unset(args: ParsedArgs, ctx: CliRuntimeContext): CommandResult {
  const write = readWrite(args, ctx, findTarget(args, ctx, null, "Missing or invalid --scope for `config unset`. Expected: --scope repo | --scope global.")), keys = keysOf(args);
  if (isResult(write)) return write;
  if (keys.length === 0) return refuse("INVALID_USAGE", "Usage: owlgate config unset --scope repo|global [--expect-hash <sha256|absent>] <key...>", HELP);
  return showWrite(unsetPolicyKeys({ ...write, keys }), write, `Unset ${keys.join(", ")} in`, { unsetKeys: keys });
}

function set(args: ParsedArgs, ctx: CliRuntimeContext): CommandResult {
  const write = readWrite(args, ctx, findTarget(args, ctx, "repo", 'Invalid --scope. Expected "global" or "repo".')), rawPatch = stringFlag(args.flags, "patch");
  if (isResult(write)) return write;
  if (rawPatch !== undefined) {
    let patch: unknown;
    try { patch = JSON.parse(rawPatch); } catch (err) { return refuse("INVALID_PATCH_JSON", `Invalid --patch JSON: ${messageOf(err)}`, SHOW); }
    return isPlainObject(patch) ? showWrite(applyPolicyPatch({ ...write, patch }), write, "Updated") : refuse("INVALID_PATCH_JSON", "--patch must be a JSON object.", SHOW);
  }
  const key = args.positionals[2]?.trim(), raw = args.positionals[3];
  if (!key || raw === undefined) return refuse("INVALID_USAGE", "Usage: owlgate config set [--scope global|repo] [--expect-hash <sha256|absent>] (<key> <value> | --patch '<json>')", HELP);
  const value = parseValue(raw);
  return showWrite(setPolicyKey({ ...write, key, value }), write, `Updated ${key} in`, { key, value });
}

/** `true`, numbers and JSON lists or objects have their own type. Everything else is text. */
function parseValue(raw: string): unknown {
  const text = raw.trim();
  if (text === "true" || text === "false") return text === "true";
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  if (!/^\[[^]*\]$|^\{[^]*\}$/.test(text)) return raw;
  try { return JSON.parse(text); } catch { return raw; }
}

function promote(args: ParsedArgs, ctx: CliRuntimeContext): CommandResult {
  const keys = keysOf(args), options = readOptions(args, ["expect-hash", "expect-repo-hash", "expect-global-hash", "expect-repo-path", "expect-path"]);
  if (keys.length === 0) return refuse("INVALID_USAGE", "Usage: owlgate config promote [--repo-root <p>] <key...>", HELP);
  if (isResult(options)) return options;
  const repoRoot = findRoot(args, ctx);
  if (isResult(repoRoot)) return repoRoot;
  const expectRepoHash = options["expect-repo-hash"] ?? options["expect-hash"], expectRepoPath = options["expect-repo-path"] ?? options["expect-path"], expectGlobalHash = options["expect-global-hash"];
  const moved = promotePolicyKeys({
    repoRoot, keys, ...envOf(ctx), ...(expectRepoHash !== undefined ? { expectRepoHash } : {}), ...(expectGlobalHash !== undefined ? { expectGlobalHash } : {}), ...(expectRepoPath !== undefined ? { expectRepoPath } : {}),
  });
  if (!moved.ok) return errorOutput("config", moved.code, moved.error, 2, moved.details ? `${SHOW} --json` : SHOW, moved.details);
  const { promotedKeys, globalPath, repoPath, globalHash, repoHash, policy, warnings } = moved;
  return { ...okOutput("config", { promoted: true, promotedKeys, globalPath, repoPath, globalHash, repoHash, policy }, warnings), plainText: `Promoted ${promotedKeys.join(", ")} to ${globalPath}\n${warningLines(warnings)}` };
}
