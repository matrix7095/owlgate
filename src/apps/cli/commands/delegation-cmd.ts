import type { CliOutput, OwlGatePolicy } from "../../../contracts/index.js";
import { loadPolicy } from "../../../adapters/fs/policy.js";
import { runDelegationScriptProbe } from "../../../adapters/probe/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { DEFAULT_DELEGATION_TIMEZONE, parseQuietWindowRange, resolveDelegationConfig } from "../../../kernel/delegation.js";
import { executeDecideReview } from "../../shared/delegation-ops.js";
import {
  DEFAULT_EMPTY_POLICY, grantBoundedDelegationLease, returnOnlineDelegation,
  revokeBoundedDelegationLeases, syncAndResolveDelegation,
} from "../../shared/delegation-state.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { intFlag } from "../text-format.js";
import { resolveRepoContext } from "./review-helpers.js";

function loadPolicySafe(cwd: string, env?: NodeJS.ProcessEnv): {
  readonly policy: OwlGatePolicy;
  readonly globalPolicy: OwlGatePolicy;
  readonly policyError: string | null;
  readonly globalPolicyError: string | null;
  readonly repo: string | null;
  readonly repoRoot: string | null;
} {
  let repoRoot: string | null = null, repo: string | null = null;
  try {
    const r = resolveRepoContext(cwd);
    repoRoot = r.repoRoot; repo = r.repo;
  } catch {}
  const loadedGlobal = loadPolicy(cwd, { ...(env ? { env } : {}), repoPolicyOverride: null });
  const loaded = repoRoot
    ? loadPolicy(repoRoot, env ? { env } : undefined)
    : loadedGlobal;
  return {
    policy: loaded.ok ? loaded.policy : DEFAULT_EMPTY_POLICY,
    globalPolicy: loadedGlobal.ok ? loadedGlobal.policy : DEFAULT_EMPTY_POLICY,
    policyError: loaded.ok ? null : loaded.error,
    globalPolicyError: loadedGlobal.ok ? null : loadedGlobal.error,
    repo,
    repoRoot,
  };
}

