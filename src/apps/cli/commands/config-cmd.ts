import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { CliOutput } from "../../../contracts/index.js";
import { validateOwlGatePolicyOverlay } from "../../../contracts/index.js";
import { loadPolicy, POLICY_REL_PATH } from "../../../adapters/fs/policy.js";
import { resolveRepoRoot } from "../../../adapters/git/index.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

function parseScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("{") && trimmed.endsWith("}"))
  ) {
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

function mergePolicyPatch(
  baseObj: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next = structuredClone(baseObj);
  if (typeof patch["enforce"] === "boolean") {
    next["enforce"] = patch["enforce"];
  }
  if (isPlainObject(patch["roles"])) {
    const existingRoles = isPlainObject(next["roles"]) ? { ...next["roles"] } : {};
    if (Array.isArray(patch["roles"]["oracle"])) {
      existingRoles["oracle"] = structuredClone(patch["roles"]["oracle"]);
    }
    if (Array.isArray(patch["roles"]["reviewer"])) {
      existingRoles["reviewer"] = structuredClone(patch["roles"]["reviewer"]);
    }
    next["roles"] = existingRoles;
  }
  if (patch["cross_family"] !== undefined) {
    next["cross_family"] = isPlainObject(patch["cross_family"])
      ? { ...(isPlainObject(next["cross_family"]) ? next["cross_family"] : {}), ...patch["cross_family"] }
      : patch["cross_family"];
  }
  if (isPlainObject(patch["review"])) {
    const existingReview = isPlainObject(next["review"]) ? { ...next["review"] } : {};
    for (const key of [
      "reviewer_family",
      "arbitrate_after",
      "max_rounds",
      "rotate_after_rounds",
      "rotate_after_tokens",
      "timeout_minutes",
    ]) {
      if (patch["review"][key] !== undefined) {
        existingReview[key] = patch["review"][key];
      }
    }
    if (
      patch["review"]["reviewer_family"] !== undefined &&
      !(isPlainObject(patch["cross_family"]) && patch["cross_family"]["reviewer"] !== undefined)
    ) {
      const existingCf = isPlainObject(next["cross_family"]) ? next["cross_family"] : {};
      next["cross_family"] = { ...existingCf, reviewer: patch["review"]["reviewer_family"] };
      delete existingReview["reviewer_family"];
    }
    if (Object.keys(existingReview).length > 0) {
      next["review"] = existingReview;
    } else {
      delete next["review"];
    }
  }
  return next;
}

function setNestedKey(obj: Record<string, unknown>, dottedKey: string, value: unknown): void {
  const parts = dottedKey.split(".").filter(Boolean);
  if (parts.length === 0) return;
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i]!;
    const next = cur[seg];
    if (!next || typeof next !== "object" || Array.isArray(next)) {
      cur[seg] = {};
    }
    cur = cur[seg] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]!] = value;
}

