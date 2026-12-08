import { existsSync, realpathSync } from "node:fs";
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
  findRedundantRepoOverrides,
  promotePolicyKeys,
  setPolicyKey,
  unsetPolicyKeys,
  type WritablePolicyScope,
} from "../../../adapters/fs/policy-writer.js";
import { resolveRepoRoot } from "../../../adapters/git/index.js";
import { checkGateInitiationWithDb } from "./guidance-cmd.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

function parseScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if ((trimmed.startsWith("[") && trimmed.endsWith("]")) || (trimmed.startsWith("{") && trimmed.endsWith("}"))) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return raw;
    }
  }
  return raw;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseWritableScope(raw: string | undefined, fallback: WritablePolicyScope): WritablePolicyScope | null {
  const val = raw ?? fallback;
  return val === "global" || val === "repo" ? val : null;
}

function readOptionalValueFlag(
  flags: ReadonlyMap<string, string | boolean>,
  name: string,
): { readonly ok: true; readonly value: string | undefined } | { readonly ok: false; readonly error: string } {
  if (!flags.has(name)) return { ok: true, value: undefined };
  const raw = flags.get(name);
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { ok: false, error: `Flag --${name} requires a non-empty value.` };
  }
  return { ok: true, value: raw.trim() };
}

function formatPlainWarnings(warnings: readonly string[]): string {
  return warnings.map((w) => `Warning: ${w}\n`).join("");
}

function tryResolveRepoRoot(cwd: string): string | null {
  try {
    return resolveRepoRoot(cwd);
  } catch {
    return null;
  }
}

