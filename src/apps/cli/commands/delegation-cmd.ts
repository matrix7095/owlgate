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
  if (!raw || !raw.trim()) return null;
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
  } catch {
    return { kind: "manual_steps", summary: raw.trim() };
  }
  return null;
}

function findVerifiedCaseCommits(
  runGit: (gitArgs: readonly string[]) => string,
  baseSha: string,
  caseId: string,
): { readonly totalCommits: number; readonly verifiedShas: readonly string[] } {
  // Use Git's native trailer parser so quoted examples inside the commit body are never treated as trailers (F1).
  const raw = runGit(["log", "--format=%H%x00%(trailers:key=OwlGate-Decision,valueonly,separator=%x1f)%x1e", `${baseSha}..HEAD`]);
  const records = raw.split("\x1e").map((r) => r.trim()).filter(Boolean);
  const want = caseId.trim().toLowerCase();
  const verifiedShas: string[] = [];
  for (const rec of records) {
    const sep = rec.indexOf("\x00");
    if (sep <= 0) continue;
    const sha = rec.slice(0, sep).trim();
    const values = rec.slice(sep + 1).split("\x1f").map((v) => v.trim().toLowerCase()).filter(Boolean);
    if (/^[0-9a-f]{7,40}$/i.test(sha) && values.includes(want)) {
      verifiedShas.push(sha);
    }
  }
  return { totalCommits: records.length, verifiedShas };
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
      if (decision.reviewStatus === "accepted") {
        return {
          ...okOutput("decide-review", { caseId, reviewStatus: "accepted", alreadyAccepted: true, decision }),
          plainText: `Decision ${caseId} is already accepted; no action needed.\n`,
        };
      }
      const updated = store.updateDelegationDecisionReview(caseId, "accepted", nowIso);
      return {
        ...okOutput("decide-review", { caseId, reviewStatus: "accepted", decision: updated }),
        plainText: `Accepted decision ${caseId} (${decision.optionId ?? "-"}).\n`,
      };
    }

    // F1: Idempotent side-effect-free retry when already rolled back.
    if (decision.reviewStatus === "rolled_back") {
      return {
        ...okOutput("decide-review", { caseId, reviewStatus: "rolled_back", executed: false, alreadyRolledBack: true, decision }),
        plainText: `Decision ${caseId} is already rolled back; skipped duplicate Git operation.\n`,
      };
    }

    const comp = parseCompensationJson(decision.compensationJson);
    if (!comp) {
      return errorOutput("decide-review", "NO_COMPENSATION", `Decision "${caseId}" has no structured compensation record.`, 2);
    }

    const confirmManual = boolFlag(args.flags, "confirm-manual");
    const manualFallback = (
      reason: string,
      reasonCode?: string,
      reasonParams?: Readonly<Record<string, string | number>>,
    ) => {
      const codeFields = {
        ...(reasonCode ? { reasonCode } : {}),
        ...(reasonParams ? { reasonParams } : {}),
      };
      if (confirmManual) {
        const updated = store.updateDelegationDecisionReview(caseId, "rolled_back", nowIso);
        return {
          ...okOutput("decide-review", { caseId, reviewStatus: "rolled_back", executed: false, manualRequired: true, reason, ...codeFields, compensation: comp, decision: updated }),
          plainText: `Marked decision ${caseId} as manually rolled back: ${comp.command ?? comp.summary}\n`,
        };
      }
      return {
        exitCode: 3,
        output: okOutput("decide-review", {
          caseId, reviewStatus: decision.reviewStatus, executed: false, manualRequired: true, reason, ...codeFields, compensation: comp,
          nextCommand: `owlgate decide-review ${caseId} --rollback --confirm-manual`,
        }).output,
        plainText: `Compensation requires manual execution (${reason}):\n  Summary: ${comp.summary}${comp.command ? `\n  Command: ${comp.command}` : ""}\nAfter completing, run: owlgate decide-review ${caseId} --rollback --confirm-manual\n`,
      };
    };

    const trustedBaseSha = caseRec.baseSha?.trim() || null;
    const compBaseSha = comp.base_sha?.trim() || null;
    const effectiveBaseSha = trustedBaseSha ?? compBaseSha;
    if (!confirmManual && comp.kind === "git_revert" && effectiveBaseSha && /^[0-9a-f]{7,40}$/i.test(effectiveBaseSha)) {
      if (trustedBaseSha && compBaseSha && !trustedBaseSha.startsWith(compBaseSha) && !compBaseSha.startsWith(trustedBaseSha)) {
        return manualFallback(
          `Recorded base_sha (${compBaseSha.slice(0, 7)}) does not match pre-decision baseline (${trustedBaseSha.slice(0, 7)})`,
          "base_sha_mismatch",
          { recorded: compBaseSha.slice(0, 7), baseline: trustedBaseSha.slice(0, 7) },
        );
      }
      const wt = caseRec.worktreePath;
      const runGit = (gitArgs: readonly string[]) => execFileSync("git", gitArgs, { cwd: wt, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000 });

      // Verify repository identity and branch match the recorded case.
      if (caseRec.repo) {
        try {
          const curCtx = resolveRepoContext(wt);
          if (curCtx.repo !== caseRec.repo) {
            return manualFallback(
              `Current repository (${curCtx.repo}) does not match decision repository (${caseRec.repo})`,
              "repo_mismatch",
              { current: curCtx.repo, expected: caseRec.repo },
            );
          }
        } catch {
          return manualFallback(
            `Unable to verify repository ownership for worktree ${wt}`,
            "worktree_unverified",
            { worktree: wt },
          );
        }
      }
      let curBranch = "";
      try {
        curBranch = runGit(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return errorOutput("decide-review", "ROLLBACK_FAILED", `git rev-parse failed: ${msg}`, 10);
      }
      if (caseRec.branch && caseRec.branch !== "(detached)" && curBranch !== caseRec.branch) {
        return manualFallback(
          `Current branch (${curBranch || "detached"}) does not match decision branch (${caseRec.branch})`,
          "branch_mismatch",
          { current: curBranch || "detached", expected: caseRec.branch },
        );
      }

      const dirty = runGit(["status", "--porcelain"]).trim();
      if (dirty.length > 0) {
        return errorOutput("decide-review", "DIRTY_WORKTREE", `Cannot run git_revert while worktree ${wt} has uncommitted changes.`, 2);
      }
      const headSha = runGit(["rev-parse", "HEAD"]).trim();
      if (headSha === effectiveBaseSha || headSha.startsWith(effectiveBaseSha)) {
        return errorOutput("decide-review", "NOTHING_TO_REVERT", `HEAD (${headSha.slice(0, 7)}) matches pre-decision base_sha (${effectiveBaseSha.slice(0, 7)}); no delegated commits to revert.`, 2);
      }
      try {
        runGit(["merge-base", "--is-ancestor", effectiveBaseSha, "HEAD"]);
      } catch {
        return errorOutput("decide-review", "BASE_NOT_ANCESTOR", `Pre-decision base_sha ${effectiveBaseSha.slice(0, 7)} is not an ancestor of current HEAD (${headSha.slice(0, 7)}).`, 2);
      }

      // Bind automatic revert strictly to commits explicitly attributed to this decision caseId (e.g. `OwlGate-Decision: <caseId>`).
      const { totalCommits, verifiedShas } = findVerifiedCaseCommits(runGit, effectiveBaseSha, caseId);
      if (totalCommits === 0) {
        return errorOutput("decide-review", "NOTHING_TO_REVERT", `No commits found in ${effectiveBaseSha.slice(0, 7)}..HEAD.`, 2);
      }
      if (verifiedShas.length === 0) {
        return manualFallback(
          `None of the ${totalCommits} commit(s) in ${effectiveBaseSha.slice(0, 7)}..HEAD contain the attribution trailer (OwlGate-Decision: ${caseId}); refusing to blindly revert the range`,
          "missing_attribution_trailer",
          { count: totalCommits, baseSha7: effectiveBaseSha.slice(0, 7), caseId },
        );
      }

      try {
        runGit(["revert", "--no-edit", ...verifiedShas]);
      } catch (err) {
        try { runGit(["revert", "--abort"]); } catch {}
        const msg = err instanceof Error ? err.message : String(err);
        const commits = verifiedShas.map((s) => s.slice(0, 7)).join(", ");
        return manualFallback(
          `Automatic revert of attributed commit(s) (${commits}) hit a conflict and was aborted: ${msg}`,
          "revert_conflict",
          { commits, detail: msg },
        );
      }
      const updated = store.updateDelegationDecisionReview(caseId, "rolled_back", nowIso);
      return {
        ...okOutput("decide-review", { caseId, reviewStatus: "rolled_back", executed: true, revertedCommits: verifiedShas, compensation: comp, decision: updated }),
        plainText: `Executed compensation rollback for ${caseId} (reverted attributed commit(s): ${verifiedShas.map((s) => s.slice(0, 7)).join(", ")}).\n`,
      };
    }

    // Never pass LLM-authored shell commands to a shell; validate against trusted baseline + repo L2 command patterns.
    let l2Rules: ReturnType<typeof loadBundledL2Rules>;
    try {
      l2Rules = loadBundledL2Rules(caseRec.worktreePath);
    } catch (err) {
      return errorOutput("decide-review", "L2_RULES_INVALID", err instanceof Error ? err.message : String(err), 2);
    }
    if (comp.command) {
      const hit = l2Rules.command_patterns.find((r) => new RegExp(r.regex, "i").test(comp.command!));
      if (hit) {
        return errorOutput("decide-review", "L2_COMMAND_BLOCKED", `Compensation command blocked by ${hit.id}: ${hit.reason}`, 3);
      }
    }
    return manualFallback("Model-generated commands or manual steps are never executed directly in a shell", "no_direct_shell");
  } finally {
    store.close();
  }
}
