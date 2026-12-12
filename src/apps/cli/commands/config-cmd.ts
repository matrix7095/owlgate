import { existsSync } from "node:fs";
import { stringify as stringifyYaml } from "yaml";
import type { CliOutput } from "../../../contracts/index.js";
import { computePolicyFileHash, loadPolicy, parsePolicyOverlayFile, resolveEffectiveRepoPolicyPath, resolveGlobalPolicyPath } from "../../../adapters/fs/policy.js";
import { applyPolicyPatch, promotePolicyKeys, setPolicyKey, unsetPolicyKeys, type PolicyWriteResult, type WritablePolicyScope } from "../../../adapters/fs/policy-writer.js";
import { createStarterRubricFile, formatRubricCatalogViews, loadRubricCatalog } from "../../../adapters/fs/rubrics.js";
import { isSameFsPath, resolveRepoRoot } from "../../../adapters/git/index.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { isPlainRecord } from "../text-format.js";
import { checkGateInitiationWithDb } from "./guidance-cmd.js";
import { detectRedundantRepoKeys } from "./review-helpers.js";

const GLOBAL_PATH_MISSING_MSG = "Unable to resolve global policy path (no HOME, XDG_CONFIG_HOME, APPDATA, or OWLGATE_GLOBAL_POLICY_PATH set).";

function parseScalar(raw: string): unknown {
  const t = raw.trim();
  if (t === "true") return true;
  if (t === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
  if ((t.startsWith("[") && t.endsWith("]")) || (t.startsWith("{") && t.endsWith("}"))) { try { return JSON.parse(t); } catch { return raw; } }
  return raw;
}

const fmtWarn = (warnings: readonly string[]) => warnings.map((w) => `Warning: ${w}\n`).join("");

function readOptFlags<const K extends string>(
  flags: ReadonlyMap<string, string | boolean>,
  names: readonly K[],
): { readonly ok: true; readonly values: Partial<Record<K, string>> } | { readonly ok: false; readonly error: string } {
  const values: Partial<Record<K, string>> = {};
  for (const name of names) {
    if (!flags.has(name)) continue;
    const raw = flags.get(name);
    if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: `Flag --${name} requires a non-empty value.` };
    values[name] = raw.trim();
  }
  return { ok: true, values };
}