export async function handleConfig(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const sub = args.positionals[1] ?? "show";
  const explicitRepoRoot = stringFlag(args.flags, "repo-root");
  const repoRootHint = explicitRepoRoot ?? ctx.cwd;
  const globalPolicyPath = resolveGlobalPolicyPath(ctx.env);
  const loadOpts = ctx.env ? { env: ctx.env } : undefined;
  const resolveRequiredRepoRoot = (): string => {
    const resolved = resolveRepoRoot(repoRootHint);
    if (explicitRepoRoot) {
      let realHint = explicitRepoRoot;
      let realResolved = resolved;
      try {
        realHint = realpathSync.native(explicitRepoRoot);
        realResolved = realpathSync.native(resolved);
      } catch {
      }
      const same =
        process.platform === "win32"
          ? realHint.replace(/\//g, "\\").toLowerCase() === realResolved.replace(/\//g, "\\").toLowerCase()
          : realHint === realResolved;
      if (!same) {
        throw new Error(
          `Path "${explicitRepoRoot}" is inside Git repository "${resolved}", not a repository root.`,
        );
      }
    }
    return resolved;
  };
  const tryResolveRequiredRepoRoot = (): { readonly ok: true; readonly root: string } | { readonly ok: false; readonly err: ReturnType<typeof errorOutput> } => {
    try {
      return { ok: true, root: resolveRequiredRepoRoot() };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = msg.includes("not a repository root") ? "NOT_A_GIT_ROOT" : "NOT_A_GIT_REPO";
      return { ok: false, err: errorOutput("config", code, msg, 2) };
    }
  };

  if (sub === "path") {
    const scopeFlag = readOptionalValueFlag(args.flags, "scope");
    if (!scopeFlag.ok) return errorOutput("config", "INVALID_SCOPE", scopeFlag.error, 2);
    const scope = parseWritableScope(scopeFlag.value, "repo");
    if (!scope) {
      return errorOutput("config", "INVALID_SCOPE", 'Invalid --scope. Expected "repo" or "global".', 2);
    }
    if (scope === "global" && !globalPolicyPath) {
      return errorOutput("config", "POLICY_CONFIG_ERROR", "Unable to resolve global policy path (no HOME, XDG_CONFIG_HOME, APPDATA, or OWLGATE_GLOBAL_POLICY_PATH set).", 2);
    }
    let repoRootForPath: string | null = null;
    if (scope === "repo") {
      const rr = tryResolveRequiredRepoRoot();
      if (!rr.ok) return rr.err;
      repoRootForPath = rr.root;
    }
    const targetPath =
      scope === "global" ? globalPolicyPath! : resolveEffectiveRepoPolicyPath(repoRootForPath!);
    const res = okOutput("config", {
      scope,
      path: targetPath,
      exists: existsSync(targetPath),
      ...(repoRootForPath ? { repoRoot: repoRootForPath } : {}),
    });
    return { ...res, plainText: `${targetPath}\n` };
  }

  if (sub === "show") {
    const scopeFlag = readOptionalValueFlag(args.flags, "scope");
    if (!scopeFlag.ok) return errorOutput("config", "INVALID_SCOPE", scopeFlag.error, 2);
    const scope = scopeFlag.value ?? "effective";
    if (scope !== "effective" && scope !== "global" && scope !== "repo") {
      return errorOutput("config", "INVALID_SCOPE", `Invalid --scope "${scope}". Expected: effective | global | repo.`, 2);
    }
    let resolvedRepoRoot: string | null = null;
    if (scope === "repo") {
      const rr = tryResolveRequiredRepoRoot();
      if (!rr.ok) return rr.err;
      resolvedRepoRoot = rr.root;
    } else {
      resolvedRepoRoot = tryResolveRepoRoot(repoRootHint);
    }
    const repoPolicyPath = resolvedRepoRoot ? resolveEffectiveRepoPolicyPath(resolvedRepoRoot) : null;

    if (scope === "global" || scope === "repo") {
      if (scope === "global" && !globalPolicyPath) {
        return errorOutput("config", "POLICY_CONFIG_ERROR", "Unable to resolve global policy path (no HOME, XDG_CONFIG_HOME, APPDATA, or OWLGATE_GLOBAL_POLICY_PATH set).", 2);
      }
      const targetPath = scope === "global" ? globalPolicyPath! : repoPolicyPath!;
      const exists = existsSync(targetPath);
      if (!exists) {
        const hashes = {
          global: scope === "global" ? null : computePolicyFileHash(globalPolicyPath),
          repo: scope === "repo" ? null : computePolicyFileHash(repoPolicyPath),
        };
        const res = okOutput("config", { scope, path: targetPath, exists: false, hash: null, hashes, layer: {} });
        return { ...res, plainText: `# scope: ${scope} (${targetPath}, absent)\n{}\n` };
      }
      const parsed = parsePolicyOverlayFile(targetPath, scope);
      if (!parsed.ok) {
        return errorOutput("config", "POLICY_CONFIG_ERROR", parsed.err.error, 2, `检查 ${parsed.err.path}`);
      }
      const layerWarnings: string[] = [];
      if (parsed.overlay.cross_family?.reviewer !== undefined && parsed.overlay.review?.reviewer_family !== undefined) {
        layerWarnings.push(
          `策略层 ${scope}（${targetPath}）同时设置了 cross_family.reviewer 与旧字段 review.reviewer_family，以 cross_family.reviewer 为准。`,
        );
      }
      const hashes = {
        global: scope === "global" ? parsed.sha256 : computePolicyFileHash(globalPolicyPath),
        repo: scope === "repo" ? parsed.sha256 : computePolicyFileHash(repoPolicyPath),
      };
      const res = okOutput(
        "config",
        { scope, path: targetPath, exists: true, hash: parsed.sha256, hashes, layer: parsed.overlay },
        layerWarnings,
      );
      const warningLines = layerWarnings.map((w) => `# warning: ${w}\n`).join("");
      return { ...res, plainText: `# scope: ${scope} (${targetPath})\n${warningLines}${stringifyYaml(parsed.overlay)}` };
    }

    const loaded = loadPolicy(resolvedRepoRoot ?? ctx.cwd, {
      ...loadOpts,
      ...(resolvedRepoRoot ? {} : { repoPolicyOverride: null }),
    });
    if (!loaded.ok) {
      return errorOutput("config", "POLICY_CONFIG_ERROR", loaded.error, 2, `检查 ${loaded.path}`);
    }
    const warnings = [...loaded.warnings];
    let redundantRepoKeys: string[] = [];
    if (loaded.layers.repo && resolvedRepoRoot) {
      const repoOverlay = parsePolicyOverlayFile(loaded.layers.repo, "repo");
      const lowerWithoutRepo = loadPolicy(resolvedRepoRoot, {
        ...loadOpts,
        globalPolicyPath: loaded.layers.global ?? null,
        repoPolicyOverride: null,
      });
      if (repoOverlay.ok && lowerWithoutRepo.ok) {
        redundantRepoKeys = findRedundantRepoOverrides(repoOverlay.overlay, lowerWithoutRepo.policy);
        if (redundantRepoKeys.length > 0) {
          warnings.push(
            `仓库策略中以下字段与下层相同，可移除以恢复继承：owlgate config unset --scope repo ${redundantRepoKeys.join(" ")}`,
          );
        }
      }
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
    const warningLines = warnings.map((w) => `# warning: ${w}\n`).join("");
    return {
      ...res,
      plainText: `# source: ${loaded.source} (${loaded.path})\n${warningLines}${stringifyYaml(loaded.policy)}`,
    };
  }

  if (sub === "set" || sub === "unset" || sub === "promote") {
    const gateCheck = checkGateInitiationWithDb(ctx);
    if (!gateCheck.allowed) {
      return errorOutput("config", "RECURSIVE_GATE_BLOCKED", gateCheck.reason, 2);
    }
  }

  if (sub === "set") {
    const scopeFlag = readOptionalValueFlag(args.flags, "scope");
    if (!scopeFlag.ok) return errorOutput("config", "INVALID_SCOPE", scopeFlag.error, 2);
    const scope = parseWritableScope(scopeFlag.value, "repo");
    if (!scope) {
      return errorOutput("config", "INVALID_SCOPE", 'Invalid --scope. Expected "global" or "repo".', 2);
    }
    const expectHashFlag = readOptionalValueFlag(args.flags, "expect-hash");
    if (!expectHashFlag.ok) return errorOutput("config", "INVALID_USAGE", expectHashFlag.error, 2);
    const expectPathFlag = readOptionalValueFlag(args.flags, "expect-path");
    if (!expectPathFlag.ok) return errorOutput("config", "INVALID_USAGE", expectPathFlag.error, 2);
    let repoRoot: string | null = null;
    if (scope === "repo") {
      const rr = tryResolveRequiredRepoRoot();
      if (!rr.ok) return rr.err;
      repoRoot = rr.root;
    }
    const expectHash = expectHashFlag.value;
    const expectPath = expectPathFlag.value;
    const patchRaw = stringFlag(args.flags, "patch");
    if (patchRaw !== undefined) {
      let patchObj: unknown;
      try {
        patchObj = JSON.parse(patchRaw);
      } catch (err) {
        return errorOutput("config", "INVALID_PATCH_JSON", `Invalid --patch JSON: ${err instanceof Error ? err.message : String(err)}`, 2);
      }
      if (!isPlainObject(patchObj)) {
        return errorOutput("config", "INVALID_PATCH_JSON", "--patch must be a JSON object.", 2);
      }
      const written = applyPolicyPatch({
        repoRoot,
        scope,
        patch: patchObj,
        ...(expectHash !== undefined ? { expectHash } : {}),
        ...(expectPath !== undefined ? { expectPath } : {}),
        ...(ctx.env ? { env: ctx.env } : {}),
      });
      if (!written.ok) return errorOutput("config", written.code, written.error, 2);
      const res = okOutput("config", { updated: true, scope, path: written.path, hash: written.hash, policy: written.policy }, written.warnings);
      return { ...res, plainText: `Updated ${written.path}\n${formatPlainWarnings(written.warnings)}` };
    }

    const key = args.positionals[2]?.trim();
    const rawVal = args.positionals[3];
    if (!key || rawVal === undefined) {
      return errorOutput("config", "INVALID_USAGE", "Usage: owlgate config set [--scope global|repo] [--expect-hash <sha256|absent>] (<key> <value> | --patch '<json>')", 2);
    }
    const parsedVal = parseScalar(rawVal);
    const written = setPolicyKey({
      repoRoot,
      scope,
      key,
      value: parsedVal,
      ...(expectHash !== undefined ? { expectHash } : {}),
      ...(expectPath !== undefined ? { expectPath } : {}),
      ...(ctx.env ? { env: ctx.env } : {}),
    });
    if (!written.ok) return errorOutput("config", written.code, written.error, 2);
    const res = okOutput("config", { updated: true, scope, path: written.path, hash: written.hash, key, value: parsedVal, policy: written.policy }, written.warnings);
    return { ...res, plainText: `Updated ${key} in ${written.path}\n${formatPlainWarnings(written.warnings)}` };
  }

  if (sub === "unset") {
    const scopeFlag = readOptionalValueFlag(args.flags, "scope");
    if (!scopeFlag.ok) return errorOutput("config", "INVALID_SCOPE", scopeFlag.error, 2);
    const scope = scopeFlag.value === "global" || scopeFlag.value === "repo" ? scopeFlag.value : null;
    if (!scope) {
      return errorOutput(
        "config",
        "INVALID_SCOPE",
        'Missing or invalid --scope for `config unset`. Expected: --scope repo | --scope global.',
        2,
      );
    }
    const expectHashFlag = readOptionalValueFlag(args.flags, "expect-hash");
    if (!expectHashFlag.ok) return errorOutput("config", "INVALID_USAGE", expectHashFlag.error, 2);
    const expectPathFlag = readOptionalValueFlag(args.flags, "expect-path");
    if (!expectPathFlag.ok) return errorOutput("config", "INVALID_USAGE", expectPathFlag.error, 2);
    const keys = args.positionals.slice(2).map((k) => k.trim()).filter(Boolean);
    if (keys.length === 0) {
      return errorOutput("config", "INVALID_USAGE", "Usage: owlgate config unset --scope repo|global [--expect-hash <sha256|absent>] <key...>", 2);
    }
    let repoRoot: string | null = null;
    if (scope === "repo") {
      const rr = tryResolveRequiredRepoRoot();
      if (!rr.ok) return rr.err;
      repoRoot = rr.root;
    }
    const expectHash = expectHashFlag.value;
    const expectPath = expectPathFlag.value;
    const written = unsetPolicyKeys({
      repoRoot,
      scope,
      keys,
      ...(expectHash !== undefined ? { expectHash } : {}),
      ...(expectPath !== undefined ? { expectPath } : {}),
      ...(ctx.env ? { env: ctx.env } : {}),
    });
    if (!written.ok) return errorOutput("config", written.code, written.error, 2);
    const res = okOutput("config", { updated: true, scope, path: written.path, hash: written.hash, unsetKeys: keys, policy: written.policy }, written.warnings);
    return { ...res, plainText: `Unset ${keys.join(", ")} in ${written.path}\n${formatPlainWarnings(written.warnings)}` };
  }

  if (sub === "promote") {
    const keys = args.positionals.slice(2).map((k) => k.trim()).filter(Boolean);
    if (keys.length === 0) {
      return errorOutput("config", "INVALID_USAGE", "Usage: owlgate config promote [--repo-root <p>] <key...>", 2);
    }
    const expectHashFlag = readOptionalValueFlag(args.flags, "expect-hash");
    if (!expectHashFlag.ok) return errorOutput("config", "INVALID_USAGE", expectHashFlag.error, 2);
    const expectRepoHashFlag = readOptionalValueFlag(args.flags, "expect-repo-hash");
    if (!expectRepoHashFlag.ok) return errorOutput("config", "INVALID_USAGE", expectRepoHashFlag.error, 2);
    const expectGlobalHashFlag = readOptionalValueFlag(args.flags, "expect-global-hash");
    if (!expectGlobalHashFlag.ok) return errorOutput("config", "INVALID_USAGE", expectGlobalHashFlag.error, 2);
    const expectRepoPathFlag = readOptionalValueFlag(args.flags, "expect-repo-path");
    if (!expectRepoPathFlag.ok) return errorOutput("config", "INVALID_USAGE", expectRepoPathFlag.error, 2);
    const expectPathFlag = readOptionalValueFlag(args.flags, "expect-path");
    if (!expectPathFlag.ok) return errorOutput("config", "INVALID_USAGE", expectPathFlag.error, 2);
    const rrProm = tryResolveRequiredRepoRoot();
    if (!rrProm.ok) return rrProm.err;
    const repoRoot = rrProm.root;
    const expectRepoHash = expectRepoHashFlag.value ?? expectHashFlag.value;
    const expectGlobalHash = expectGlobalHashFlag.value;
    const expectRepoPath = expectRepoPathFlag.value ?? expectPathFlag.value;
    const promoted = promotePolicyKeys({
      repoRoot,
      keys,
      ...(expectRepoHash !== undefined ? { expectRepoHash } : {}),
      ...(expectGlobalHash !== undefined ? { expectGlobalHash } : {}),
      ...(expectRepoPath !== undefined ? { expectRepoPath } : {}),
      ...(ctx.env ? { env: ctx.env } : {}),
    });
    if (!promoted.ok) return errorOutput("config", promoted.code, promoted.error, 2);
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

  return errorOutput(
    "config",
    "INVALID_SUBCOMMAND",
    `Unknown config subcommand "${sub}". Use: owlgate config show | set | unset | promote | path`,
    2,
  );
}
