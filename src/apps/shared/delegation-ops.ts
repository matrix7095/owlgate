import { execFileSync } from "node:child_process";
import type { OracleCompensation } from "../../contracts/index.js";
import { loadBundledL2Rules } from "../../adapters/fs/policy.js";
import { parseRepoSlugFromUrl, resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot } from "../../adapters/git/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import { isPlainObject } from "../../kernel/utils.js";

export interface ExecuteDecideReviewInput {
  readonly caseId: string;
  readonly accept: boolean;
  readonly rollback: boolean;
  readonly confirmManual?: boolean;
  readonly v1DbPath?: string;
}

export type ExecuteDecideReviewResult =
  | {
      readonly ok: true;
      readonly exitCode: 0 | 3;
      readonly data: Record<string, unknown>;
      readonly plainText: string;
    }
  | {
      readonly ok: false;
      readonly exitCode: number;
      readonly code: string;
      readonly message: string;
      readonly nextCommand?: string;
    };

function resolveWorktreeRepoSlug(dir: string): string {
  const root = resolveRepoRoot(dir);
  return parseRepoSlugFromUrl(resolveOriginUrl(root), resolvePrimaryRepoName(root));
}

function parseCompensationJson(raw: string | null): OracleCompensation | null {
  if (!raw || !raw.trim()) return null;
  try {
    const p: unknown = JSON.parse(raw);
    if (isPlainObject(p) && (p["kind"] === "git_revert" || p["kind"] === "command" || p["kind"] === "manual_steps") && typeof p["summary"] === "string") {
      return {
        kind: p["kind"],
        summary: p["summary"],
        ...(typeof p["base_sha"] === "string" ? { base_sha: p["base_sha"] } : {}),
        ...(typeof p["command"] === "string" ? { command: p["command"] } : {}),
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

export function executeDecideReview(input: ExecuteDecideReviewInput): ExecuteDecideReviewResult {
  const caseId = input.caseId.trim();
  const { accept, rollback } = input;
  if (!caseId || (accept === rollback)) {
    return {
      ok: false,
      code: "INVALID_ARGS",
      message: "Usage: owlgate decide-review <case_id> --accept | --rollback",
      exitCode: 2,
      nextCommand: "owlgate report",
    };
  }

  const store = new SqliteV1Store(input.v1DbPath ?? defaultV1DbPath());
  try {
    const decision = store.getDelegationDecision(caseId);
    const caseRec = store.getCase(caseId);
    if (!decision || !caseRec) {
      return {
        ok: false,
        code: "DECISION_NOT_FOUND",
        message: `Delegated decision "${caseId}" not found.`,
        exitCode: 2,
        nextCommand: "owlgate report",
      };
    }
    const nowIso = new Date().toISOString();
    if (accept) {
      if (decision.reviewStatus === "accepted") {
        return {
          ok: true,
          exitCode: 0,
          data: { caseId, reviewStatus: "accepted", alreadyAccepted: true, decision },
          plainText: `Decision ${caseId} is already accepted; no action needed.\n`,
        };
      }
      const updated = store.updateDelegationDecisionReview(caseId, "accepted", nowIso);
      return {
        ok: true,
        exitCode: 0,
        data: { caseId, reviewStatus: "accepted", decision: updated },
        plainText: `Accepted decision ${caseId} (${decision.optionId ?? "-"}).\n`,
      };
    }

    if (decision.reviewStatus === "rolled_back") {
      return {
        ok: true,
        exitCode: 0,
        data: { caseId, reviewStatus: "rolled_back", executed: false, alreadyRolledBack: true, decision },
        plainText: `Decision ${caseId} is already rolled back; skipped duplicate Git operation.\n`,
      };
    }

    const comp = parseCompensationJson(decision.compensationJson);
    if (!comp) {
      return {
        ok: false,
        code: "NO_COMPENSATION",
        message: `Decision "${caseId}" has no structured compensation record.`,
        exitCode: 2,
      };
    }

    const confirmManual = Boolean(input.confirmManual);
    const manualFallback = (
      reason: string,
      reasonCode?: string,
      reasonParams?: Readonly<Record<string, string | number>>,
    ): ExecuteDecideReviewResult => {
      const codeFields = {
        ...(reasonCode ? { reasonCode } : {}),
        ...(reasonParams ? { reasonParams } : {}),
      };
      if (confirmManual) {
        const updated = store.updateDelegationDecisionReview(caseId, "rolled_back", nowIso);
        return {
          ok: true,
          exitCode: 0,
          data: { caseId, reviewStatus: "rolled_back", executed: false, manualRequired: true, reason, ...codeFields, compensation: comp, decision: updated },
          plainText: `Marked decision ${caseId} as manually rolled back: ${comp.command ?? comp.summary}\n`,
        };
      }
      return {
        ok: true,
        exitCode: 3,
        data: {
          caseId, reviewStatus: decision.reviewStatus, executed: false, manualRequired: true, reason, ...codeFields, compensation: comp,
          nextCommand: `owlgate decide-review ${caseId} --rollback --confirm-manual`,
        },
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

      if (caseRec.repo) {
        try {
          const curRepo = resolveWorktreeRepoSlug(wt);
          if (curRepo !== caseRec.repo) {
            return manualFallback(
              `Current repository (${curRepo}) does not match decision repository (${caseRec.repo})`,
              "repo_mismatch",
              { current: curRepo, expected: caseRec.repo },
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
        return { ok: false, code: "ROLLBACK_FAILED", message: `git rev-parse failed: ${msg}`, exitCode: 10 };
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
        return { ok: false, code: "DIRTY_WORKTREE", message: `Cannot run git_revert while worktree ${wt} has uncommitted changes.`, exitCode: 2, nextCommand: "git status" };
      }
      const headSha = runGit(["rev-parse", "HEAD"]).trim();
      if (headSha === effectiveBaseSha || headSha.startsWith(effectiveBaseSha)) {
        return { ok: false, code: "NOTHING_TO_REVERT", message: `HEAD (${headSha.slice(0, 7)}) matches pre-decision base_sha (${effectiveBaseSha.slice(0, 7)}); no delegated commits to revert.`, exitCode: 2 };
      }
      try {
        runGit(["merge-base", "--is-ancestor", effectiveBaseSha, "HEAD"]);
      } catch {
        return { ok: false, code: "BASE_NOT_ANCESTOR", message: `Pre-decision base_sha ${effectiveBaseSha.slice(0, 7)} is not an ancestor of current HEAD (${headSha.slice(0, 7)}).`, exitCode: 2 };
      }

      const { totalCommits, verifiedShas } = findVerifiedCaseCommits(runGit, effectiveBaseSha, caseId);
      if (totalCommits === 0) {
        return { ok: false, code: "NOTHING_TO_REVERT", message: `No commits found in ${effectiveBaseSha.slice(0, 7)}..HEAD.`, exitCode: 2 };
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
        ok: true,
        exitCode: 0,
        data: { caseId, reviewStatus: "rolled_back", executed: true, revertedCommits: verifiedShas, compensation: comp, decision: updated },
        plainText: `Executed compensation rollback for ${caseId} (reverted attributed commit(s): ${verifiedShas.map((s) => s.slice(0, 7)).join(", ")}).\n`,
      };
    }

    let l2Rules: ReturnType<typeof loadBundledL2Rules>;
    try {
      l2Rules = loadBundledL2Rules(caseRec.worktreePath);
    } catch (err) {
      return { ok: false, code: "L2_RULES_INVALID", message: err instanceof Error ? err.message : String(err), exitCode: 2 };
    }
    if (comp.command) {
      const hit = l2Rules.command_patterns.find((r) => new RegExp(r.regex, "i").test(comp.command!));
      if (hit) {
        return { ok: false, code: "L2_COMMAND_BLOCKED", message: `Compensation command blocked by ${hit.id}: ${hit.reason}`, exitCode: 3 };
      }
    }
    return manualFallback("Model-generated commands or manual steps are never executed directly in a shell", "no_direct_shell");
  } finally {
    store.close();
  }
}
