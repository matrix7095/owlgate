import { existsSync } from "node:fs";
import { stringify as stringifyYaml } from "yaml";
import type { CliOutput } from "../../../contracts/index.js";
import {
  computePolicyFileHash,
  loadPolicy,
  parsePolicyOverlayFile,
  resolveEffectiveRepoPolicyPath,
  resolveGlobalPolicyPath,
} from "../../../adapters/fs/policy.js";
import {
  applyPolicyPatch,
  promotePolicyKeys,
  setPolicyKey,
  unsetPolicyKeys,
  type PolicyWriteResult,
  type WritablePolicyScope,
} from "../../../adapters/fs/policy-writer.js";
import { isSameFsPath, resolveRepoRoot } from "../../../adapters/git/index.js";
import { checkGateInitiationWithDb } from "./guidance-cmd.js";
import { detectRedundantRepoKeys } from "./review-helpers.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

const GLOBAL_PATH_MISSING_MSG =
  "Unable to resolve global policy path (no HOME, XDG_CONFIG_HOME, APPDATA, or OWLGATE_GLOBAL_POLICY_PATH set).";

function parseScalar(raw: string): unknown {
  const t = raw.trim();
  if (t === "true") return true;
  if (t === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
  if ((t.startsWith("[") && t.endsWith("]")) || (t.startsWith("{") && t.endsWith("}"))) {
    try {
      return JSON.parse(t);
    } catch {
      return raw;
    }
  }
  return raw;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);
const formatPlainWarnings = (warnings: readonly string[]): string =>
  warnings.map((w) => `Warning: ${w}\n`).join("");

function readOptFlags<const K extends string>(
  flags: ReadonlyMap<string, string | boolean>,
  names: readonly K[],
): { readonly ok: true; readonly values: Record<K, string | undefined> } | { readonly ok: false; readonly error: string } {
  const values = {} as Record<K, string | undefined>;
  for (const name of names) {
    if (!flags.has(name)) {
      values[name] = undefined;
      continue;
    }
    const raw = flags.get(name);
    if (typeof raw !== "string" || !raw.trim()) {
      return { ok: false, error: `Flag --${name} requires a non-empty value.` };
    }
    values[name] = raw.trim();
  }
  return { ok: true, values };
}

export async function handleConfig(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const sub = args.positionals[1] ?? "show";
  const explicitRepoRoot = stringFlag(args.flags, "repo-root");
  const repoRootHint = explicitRepoRoot ?? ctx.cwd;
  const globalPolicyPath = resolveGlobalPolicyPath(ctx.env);
  const envOpt = ctx.env ? { env: ctx.env } : {};
  const errOut = (code: string, message: string, hint?: string) => errorOutput("config", code, message, 2, hint);

  const tryResolveRequiredRepoRoot = ():
    | { readonly ok: true; readonly root: string }
    | { readonly ok: false; readonly err: ReturnType<typeof errorOutput> } => {
    try {
      const resolved = resolveRepoRoot(repoRootHint);
      if (explicitRepoRoot && !isSameFsPath(explicitRepoRoot, resolved)) {
        return {
          ok: false,
          err: errOut(
            "NOT_A_GIT_ROOT",
            `Path "${explicitRepoRoot}" is inside Git repository "${resolved}", not a repository root.`,
          ),
        };
      }
      return { ok: true, root: resolved };
    } catch (err) {
      return { ok: false, err: errOut("NOT_A_GIT_REPO", err instanceof Error ? err.message : String(err)) };
    }
  };

  const resolveScopeTarget = (
    fallback: WritablePolicyScope | null,
    missingMsg: string,
  ):
    | { readonly ok: true; readonly scope: WritablePolicyScope; readonly repoRoot: string | null }
    | { readonly ok: false; readonly err: ReturnType<typeof errorOutput> } => {
    const sf = readOptFlags(args.flags, ["scope"]);
    if (!sf.ok) return { ok: false, err: errOut("INVALID_SCOPE", sf.error) };
    const raw = sf.values.scope ?? fallback;
    if (raw !== "global" && raw !== "repo") return { ok: false, err: errOut("INVALID_SCOPE", missingMsg) };
    if (raw === "global") return { ok: true, scope: "global", repoRoot: null };
    const rr = tryResolveRequiredRepoRoot();
    return rr.ok ? { ok: true, scope: "repo", repoRoot: rr.root } : rr;
  };

  const finishSingleWrite = (
    written: PolicyWriteResult,
    scope: WritablePolicyScope,
    extraData: Record<string, unknown>,
    plainHead: string,
  ) => {
    if (!written.ok) return errOut(written.code, written.error);
    const res = okOutput(
      "config",
      { updated: true, scope, path: written.path, hash: written.hash, ...extraData, policy: written.policy },
      written.warnings,
    );
    return { ...res, plainText: `${plainHead}\n${formatPlainWarnings(written.warnings)}` };
  };

  if (sub === "path") {
    const target = resolveScopeTarget("repo", 'Invalid --scope. Expected "repo" or "global".');
    if (!target.ok) return target.err;
    if (target.scope === "global" && !globalPolicyPath) return errOut("POLICY_CONFIG_ERROR", GLOBAL_PATH_MISSING_MSG);
    const targetPath =
      target.scope === "global" ? globalPolicyPath! : resolveEffectiveRepoPolicyPath(target.repoRoot!);
    const res = okOutput("config", {
      scope: target.scope,
      path: targetPath,
      exists: existsSync(targetPath),
      ...(target.repoRoot ? { repoRoot: target.repoRoot } : {}),
    });
    return { ...res, plainText: `${targetPath}\n` };
  }

  if (sub === "show") {
    const sf = readOptFlags(args.flags, ["scope"]);
    if (!sf.ok) return errOut("INVALID_SCOPE", sf.error);
    const scope = sf.values.scope ?? "effective";
    if (scope !== "effective" && scope !== "global" && scope !== "repo") {
      return errOut("INVALID_SCOPE", `Invalid --scope "${scope}". Expected: effective | global | repo.`);
    }
    let resolvedRepoRoot: string | null = null;
    if (scope === "repo") {
      const rr = tryResolveRequiredRepoRoot();
      if (!rr.ok) return rr.err;
      resolvedRepoRoot = rr.root;
    } else {
      try {
        resolvedRepoRoot = resolveRepoRoot(repoRootHint);
      } catch {
      }
    }
    const repoPolicyPath = resolvedRepoRoot ? resolveEffectiveRepoPolicyPath(resolvedRepoRoot) : null;

    if (scope === "global" || scope === "repo") {
      if (scope === "global" && !globalPolicyPath) return errOut("POLICY_CONFIG_ERROR", GLOBAL_PATH_MISSING_MSG);
      const targetPath = scope === "global" ? globalPolicyPath! : repoPolicyPath!;
      const makeHashes = (selfHash: string | null) => ({
        global: scope === "global" ? selfHash : computePolicyFileHash(globalPolicyPath),
        repo: scope === "repo" ? selfHash : computePolicyFileHash(repoPolicyPath),
      });
      if (!existsSync(targetPath)) {
        const res = okOutput("config", {
          scope,
          path: targetPath,
          exists: false,
          hash: null,
          hashes: makeHashes(null),
          layer: {},
        });
        return { ...res, plainText: `# scope: ${scope} (${targetPath}, absent)\n{}\n` };
      }
      const parsed = parsePolicyOverlayFile(targetPath, scope);
      if (!parsed.ok) return errOut("POLICY_CONFIG_ERROR", parsed.err.error, `检查 ${parsed.err.path}`);
      const layerWarnings =
        parsed.overlay.cross_family?.reviewer !== undefined && parsed.overlay.review?.reviewer_family !== undefined
          ? [
              `策略层 ${scope}（${targetPath}）同时设置了 cross_family.reviewer 与旧字段 review.reviewer_family，以 cross_family.reviewer 为准。`,
            ]
          : [];
      const res = okOutput(
        "config",
        {
          scope,
          path: targetPath,
          exists: true,
          hash: parsed.sha256,
          hashes: makeHashes(parsed.sha256),
          layer: parsed.overlay,
        },
        layerWarnings,
      );
      const warnLines = layerWarnings.map((w) => `# warning: ${w}\n`).join("");
      return {
        ...res,
        plainText: `# scope: ${scope} (${targetPath})\n${warnLines}${stringifyYaml(parsed.overlay)}`,
      };
    }

    const loaded = loadPolicy(resolvedRepoRoot ?? ctx.cwd, {
      ...envOpt,
      ...(resolvedRepoRoot ? {} : { repoPolicyOverride: null }),
    });
    if (!loaded.ok) return errOut("POLICY_CONFIG_ERROR", loaded.error, `检查 ${loaded.path}`);
    const warnings = [...loaded.warnings];
    const redundantRepoKeys = resolvedRepoRoot ? detectRedundantRepoKeys(resolvedRepoRoot, loaded.layers, ctx.env) : [];
    if (redundantRepoKeys.length > 0) {
      warnings.push(
        `仓库策略中以下字段与下层相同，可移除以恢复继承：owlgate config unset --scope repo ${redundantRepoKeys.join(" ")}`,
      );
    }
    const res = okOutput(
      "config",
      {
        scope: "effective",
        source: loaded.source,
        path: loaded.path,
        layers: loaded.layers,
        fieldSources: loaded.fieldSources,
        hashes: loaded.hashes,
        redundantRepoKeys,
        policy: loaded.policy,
      },
      warnings,
    );
    const warnLines = warnings.map((w) => `# warning: ${w}\n`).join("");
    return {
      ...res,
      plainText: `# source: ${loaded.source} (${loaded.path})\n${warnLines}${stringifyYaml(loaded.policy)}`,
    };
  }

  if (sub === "set" || sub === "unset" || sub === "promote") {
    const gateCheck = checkGateInitiationWithDb(ctx);
    if (!gateCheck.allowed) return errOut("RECURSIVE_GATE_BLOCKED", gateCheck.reason);
  }

  if (sub === "set") {
    const target = resolveScopeTarget("repo", 'Invalid --scope. Expected "global" or "repo".');
    if (!target.ok) return target.err;
    const opt = readOptFlags(args.flags, ["expect-hash", "expect-path"]);
    if (!opt.ok) return errOut("INVALID_USAGE", opt.error);
    const writeOpts = {
      repoRoot: target.repoRoot,
      scope: target.scope,
      ...(opt.values["expect-hash"] !== undefined ? { expectHash: opt.values["expect-hash"] } : {}),
      ...(opt.values["expect-path"] !== undefined ? { expectPath: opt.values["expect-path"] } : {}),
      ...envOpt,
    };
    const patchRaw = stringFlag(args.flags, "patch");
    if (patchRaw !== undefined) {
      let patchObj: unknown;
      try {
        patchObj = JSON.parse(patchRaw);
      } catch (err) {
        return errOut("INVALID_PATCH_JSON", `Invalid --patch JSON: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!isPlainObject(patchObj)) return errOut("INVALID_PATCH_JSON", "--patch must be a JSON object.");
      const written = applyPolicyPatch({ ...writeOpts, patch: patchObj });
      return finishSingleWrite(written, target.scope, {}, written.ok ? `Updated ${written.path}` : "");
    }
    const key = args.positionals[2]?.trim();
    const rawVal = args.positionals[3];
    if (!key || rawVal === undefined) {
      return errOut(
        "INVALID_USAGE",
        "Usage: owlgate config set [--scope global|repo] [--expect-hash <sha256|absent>] (<key> <value> | --patch '<json>')",
      );
    }
    const parsedVal = parseScalar(rawVal);
    const written = setPolicyKey({ ...writeOpts, key, value: parsedVal });
    return finishSingleWrite(
      written,
      target.scope,
      { key, value: parsedVal },
      written.ok ? `Updated ${key} in ${written.path}` : "",
    );
  }

  if (sub === "unset") {
    const target = resolveScopeTarget(
      null,
      'Missing or invalid --scope for `config unset`. Expected: --scope repo | --scope global.',
    );
    if (!target.ok) return target.err;
    const opt = readOptFlags(args.flags, ["expect-hash", "expect-path"]);
    if (!opt.ok) return errOut("INVALID_USAGE", opt.error);
    const keys = args.positionals.slice(2).map((k) => k.trim()).filter(Boolean);
    if (keys.length === 0) {
      return errOut(
        "INVALID_USAGE",
        "Usage: owlgate config unset --scope repo|global [--expect-hash <sha256|absent>] <key...>",
      );
    }
    const written = unsetPolicyKeys({
      repoRoot: target.repoRoot,
      scope: target.scope,
      keys,
      ...(opt.values["expect-hash"] !== undefined ? { expectHash: opt.values["expect-hash"] } : {}),
      ...(opt.values["expect-path"] !== undefined ? { expectPath: opt.values["expect-path"] } : {}),
      ...envOpt,
    });
    return finishSingleWrite(
      written,
      target.scope,
      { unsetKeys: keys },
      written.ok ? `Unset ${keys.join(", ")} in ${written.path}` : "",
    );
  }

  if (sub === "promote") {
    const keys = args.positionals.slice(2).map((k) => k.trim()).filter(Boolean);
    if (keys.length === 0) {
      return errOut("INVALID_USAGE", "Usage: owlgate config promote [--repo-root <p>] <key...>");
    }
    const opt = readOptFlags(args.flags, [
      "expect-hash",
      "expect-repo-hash",
      "expect-global-hash",
      "expect-repo-path",
      "expect-path",
    ]);
    if (!opt.ok) return errOut("INVALID_USAGE", opt.error);
    const rr = tryResolveRequiredRepoRoot();
    if (!rr.ok) return rr.err;
    const expectRepoHash = opt.values["expect-repo-hash"] ?? opt.values["expect-hash"];
    const expectGlobalHash = opt.values["expect-global-hash"];
    const expectRepoPath = opt.values["expect-repo-path"] ?? opt.values["expect-path"];
    const promoted = promotePolicyKeys({
      repoRoot: rr.root,
      keys,
      ...(expectRepoHash !== undefined ? { expectRepoHash } : {}),
      ...(expectGlobalHash !== undefined ? { expectGlobalHash } : {}),
      ...(expectRepoPath !== undefined ? { expectRepoPath } : {}),
      ...envOpt,
    });
    if (!promoted.ok) return errOut(promoted.code, promoted.error);
    const res = okOutput(
      "config",
      {
        promoted: true,
        promotedKeys: promoted.promotedKeys,
        globalPath: promoted.globalPath,
        repoPath: promoted.repoPath,
        globalHash: promoted.globalHash,
        repoHash: promoted.repoHash,
        policy: promoted.policy,
      },
      promoted.warnings,
    );
    return {
      ...res,
      plainText: `Promoted ${promoted.promotedKeys.join(", ")} to ${promoted.globalPath}\n${formatPlainWarnings(promoted.warnings)}`,
    };
  }

  return errOut(
    "INVALID_SUBCOMMAND",
    `Unknown config subcommand "${sub}". Use: owlgate config show | set | unset | promote | path`,
  );
}