export async function handleConfig(
  args: ParsedArgs, ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const sub = args.positionals[1] ?? "show";
  const explicitRepoRoot = stringFlag(args.flags, "repo-root"), repoRootHint = explicitRepoRoot ?? ctx.cwd;
  const globalPolicyPath = resolveGlobalPolicyPath(ctx.env), envOpt = ctx.env ? { env: ctx.env } : {};
  const errOut = (code: string, message: string, hint?: string) => errorOutput("config", code, message, 2, hint);

  const tryRepoRoot = () => {
    try {
      const root = resolveRepoRoot(repoRootHint);
      return explicitRepoRoot && !isSameFsPath(explicitRepoRoot, root)
        ? { ok: false as const, err: errOut("NOT_A_GIT_ROOT", `Path "${explicitRepoRoot}" is inside Git repository "${root}", not a repository root.`, "owlgate config show") }
        : { ok: true as const, root };
    } catch (err) { return { ok: false as const, err: errOut("NOT_A_GIT_REPO", err instanceof Error ? err.message : String(err), "owlgate config show --scope global") }; }
  };

  const resolveScope = (fallback: WritablePolicyScope | null, missingMsg: string) => {
    const sf = readOptFlags(args.flags, ["scope"]);
    if (!sf.ok) return { ok: false as const, err: errOut("INVALID_SCOPE", sf.error, "owlgate config show") };
    const raw = sf.values.scope ?? fallback;
    if (raw !== "global" && raw !== "repo") return { ok: false as const, err: errOut("INVALID_SCOPE", missingMsg, "owlgate config show") };
    if (raw === "global") return { ok: true as const, scope: "global" as const, repoRoot: null };
    const rr = tryRepoRoot();
    return rr.ok ? { ok: true as const, scope: "repo" as const, repoRoot: rr.root } : rr;
  };

  const finishWrite = (w: PolicyWriteResult, scope: WritablePolicyScope, extra: Record<string, unknown>, head: string) =>
    !w.ok ? errOut(w.code, w.error, "owlgate config show") : {
      ...okOutput("config", { updated: true, scope, path: w.path, hash: w.hash, ...extra, policy: w.policy }, w.warnings),
      plainText: `${head}\n${fmtWarn(w.warnings)}`,
    };

  if (sub === "path") {
    const t = resolveScope("repo", 'Invalid --scope. Expected "repo" or "global".');
    if (!t.ok) return t.err;
    if (t.scope === "global" && !globalPolicyPath) return errOut("POLICY_CONFIG_ERROR", GLOBAL_PATH_MISSING_MSG);
    const targetPath = t.scope === "global" ? globalPolicyPath! : resolveEffectiveRepoPolicyPath(t.repoRoot!);
    return { ...okOutput("config", { scope: t.scope, path: targetPath, exists: existsSync(targetPath), ...(t.repoRoot ? { repoRoot: t.repoRoot } : {}) }), plainText: `${targetPath}\n` };
  }

  if (sub === "show") {
    const sf = readOptFlags(args.flags, ["scope"]);
    if (!sf.ok) return errOut("INVALID_SCOPE", sf.error, "owlgate config show");
    const scope = sf.values.scope ?? "effective";
    if (scope !== "effective" && scope !== "global" && scope !== "repo") return errOut("INVALID_SCOPE", `Invalid --scope "${scope}". Expected: effective | global | repo.`, "owlgate config show");
    let resolvedRepoRoot: string | null = null;
    if (scope === "repo") { const rr = tryRepoRoot(); if (!rr.ok) return rr.err; resolvedRepoRoot = rr.root; }
    else { try { resolvedRepoRoot = resolveRepoRoot(repoRootHint); } catch {} }
    const repoPolicyPath = resolvedRepoRoot ? resolveEffectiveRepoPolicyPath(resolvedRepoRoot) : null;

    if (scope === "global" || scope === "repo") {
      if (scope === "global" && !globalPolicyPath) return errOut("POLICY_CONFIG_ERROR", GLOBAL_PATH_MISSING_MSG);
      const targetPath = scope === "global" ? globalPolicyPath! : repoPolicyPath!;
      const hashes = (self: string | null) => ({ global: scope === "global" ? self : computePolicyFileHash(globalPolicyPath), repo: scope === "repo" ? self : computePolicyFileHash(repoPolicyPath) });
      if (!existsSync(targetPath)) {
        return { ...okOutput("config", { scope, path: targetPath, exists: false, hash: null, hashes: hashes(null), layer: {} }), plainText: `# scope: ${scope} (${targetPath}, absent)\n{}\n` };
      }
      const parsed = parsePolicyOverlayFile(targetPath, scope);
      if (!parsed.ok) return errOut("POLICY_CONFIG_ERROR", parsed.err.error, `Check ${parsed.err.path}`);
      return { ...okOutput("config", { scope, path: targetPath, exists: true, hash: parsed.sha256, hashes: hashes(parsed.sha256), layer: parsed.overlay }), plainText: `# scope: ${scope} (${targetPath})\n${stringifyYaml(parsed.overlay)}` };
    }

    const loaded = loadPolicy(resolvedRepoRoot ?? ctx.cwd, { ...envOpt, ...(resolvedRepoRoot ? {} : { repoPolicyOverride: null }) });
    if (!loaded.ok) return errOut("POLICY_CONFIG_ERROR", loaded.error, `Check ${loaded.path}`);
    const cat = loadRubricCatalog({ repoRoot: resolvedRepoRoot, repoMode: resolvedRepoRoot ? "worktree" : "none", ...envOpt });
    const warnings = [...loaded.warnings, ...cat.warnings];
    const redundantRepoKeys = resolvedRepoRoot ? detectRedundantRepoKeys(resolvedRepoRoot, loaded.layers, ctx.env) : [];
    if (redundantRepoKeys.length) warnings.push(`Repo policy keys duplicate lower layers and can be removed to inherit: owlgate config unset --scope repo ${redundantRepoKeys.join(" ")}`);
    const rubricsCatalog = formatRubricCatalogViews(cat.docs);
    return {
      ...okOutput("config", {
        scope: "effective", source: loaded.source, path: loaded.path, layers: loaded.layers,
        fieldSources: loaded.fieldSources, hashes: loaded.hashes, redundantRepoKeys, policy: loaded.policy, rubricsCatalog,
      }, warnings),
      plainText: `# source: ${loaded.source} (${loaded.path})\n${warnings.map((w) => `# warning: ${w}\n`).join("")}${stringifyYaml(loaded.policy)}`,
    };
  }

  if (sub === "set" || sub === "unset" || sub === "promote" || sub === "rubric-init") {
    const gate = checkGateInitiationWithDb(ctx);
    if (!gate.allowed) return errOut("RECURSIVE_GATE_BLOCKED", gate.reason);
  }

  if (sub === "rubric-init") {
    const slug = args.positionals[2]?.trim();
    if (!slug) return errOut("INVALID_USAGE", "Usage: owlgate config rubric-init <slug> [--repo-root <p>]", "owlgate config --help");
    const rr = tryRepoRoot();
    if (!rr.ok) return rr.err;
    const created = createStarterRubricFile(rr.root, slug);
    if (!created.ok) return errOut("RUBRIC_INIT_FAILED", created.error, "owlgate config show");
    return {
      ...okOutput("config", { created: true, id: created.id, path: created.path }),
      plainText: `Created rubric template ${created.id} at ${created.path}\n`,
    };
  }

  if (sub === "set" || sub === "unset") {
    const target = sub === "set"
      ? resolveScope("repo", 'Invalid --scope. Expected "global" or "repo".')
      : resolveScope(null, 'Missing or invalid --scope for `config unset`. Expected: --scope repo | --scope global.');
    if (!target.ok) return target.err;
    const opt = readOptFlags(args.flags, ["expect-hash", "expect-path"]);
    if (!opt.ok) return errOut("INVALID_USAGE", opt.error, "owlgate config --help");
    const writeOpts = {
      repoRoot: target.repoRoot, scope: target.scope, ...envOpt,
      ...(opt.values["expect-hash"] !== undefined ? { expectHash: opt.values["expect-hash"] } : {}),
      ...(opt.values["expect-path"] !== undefined ? { expectPath: opt.values["expect-path"] } : {}),
    };
    if (sub === "unset") {
      const keys = args.positionals.slice(2).map((k) => k.trim()).filter(Boolean);
      if (!keys.length) return errOut("INVALID_USAGE", "Usage: owlgate config unset --scope repo|global [--expect-hash <sha256|absent>] <key...>", "owlgate config --help");
      const w = unsetPolicyKeys({ ...writeOpts, keys });
      return finishWrite(w, target.scope, { unsetKeys: keys }, w.ok ? `Unset ${keys.join(", ")} in ${w.path}` : "");
    }
    const patchRaw = stringFlag(args.flags, "patch");
    if (patchRaw !== undefined) {
      let patchObj: unknown;
      try { patchObj = JSON.parse(patchRaw); } catch (err) { return errOut("INVALID_PATCH_JSON", `Invalid --patch JSON: ${err instanceof Error ? err.message : String(err)}`, "owlgate config show"); }
      if (!isPlainRecord(patchObj)) return errOut("INVALID_PATCH_JSON", "--patch must be a JSON object.", "owlgate config show");
      const w = applyPolicyPatch({ ...writeOpts, patch: patchObj });
      return finishWrite(w, target.scope, {}, w.ok ? `Updated ${w.path}` : "");
    }
    const key = args.positionals[2]?.trim(), rawVal = args.positionals[3];
    if (!key || rawVal === undefined) return errOut("INVALID_USAGE", "Usage: owlgate config set [--scope global|repo] [--expect-hash <sha256|absent>] (<key> <value> | --patch '<json>')", "owlgate config --help");
    const value = parseScalar(rawVal), w = setPolicyKey({ ...writeOpts, key, value });
    return finishWrite(w, target.scope, { key, value }, w.ok ? `Updated ${key} in ${w.path}` : "");
  }

  if (sub === "promote") {
    const keys = args.positionals.slice(2).map((k) => k.trim()).filter(Boolean);
    if (!keys.length) return errOut("INVALID_USAGE", "Usage: owlgate config promote [--repo-root <p>] <key...>", "owlgate config --help");
    const opt = readOptFlags(args.flags, ["expect-hash", "expect-repo-hash", "expect-global-hash", "expect-repo-path", "expect-path"]);
    if (!opt.ok) return errOut("INVALID_USAGE", opt.error, "owlgate config --help");
    const rr = tryRepoRoot();
    if (!rr.ok) return rr.err;
    const expectRepoHash = opt.values["expect-repo-hash"] ?? opt.values["expect-hash"];
    const expectGlobalHash = opt.values["expect-global-hash"];
    const expectRepoPath = opt.values["expect-repo-path"] ?? opt.values["expect-path"];
    const p = promotePolicyKeys({
      repoRoot: rr.root, keys, ...envOpt,
      ...(expectRepoHash !== undefined ? { expectRepoHash } : {}),
      ...(expectGlobalHash !== undefined ? { expectGlobalHash } : {}),
      ...(expectRepoPath !== undefined ? { expectRepoPath } : {}),
    });
    if (!p.ok) return errOut(p.code, p.error, "owlgate config show");
    return {
      ...okOutput("config", { promoted: true, promotedKeys: p.promotedKeys, globalPath: p.globalPath, repoPath: p.repoPath, globalHash: p.globalHash, repoHash: p.repoHash, policy: p.policy }, p.warnings),
      plainText: `Promoted ${p.promotedKeys.join(", ")} to ${p.globalPath}\n${fmtWarn(p.warnings)}`,
    };
  }

  return errOut("INVALID_SUBCOMMAND", `Unknown config subcommand "${sub}". Use: owlgate config show | set | unset | promote | path | rubric-init`, "owlgate config show");
}
