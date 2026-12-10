import { execFileSync } from "node:child_process";
import type { CliOutput, OracleCompensation, OwlGatePolicy } from "../../../contracts/index.js";
import { loadBundledL2Rules, loadPolicy } from "../../../adapters/fs/policy.js";
import { runDelegationScriptProbe } from "../../../adapters/probe/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { resolveDelegationConfig } from "../../../kernel/delegation.js";
import {
  grantBoundedDelegationLease, revokeBoundedDelegationLeases, syncAndResolveDelegation,
} from "../../shared/delegation-state.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { resolveRepoContext } from "./review-helpers.js";

function loadPolicySafe(cwd: string, env?: NodeJS.ProcessEnv): { readonly policy: OwlGatePolicy; readonly repo: string | null; readonly repoRoot: string | null } {
  let repoRoot: string | null = null, repo: string | null = null;
  try {
    const r = resolveRepoContext(cwd);
    repoRoot = r.repoRoot; repo = r.repo;
  } catch {}
  const loaded = repoRoot
    ? loadPolicy(repoRoot, env ? { env } : undefined)
    : loadPolicy(cwd, { ...(env ? { env } : {}), repoPolicyOverride: null });
  const fallback: OwlGatePolicy = {
    version: 1,
    roles: { oracle: [], reviewer: [] },
    rules: [{ default: true, then: { action: "review" } }],
  };
  return { policy: loaded.ok ? loaded.policy : fallback, repo, repoRoot };
}

export async function handleV1Presence(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const rawSub = args.positionals[1] === "set" ? args.positionals[2] : args.positionals[1];
  const sub = rawSub?.trim().toLowerCase() || "status";
  const repoRootFlag = stringFlag(args.flags, "repo-root");
  const { policy, repo } = loadPolicySafe(repoRootFlag ?? ctx.cwd, ctx.env);

  if (sub === "test-script") {
    const cfg = resolveDelegationConfig(policy);
    const scriptPath = stringFlag(args.flags, "script")?.trim() || cfg.script;
    if (!scriptPath) {
      return errorOutput("presence", "NO_SCRIPT_CONFIGURED", "No delegation.script configured (pass `--script <path>` or set `delegation.script` in global policy).", 2);
    }
    const probe = await runDelegationScriptProbe({
      script: scriptPath,
      timezone: cfg.quiet_window?.timezone ?? "Asia/Shanghai",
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

    if (sub === "online" || sub === "revoke") {
      const repoOnly = boolFlag(args.flags, "repo");
      const { revoked } = revokeBoundedDelegationLeases(store, repoOnly ? repo : null);
      return {
        ...okOutput("presence", { presence: "online", revoked }),
        plainText: `presence=online (revoked ${revoked} lease(s))\n`,
      };
    }

    if (sub === "resting") {
      const repoFlag = boolFlag(args.flags, "repo");
      const globalFlag = boolFlag(args.flags, "global");
      const scopeType = repoFlag && !globalFlag ? "repo" : "global";
      const forDuration = stringFlag(args.flags, "for");
      const untilClock = stringFlag(args.flags, "until");
      const maxRaw = stringFlag(args.flags, "max-decisions");
      const maxDecisions = maxRaw ? Number.parseInt(maxRaw, 10) : undefined;
      const granted = grantBoundedDelegationLease({
        store,
        policy,
        scopeType,
        repo,
        ...(forDuration ? { forDuration } : {}),
        ...(untilClock ? { untilClock } : {}),
        ...(maxDecisions !== undefined ? { maxDecisions } : {}),
      });
      if (!granted.ok) return errorOutput("presence", "INVALID_LEASE_ARGS", granted.error, 2);
      return {
        ...okOutput("presence", { presence: "resting", lease: granted.lease }),
        plainText: `presence=resting | lease=${granted.lease.leaseId} (${granted.lease.scopeType}, max=${granted.lease.maxDecisions}, expires=${granted.lease.expiresAt})\n`,
      };
    }

    return errorOutput("presence", "INVALID_PRESENCE", "Usage: owlgate presence [status|online|revoke|resting [--for 8h|--until HH:MM] [--repo|--global] [--max-decisions N]|test-script]", 2);
  } finally {
    store.close();
  }
}

function parseCompensationJson(raw: string | null): OracleCompensation | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<OracleCompensation>;
    if (p && typeof p === "object" && (p.kind === "git_revert" || p.kind === "command" || p.kind === "manual_steps") && typeof p.summary === "string") {
      return {
        kind: p.kind,
        summary: p.summary,
        ...(typeof p.base_sha === "string" ? { base_sha: p.base_sha } : {}),
        ...(typeof p.command === "string" ? { command: p.command } : {}),
      };
    }
  } catch {}
  return null;
}