export async function handleConfig(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const sub = args.positionals[1] ?? "show";
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const policyPath = join(repoRoot, POLICY_REL_PATH);

  if (sub === "path") {
    const res = okOutput("config", { path: policyPath, exists: existsSync(policyPath) });
    return { ...res, plainText: `${policyPath}\n` };
  }

  const policyOpts = ctx.env ? { env: ctx.env } : undefined;

  if (sub === "show") {
    const loaded = loadPolicy(repoRoot, policyOpts);
    if (!loaded.ok) {
      return errorOutput("config", "POLICY_CONFIG_ERROR", loaded.error, 2, `检查 ${loaded.path}`);
    }
    const res = okOutput(
      "config",
      {
        source: loaded.source,
        path: loaded.path,
        layers: loaded.layers,
        fieldSources: loaded.fieldSources,
        hashes: loaded.hashes,
        policy: loaded.policy,
      },
      loaded.warnings,
    );
    const warningLines = loaded.warnings.map((w) => `# warning: ${w}\n`).join("");
    return {
      ...res,
      plainText: `# source: ${loaded.source} (${loaded.path})\n${warningLines}${stringifyYaml(loaded.policy)}`,
    };
  }

  if (sub === "set") {
    const patchRaw = stringFlag(args.flags, "patch");
    if (patchRaw !== undefined) {
      let patchObj: unknown;
      try {
        patchObj = JSON.parse(patchRaw);
      } catch (err) {
        return errorOutput(
          "config",
          "INVALID_PATCH_JSON",
          `Invalid --patch JSON: ${err instanceof Error ? err.message : String(err)}`,
          2,
        );
      }
      if (!isPlainObject(patchObj)) {
        return errorOutput("config", "INVALID_PATCH_JSON", "--patch must be a JSON object.", 2);
      }

      const loaded = loadPolicy(repoRoot, policyOpts);
      if (!loaded.ok) {
        return errorOutput("config", "POLICY_CONFIG_ERROR", loaded.error, 2);
      }
      const baseObj = existsSync(policyPath)
        ? ((parseYaml(readFileSync(policyPath, "utf8")) as Record<string, unknown>) ?? {})
        : { version: 1 };

      const nextObj = mergePolicyPatch(baseObj, patchObj);
      const validated = validateOwlGatePolicyOverlay(nextObj);
      if (!validated.ok) {
        const detail = validated.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
        return errorOutput(
          "config",
          "INVALID_POLICY_VALUE",
          `Applying --patch produces invalid policy.yaml: ${detail}`,
          2,
        );
      }
      const nextYaml = stringifyYaml(nextObj);
      const mergedCheck = loadPolicy(repoRoot, {
        ...policyOpts,
        repoPolicyOverride: { raw: nextYaml, path: policyPath },
      });
      if (!mergedCheck.ok) {
        return errorOutput(
          "config",
          "INVALID_POLICY_VALUE",
          `Applying --patch produces invalid policy.yaml: ${mergedCheck.error}`,
          2,
        );
      }

      mkdirSync(dirname(policyPath), { recursive: true });
      writeFileSync(policyPath, nextYaml, "utf8");
      const res = okOutput("config", {
        updated: true,
        path: policyPath,
        policy: mergedCheck.policy,
      });
      return { ...res, plainText: `Updated ${policyPath}\n` };
    }

    const key = args.positionals[2]?.trim();
    const rawVal = args.positionals[3];
    if (!key || rawVal === undefined) {
      return errorOutput(
        "config",
        "INVALID_USAGE",
        "Usage: owlgate config set <key> <value> | owlgate config set --patch '<json>'",
        2,
      );
    }

    const loaded = loadPolicy(repoRoot, policyOpts);
    if (!loaded.ok) {
      return errorOutput("config", "POLICY_CONFIG_ERROR", loaded.error, 2);
    }
    const baseObj = existsSync(policyPath)
      ? ((parseYaml(readFileSync(policyPath, "utf8")) as Record<string, unknown>) ?? {})
      : { version: 1 };

    const parsedVal = parseScalar(rawVal);
    const nextObj = structuredClone(baseObj);
    if (key === "review.reviewer_family") {
      setNestedKey(nextObj, "cross_family.reviewer", parsedVal);
      if (isPlainObject(nextObj["review"])) delete nextObj["review"]["reviewer_family"];
    } else {
      setNestedKey(nextObj, key, parsedVal);
    }

    const validated = validateOwlGatePolicyOverlay(nextObj);
    if (!validated.ok) {
      const detail = validated.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
      return errorOutput(
        "config",
        "INVALID_POLICY_VALUE",
        `Updating "${key}" produces invalid policy.yaml: ${detail}`,
        2,
      );
    }
    const nextYaml = stringifyYaml(nextObj);
    const mergedCheck = loadPolicy(repoRoot, {
      ...policyOpts,
      repoPolicyOverride: { raw: nextYaml, path: policyPath },
    });
    if (!mergedCheck.ok) {
      return errorOutput(
        "config",
        "INVALID_POLICY_VALUE",
        `Updating "${key}" produces invalid policy.yaml: ${mergedCheck.error}`,
        2,
      );
    }

    mkdirSync(dirname(policyPath), { recursive: true });
    writeFileSync(policyPath, nextYaml, "utf8");
    const res = okOutput("config", {
      updated: true,
      path: policyPath,
      key,
      value: parsedVal,
      policy: mergedCheck.policy,
    });
    return { ...res, plainText: `Updated ${key} in ${policyPath}\n` };
  }

  return errorOutput(
    "config",
    "INVALID_SUBCOMMAND",
    `Unknown config subcommand "${sub}". Use: owlgate config show | set <key> <value> | path`,
    2,
  );
}
