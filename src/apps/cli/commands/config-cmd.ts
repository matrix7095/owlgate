import { existsSync } from "node:fs";
import { join } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import type { CliOutput } from "../../../contracts/index.js";
import {
  computePolicyFileHash,
  loadPolicy,
  parsePolicyOverlayFile,
  POLICY_REL_PATH,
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
import { canInitiateGate } from "../../../kernel/review-loop.js";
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
  const repoRootHint = stringFlag(args.flags, "repo-root") ?? ctx.cwd;
  const globalPolicyPath = resolveGlobalPolicyPath(ctx.env);
  const loadOpts = ctx.env ? { env: ctx.env } : undefined;
  const resolveRequiredRepoRoot = (): string => resolveRepoRoot(repoRootHint);

  if (sub === "path") {
    const scope = parseWritableScope(stringFlag(args.flags, "scope"), "repo");
    if (!scope) {
      return errorOutput("config", "INVALID_SCOPE", 'Invalid --scope. Expected "repo" or "global".', 2);
    }
    if (scope === "global" && !globalPolicyPath) {
      return errorOutput("config", "POLICY_CONFIG_ERROR", "Unable to resolve global policy path (no HOME, XDG_CONFIG_HOME, APPDATA, or OWLGATE_GLOBAL_POLICY_PATH set).", 2);
    }
    const targetPath =
      scope === "global" ? globalPolicyPath! : join(resolveRequiredRepoRoot(), POLICY_REL_PATH);
    const res = okOutput("config", { scope, path: targetPath, exists: existsSync(targetPath) });
    return { ...res, plainText: `${targetPath}\n` };
  }

  if (sub === "show") {
    const scope = stringFlag(args.flags, "scope") ?? "effective";
    if (scope !== "effective" && scope !== "global" && scope !== "repo") {
      return errorOutput("config", "INVALID_SCOPE", `Invalid --scope "${scope}". Expected: effective | global | repo.`, 2);
    }
    const resolvedRepoRoot = scope === "repo" ? resolveRequiredRepoRoot() : tryResolveRepoRoot(repoRootHint);
    const repoPolicyPath = resolvedRepoRoot ? join(resolvedRepoRoot, POLICY_REL_PATH) : null;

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
    const gateCheck = canInitiateGate(ctx.env ?? process.env);
    if (!gateCheck.allowed) {
      return errorOutput("config", "RECURSIVE_GATE_BLOCKED", gateCheck.reason, 2);
    }
  }

  if (sub === "set") {
    const scope = parseWritableScope(stringFlag(args.flags, "scope"), "repo");
    if (!scope) {
      return errorOutput("config", "INVALID_SCOPE", 'Invalid --scope. Expected "global" or "repo".', 2);
    }
    const repoRoot = scope === "repo" ? resolveRequiredRepoRoot() : null;
    const expectHash = stringFlag(args.flags, "expect-hash");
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
        ...(ctx.env ? { env: ctx.env } : {}),
      });
      if (!written.ok) return errorOutput("config", written.code, written.error, 2);
      const res = okOutput("config", { updated: true, scope, path: written.path, hash: written.hash, policy: written.policy }, written.warnings);
      return { ...res, plainText: `Updated ${written.path}\n` };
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
      ...(ctx.env ? { env: ctx.env } : {}),
    });
    if (!written.ok) return errorOutput("config", written.code, written.error, 2);
    const res = okOutput("config", { updated: true, scope, path: written.path, hash: written.hash, key, value: parsedVal, policy: written.policy }, written.warnings);
    return { ...res, plainText: `Updated ${key} in ${written.path}\n` };
  }

  if (sub === "unset") {
    const scope = parseWritableScope(stringFlag(args.flags, "scope"), "repo");
    if (!scope) {
      return errorOutput("config", "INVALID_SCOPE", 'Invalid --scope. Expected "global" or "repo".', 2);
    }
    const keys = args.positionals.slice(2).map((k) => k.trim()).filter(Boolean);
    if (keys.length === 0) {
      return errorOutput("config", "INVALID_USAGE", "Usage: owlgate config unset --scope repo|global [--expect-hash <sha256|absent>] <key...>", 2);
    }
    const repoRoot = scope === "repo" ? resolveRequiredRepoRoot() : null;
    const expectHash = stringFlag(args.flags, "expect-hash");
    const written = unsetPolicyKeys({
      repoRoot,
      scope,
      keys,
      ...(expectHash !== undefined ? { expectHash } : {}),
      ...(ctx.env ? { env: ctx.env } : {}),
    });
    if (!written.ok) return errorOutput("config", written.code, written.error, 2);
    const res = okOutput("config", { updated: true, scope, path: written.path, hash: written.hash, unsetKeys: keys, policy: written.policy }, written.warnings);
    return { ...res, plainText: `Unset ${keys.join(", ")} in ${written.path}\n` };
  }

  if (sub === "promote") {
    const keys = args.positionals.slice(2).map((k) => k.trim()).filter(Boolean);
    if (keys.length === 0) {
      return errorOutput("config", "INVALID_USAGE", "Usage: owlgate config promote [--repo-root <p>] <key...>", 2);
    }
    const repoRoot = resolveRequiredRepoRoot();
    const expectRepoHash = stringFlag(args.flags, "expect-repo-hash") ?? stringFlag(args.flags, "expect-hash");
    const expectGlobalHash = stringFlag(args.flags, "expect-global-hash");
    const promoted = promotePolicyKeys({
      repoRoot,
      keys,
      ...(expectRepoHash !== undefined ? { expectRepoHash } : {}),
      ...(expectGlobalHash !== undefined ? { expectGlobalHash } : {}),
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
    return { ...res, plainText: `Promoted ${promoted.promotedKeys.join(", ")} to ${promoted.globalPath}\n` };
  }

  return errorOutput(
    "config",
    "INVALID_SUBCOMMAND",
    `Unknown config subcommand "${sub}". Use: owlgate config show | set | unset | promote | path`,
    2,
  );
}