export function handleDecideReview(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string } {
  const caseId = args.positionals[1]?.trim();
  const accept = boolFlag(args.flags, "accept");
  const rollback = boolFlag(args.flags, "rollback");
  if (!caseId || (accept === rollback)) {
    return errorOutput("decide-review", "INVALID_ARGS", "Usage: owlgate decide-review <case_id> --accept | --rollback", 2);
  }

  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  try {
    const decision = store.getDelegationDecision(caseId);
    const caseRec = store.getCase(caseId);
    if (!decision || !caseRec) {
      return errorOutput("decide-review", "DECISION_NOT_FOUND", `Delegated decision "${caseId}" not found.`, 2);
    }
    const nowIso = new Date().toISOString();
    if (accept) {
      const updated = store.updateDelegationDecisionReview(caseId, "accepted", nowIso);
      return {
        ...okOutput("decide-review", { caseId, reviewStatus: "accepted", decision: updated }),
        plainText: `已确认采纳决策 ${caseId}（${decision.optionId ?? "-"}）。\n`,
      };
    }

    const comp = parseCompensationJson(decision.compensationJson);
    if (!comp) {
      return errorOutput("decide-review", "NO_COMPENSATION", `Decision "${caseId}" has no structured compensation record.`, 2);
    }

    if (comp.kind === "git_revert" && comp.base_sha && /^[0-9a-f]{7,40}$/i.test(comp.base_sha.trim())) {
      const baseSha = comp.base_sha.trim();
      const wt = caseRec.worktreePath;
      const runGit = (gitArgs: readonly string[]) => execFileSync("git", gitArgs, { cwd: wt, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000 });
      try {
        const dirty = runGit(["status", "--porcelain"]).trim();
        if (dirty.length > 0) {
          return errorOutput("decide-review", "DIRTY_WORKTREE", `Cannot run git_revert while worktree ${wt} has uncommitted changes.`, 2);
        }
        const headSha = runGit(["rev-parse", "HEAD"]).trim();
        if (headSha === baseSha || headSha.startsWith(baseSha)) {
          return errorOutput("decide-review", "NOTHING_TO_REVERT", `HEAD (${headSha.slice(0, 7)}) matches pre-decision base_sha (${baseSha.slice(0, 7)}); no delegated commits to revert.`, 2);
        }
        try {
          runGit(["merge-base", "--is-ancestor", baseSha, "HEAD"]);
        } catch {
          return errorOutput("decide-review", "BASE_NOT_ANCESTOR", `Pre-decision base_sha ${baseSha.slice(0, 7)} is not an ancestor of current HEAD (${headSha.slice(0, 7)}).`, 2);
        }
        runGit(["revert", "--no-edit", `${baseSha}..HEAD`]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return errorOutput("decide-review", "ROLLBACK_FAILED", `git revert ${baseSha.slice(0, 7)}..HEAD failed: ${msg}`, 10);
      }
      const updated = store.updateDelegationDecisionReview(caseId, "rolled_back", nowIso);
      return {
        ...okOutput("decide-review", { caseId, reviewStatus: "rolled_back", executed: true, compensation: comp, decision: updated }),
        plainText: `已执行补偿回滚 ${caseId}（git revert ${baseSha.slice(0, 7)}..HEAD）。\n`,
      };
    }

    // Never pass LLM-authored shell commands to a shell; validate against L2 command patterns and surface for explicit operator execution.
    const l2Rules = loadBundledL2Rules(caseRec.worktreePath);
    if (comp.command) {
      const hit = l2Rules.command_patterns.find((r) => new RegExp(r.regex, "i").test(comp.command!));
      if (hit) {
        return errorOutput("decide-review", "L2_COMMAND_BLOCKED", `Compensation command blocked by ${hit.id}: ${hit.reason}`, 3);
      }
    }
    if (boolFlag(args.flags, "confirm-manual")) {
      const updated = store.updateDelegationDecisionReview(caseId, "rolled_back", nowIso);
      return {
        ...okOutput("decide-review", { caseId, reviewStatus: "rolled_back", executed: false, manualRequired: true, compensation: comp, decision: updated }),
        plainText: `已标记为人工回滚 ${caseId}：${comp.command ?? comp.summary}\n`,
      };
    }
    return {
      exitCode: 3,
      output: okOutput("decide-review", {
        caseId, reviewStatus: decision.reviewStatus, executed: false, manualRequired: true, compensation: comp,
        nextCommand: `owlgate decide-review ${caseId} --rollback --confirm-manual`,
      }).output,
      plainText: `该补偿动作需人工执行（不直接通过 shell 执行模型生成命令）：\n  摘要：${comp.summary}${comp.command ? `\n  参考命令：${comp.command}` : ""}\n完成后运行：owlgate decide-review ${caseId} --rollback --confirm-manual\n`,
    };
  } finally {
    store.close();
  }
}