export async function handleV1Presence(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const sub = args.positionals[1]?.trim().toLowerCase() || "status";
  const repoRootFlag = stringFlag(args.flags, "repo-root");
  const { policy, globalPolicy, policyError, globalPolicyError, repo } = loadPolicySafe(repoRootFlag ?? ctx.cwd, ctx.env);

  if (sub === "test-script") {
    const cfg = resolveDelegationConfig(policy);
    const scriptPath = stringFlag(args.flags, "script")?.trim() || cfg.script;
    if (!scriptPath) {
      return errorOutput("presence", "NO_SCRIPT_CONFIGURED", "No delegation.script configured (pass `--script <path>` or set `delegation.script` in global policy).", 2, "owlgate config show");
    }
    const timezoneFlag = stringFlag(args.flags, "timezone")?.trim();
    const effectiveTz = timezoneFlag || cfg.quiet_window?.timezone || DEFAULT_DELEGATION_TIMEZONE;
    let effectiveQuietWindow = cfg.quiet_window;
    if (args.flags.has("quiet-window")) {
      const rawQw = stringFlag(args.flags, "quiet-window")?.trim() ?? "";
      if (!rawQw) {
        return errorOutput("presence", "INVALID_QUIET_WINDOW", "Expected a quiet window value (HH:MM-HH:MM or none) after --quiet-window.", 2, "owlgate presence test-script --help");
      }
      if (/^(none|off)$/i.test(rawQw)) {
        effectiveQuietWindow = null;
      } else {
        const parsedRange = parseQuietWindowRange(rawQw);
        if (!parsedRange) {
          return errorOutput("presence", "INVALID_QUIET_WINDOW", `Invalid --quiet-window "${rawQw}" (expected HH:MM-HH:MM with distinct start/end, or none).`, 2, "owlgate presence test-script --help");
        }
        effectiveQuietWindow = { ...parsedRange, timezone: effectiveTz };
      }
    }
    const probe = await runDelegationScriptProbe({
      script: scriptPath,
      timezone: effectiveTz,
      quietWindow: effectiveQuietWindow,
      repo,
      bypassCache: true,
      ...(ctx.env ? { env: ctx.env } : {}),
    });
    const plain = probe.ok
      ? `OK (${probe.durationMs ?? 0}ms): state=${probe.state}${probe.reason ? ` (${probe.reason})` : ""}\n`
      : `FAIL (${probe.durationMs ?? 0}ms): ${probe.error ?? "unknown error"}\n`;
    return {
      exitCode: probe.ok ? 0 : 1,
      output: okOutput("presence", { script: scriptPath, ...probe }).output,
      plainText: plain,
    };
  }

  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  try {
    if (sub === "show" || sub === "status") {
      const state = await syncAndResolveDelegation({
        store, policy, repo, ...(ctx.env ? { env: ctx.env } : {}),
      });
      const leaseNote = state.activeLease
        ? ` | lease=${state.activeLease.leaseId} (${state.activeLease.usedDecisions}/${state.activeLease.maxDecisions}, expires ${state.activeLease.expiresAt})`
        : "";
      return {
        ...okOutput("presence", { ...state }),
        plainText: `presence=${state.presence} | route=${state.route}${leaseNote}\n${state.reason}\n`,
      };
    }

    if (sub === "online") {
      const repoOnly = boolFlag(args.flags, "repo");
      const forDuration = stringFlag(args.flags, "for");
      const untilClock = stringFlag(args.flags, "until");
      const res = await returnOnlineDelegation({
        store,
        policy: repoOnly ? policy : globalPolicy,
        repo,
        repoOnly,
        ...(forDuration ? { forDuration } : {}),
        ...(untilClock ? { untilClock } : {}),
        ...(ctx.env ? { env: ctx.env } : {}),
      });
      if (!res.ok) return errorOutput("presence", "INVALID_LEASE_ARGS", res.error, 2, "owlgate presence --help");
      const overrideNote = res.overrideExpiresAt ? `; online override until ${res.overrideExpiresAt}` : "";
      return {
        ...okOutput("presence", {
          ...res.state,
          revoked: res.revoked,
          ...(res.overrideExpiresAt ? { overrideExpiresAt: res.overrideExpiresAt } : {}),
        }),
        plainText: `presence=${res.state.presence} | route=${res.state.route} (revoked ${res.revoked} lease(s)${overrideNote})\n`,
      };
    }

    if (sub === "revoke") {
      const repoOnly = boolFlag(args.flags, "repo");
      if (repoOnly && !repo) {
        return errorOutput("presence", "INVALID_LEASE_ARGS", "Repo scope requires an active repository.", 2, "owlgate presence --help");
      }
      const { revoked } = revokeBoundedDelegationLeases(store, repoOnly ? repo : null);
      const state = await syncAndResolveDelegation({
        store, policy, repo, ...(ctx.env ? { env: ctx.env } : {}),
      });
      const hint = state.presence === "resting" && (state.route === "quiet_window" || state.route === "script_resting")
        ? "; run `owlgate presence online` to override"
        : "";
      return {
        ...okOutput("presence", { ...state, revoked }),
        plainText: `presence=${state.presence} | route=${state.route} (revoked ${revoked} lease(s)${hint})\n`,
      };
    }

    if (sub === "resting") {
      const repoFlag = boolFlag(args.flags, "repo");
      const globalFlag = boolFlag(args.flags, "global");
      const scopeType = repoFlag && !globalFlag ? "repo" : "global";
      const targetPolicyError = scopeType === "repo" ? policyError : globalPolicyError;
      if (targetPolicyError) {
        return errorOutput("presence", "POLICY_CONFIG_ERROR", targetPolicyError, 2, "owlgate config show");
      }
      const forDuration = stringFlag(args.flags, "for");
      const untilClock = stringFlag(args.flags, "until");
      const parsedMax = intFlag(args.flags, "max-decisions", { min: 1 });
      if (!parsedMax.ok) {
        return errorOutput("presence", "INVALID_LEASE_ARGS", parsedMax.message, 2, "owlgate presence --help");
      }
      const maxDecisions = parsedMax.value;
      const granted = grantBoundedDelegationLease({
        store,
        policy: scopeType === "repo" ? policy : globalPolicy,
        scopeType,
        repo,
        ...(forDuration ? { forDuration } : {}),
        ...(untilClock ? { untilClock } : {}),
        ...(maxDecisions !== undefined ? { maxDecisions } : {}),
      });
      if (!granted.ok) return errorOutput("presence", "INVALID_LEASE_ARGS", granted.error, 2, "owlgate presence --help");
      return {
        ...okOutput("presence", { presence: "resting", lease: granted.lease }),
        plainText: `presence=resting | lease=${granted.lease.leaseId} (${granted.lease.scopeType}, max=${granted.lease.maxDecisions}, expires=${granted.lease.expiresAt})\n`,
      };
    }

    return errorOutput("presence", "INVALID_PRESENCE", "Usage: owlgate presence [status|online|revoke|resting [--for 8h|--until HH:MM] [--repo|--global] [--max-decisions N]|test-script]", 2, "owlgate presence status");
  } finally {
    store.close();
  }
}

export function handleDecideReview(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string } {
  const res = executeDecideReview({
    caseId: args.positionals[1]?.trim() ?? "",
    accept: boolFlag(args.flags, "accept"),
    rollback: boolFlag(args.flags, "rollback"),
    confirmManual: boolFlag(args.flags, "confirm-manual"),
    ...(ctx.v1DbPath ? { v1DbPath: ctx.v1DbPath } : {}),
  });
  if (!res.ok) {
    return errorOutput("decide-review", res.code, res.message, res.exitCode, res.nextCommand);
  }
  return {
    exitCode: res.exitCode,
    output: okOutput("decide-review", res.data).output,
    plainText: res.plainText,
  };
}
