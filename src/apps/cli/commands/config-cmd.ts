import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { CliOutput } from "../../../contracts/index.js";
import { validateOwlGatePolicy } from "../../../contracts/index.js";
import { loadPolicy, POLICY_REL_PATH } from "../../../adapters/fs/policy.js";
import { resolveRepoRoot } from "../../../adapters/git/index.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

function parseScalar(raw: string): unknown {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  return raw;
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

  if (sub === "show") {
    const loaded = loadPolicy(repoRoot);
    if (!loaded.ok) {
      return errorOutput("config", "POLICY_CONFIG_ERROR", loaded.error, 2, `检查 ${loaded.path}`);
    }
    const res = okOutput("config", {
      source: loaded.source,
      path: loaded.path,
      policy: loaded.policy,
    });
    return {
      ...res,
      plainText: `# source: ${loaded.source} (${loaded.path})\n${stringifyYaml(loaded.policy)}`,
    };
  }

  if (sub === "set") {
    const key = args.positionals[2]?.trim();
    const rawVal = args.positionals[3];
    if (!key || rawVal === undefined) {
      return errorOutput(
        "config",
        "INVALID_USAGE",
        "Usage: owlgate config set <key> <value>  (e.g. `owlgate config set enforce false` or `owlgate config set review.reviewer_family require_cross`)",
        2,
      );
    }

    const loaded = loadPolicy(repoRoot);
    if (!loaded.ok) {
      return errorOutput("config", "POLICY_CONFIG_ERROR", loaded.error, 2);
    }
    const baseObj = existsSync(policyPath)
      ? ((parseYaml(readFileSync(policyPath, "utf8")) as Record<string, unknown>) ?? {})
      : (structuredClone(loaded.policy) as unknown as Record<string, unknown>);

    const nextObj = structuredClone(baseObj);
    setNestedKey(nextObj, key, parseScalar(rawVal));

    const validated = validateOwlGatePolicy(nextObj);
    if (!validated.ok) {
      const detail = validated.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
      return errorOutput(
        "config",
        "INVALID_POLICY_VALUE",
        `Updating "${key}" produces invalid policy.yaml: ${detail}`,
        2,
      );
    }

    mkdirSync(dirname(policyPath), { recursive: true });
    writeFileSync(policyPath, stringifyYaml(nextObj), "utf8");
    const res = okOutput("config", {
      updated: true,
      path: policyPath,
      key,
      value: parseScalar(rawVal),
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
