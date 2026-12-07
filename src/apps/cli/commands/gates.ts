import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { defaultLedgerPath, defaultStateDir, loadRepoConfig, resolveGateSettings } from "../../../adapters/fs/config.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import {
  computeWorktreeQuad,
  listTrackedFiles,
  parseRepoSlugFromUrl,
  resolveCurrentBranch,
  resolveOriginUrl,
  resolveRepoRoot,
} from "../../../adapters/git/index.js";
import { SqliteLedger } from "../../../adapters/sqlite/ledger.js";
import { validateVerdict, type Verdict } from "../../../contracts/index.js";
import { classifyRisk } from "../../../kernel/classify.js";
import { canInitiateGate } from "../../../kernel/events.js";
import { resolvePresence, type PresenceOverride } from "../../../kernel/presence.js";
import { boolFlag, errorOutput, okOutput, stringFlag, rejectInjectionFlags, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "./init-doctor.js";
import { loadDefaultL2Rules } from "./preflight.js";
import { persistFinalVerdict, runGateWithModelFallback, workerUsagePayload } from "./worker-runner.js";

export { handleDispute } from "./dispute.js";
export { handleSubmit } from "./submit.js";

export async function handlePlanReview(args: ParsedArgs, ctx: CliRuntimeContext, allowVerdictInjection?: boolean) {
  const injected = rejectInjectionFlags("plan-review", args, allowVerdictInjection);
  if (injected) return injected;
  const rec = canInitiateGate(process.env);
  if (!rec.allowed) return errorOutput("plan-review", "RECURSIVE_GATE_BLOCKED", rec.reason, 1);
  const planFile = stringFlag(args.flags, "plan");
  if (!planFile || !existsSync(planFile)) {
    return errorOutput("plan-review", "PLAN_NOT_FOUND", "Provide an existing --plan <file>.", 1);
  }

  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const config = loadRepoConfig(repoRoot);
  const repoSlug = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), basename(repoRoot));
  const branch = resolveCurrentBranch(repoRoot);
  const authorSession = stringFlag(args.flags, "author-session") ?? process.env["ORCA_SESSION_ID"] ?? "unknown";
  const quad = computeWorktreeQuad(repoRoot);
  const runId = `plan-${randomUUID().slice(0, 8)}`;
  const verdictFile = stringFlag(args.flags, "verdict-file");
  const planContent = verdictFile ? null : readFileSync(planFile, "utf8");
  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());

  try {
    ledger.appendEvent({
      run_id: runId,
      at: new Date().toISOString(),
      phase: "running",
      kind: "run_created",
      decision: "",
      reason: `plan-review (${basename(planFile)})`,
      evidence_ref: planFile,
      result: "dispatched",
      rollback_plan: "",
      payload: {
        repo: repoSlug,
        branch,
        base_sha: quad.head_sha,
        head_sha: quad.head_sha,
        gate: "plan-review",
        round: 1,
        author_session_id: authorSession,
      },
    });
    let planFinalized = false;
    const recordPlanFailure = (result: string, reason: string) => {
      if (planFinalized) return;
      planFinalized = true;
      ledger.appendEvent({
        run_id: runId,
        at: new Date().toISOString(),
        phase: "failed",
        kind: "failed",
        decision: "",
        reason,
        evidence_ref: planFile,
        result,
        rollback_plan: "",
        payload: { repo: repoSlug, head_sha: quad.head_sha, gate: "plan-review", planFile },
      });
    };

    try {
      let verdict: Verdict;
      let modelFamily: string | null = null;
      let usage: Record<string, unknown> = {};
      if (verdictFile) {
        const loaded = JSON.parse(readFileSync(verdictFile, "utf8")) as Record<string, unknown>;
        const checked = validateVerdict({
          ...loaded,
          schema_version: 1,
          run_id: runId,
          nonce: loaded["nonce"] ?? "local-plan",
          gate: "plan-review",
          head_sha: quad.head_sha,
        });
        if (!checked.ok) {
          const msg = checked.issues.map((i) => i.message).join("; ");
          recordPlanFailure("VERDICT_SCHEMA_INVALID", msg);
          return errorOutput("plan-review", "VERDICT_SCHEMA_INVALID", msg, 1);
        }
        verdict = checked.value;
      } else {
        const filesSummary = [...listTrackedFiles(repoRoot)].slice(0, 200).join("\n");
        const expAgent = stringFlag(args.flags, "agent");
        const expModel = stringFlag(args.flags, "model");
        const ran = await runGateWithModelFallback({
          gate: "plan-review",
          role: "planner",
          runId,
          headSha: quad.head_sha,
          cwd: repoRoot,
          allowedDecisions: ["APPROVED", "REJECTED"],
          untrustedSections: [
            { label: "plan_document", content: (planContent ?? "").slice(0, 48_000) },
            { label: "repo_file_list", content: filesSummary },
          ],
          config,
          ledger,
          authorFamily: null,
          ...(expAgent ? { explicitAgent: expAgent } : {}),
          ...(expModel ? { explicitModel: expModel } : {}),
        });
        if (!ran.ok || !ran.verdict) {
          recordPlanFailure("WORKER_FAILED", ran.error ?? "plan-review worker failed");
          return errorOutput("plan-review", "WORKER_FAILED", ran.error ?? "plan-review worker failed", 1);
        }
        verdict = ran.verdict;
        modelFamily = ran.family;
        usage = workerUsagePayload(ran);
      }

      if (verdictFile) persistFinalVerdict(runId, verdict);
      ledger.appendEvent({
        run_id: runId,
        at: new Date().toISOString(),
        phase: "completed",
        kind: "settled",
        decision: verdict.decision,
        reason: verdict.summary,
        evidence_ref: planFile,
        result: `plan_${verdict.decision.toLowerCase()}`,
        rollback_plan: "",
        payload: {
          repo: repoSlug,
          branch,
          head_sha: quad.head_sha,
          gate: "plan-review",
          decision: verdict.decision,
          planFile,
          model_family: modelFamily,
          ...usage,
          findingsCount: verdict.findings.length,
        },
      });
      planFinalized = true;
      return okOutput("plan-review", {
        runId,
        planFile,
        decision: verdict.decision,
        summary: verdict.summary,
        findings: verdict.findings,
      });
    } catch (err) {
      recordPlanFailure("UNEXPECTED_ERROR", err instanceof Error ? err.message : String(err));
      throw err;
    }
  } finally {
    ledger.close();
  }
}

export async function handleDecision(args: ParsedArgs, ctx: CliRuntimeContext, allowVerdictInjection?: boolean) {
  const injected = rejectInjectionFlags("decision", args, allowVerdictInjection);
  if (injected) return injected;
  const rec = canInitiateGate(process.env);
  if (!rec.allowed) return errorOutput("decision", "RECURSIVE_GATE_BLOCKED", rec.reason, 1);
  const question = stringFlag(args.flags, "question");
  const optionsRaw = stringFlag(args.flags, "options");
  if (!question || !optionsRaw) {
    return errorOutput("decision", "INVALID_ARGS", "Required: --question <q> --options <json>", 1);
  }
  const options = JSON.parse(optionsRaw) as Array<{ id: string; label?: string }>;
  if (!Array.isArray(options) || options.length < 2) {
    return errorOutput("decision", "INSUFFICIENT_OPTIONS", "decision requires >= 2 closed options.", 1);
  }
  const validOptionIds = new Set(options.map((o) => o.id));

  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const config = loadRepoConfig(repoRoot);
  const changedPaths = (stringFlag(args.flags, "paths") ?? "").split(",").filter(Boolean);
  const risk = classifyRisk(
    { changedPaths, commands: [], changeTypes: [] },
    loadDefaultL2Rules(repoRoot),
    new PicomatchGlobMatcher(),
  );

  if (!risk.autoDecisionAllowed) {
    return okOutput("decision", {
      decision: "ESCALATE_HUMAN",
      tier: "L2",
      reasons: risk.reasons,
      delegated: false,
    });
  }

  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
  try {
    const rawOverride = ledger.getKv("presence_override", new Date().toISOString());
    const override: PresenceOverride | null = rawOverride ? (JSON.parse(rawOverride) as PresenceOverride) : null;
    const presence = resolvePresence({
      nowMs: Date.now(),
      preset: config?.preset ?? "balanced-overnight",
      overnightWindow: resolveGateSettings(config).overnightWindow,
      timezone: config?.timezone ?? "UTC",
      manualOverride: override,
    });

    if (presence.mode === "online") {
      return okOutput("decision", {
        decision: "ask_human",
        presence,
        delegated: false,
        options: options.map((o) => o.id),
      });
    }

    const repoSlug = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), basename(repoRoot));
    const branch = resolveCurrentBranch(repoRoot);
    const authorSession = stringFlag(args.flags, "author-session") ?? process.env["ORCA_SESSION_ID"] ?? "unknown";
    const quad = computeWorktreeQuad(repoRoot);
    const runId = `dec-${randomUUID().slice(0, 8)}`;
    ledger.appendEvent({
      run_id: runId,
      at: new Date().toISOString(),
      phase: "running",
      kind: "run_created",
      decision: "",
      reason: question.slice(0, 120),
      evidence_ref: "",
      result: "dispatched",
      rollback_plan: "",
      payload: {
        repo: repoSlug,
        branch,
        base_sha: quad.head_sha,
        head_sha: quad.head_sha,
        gate: "decision",
        round: 1,
        author_session_id: authorSession,
      },
    });
    let decFinalized = false;
    const recordDecisionFailure = (result: string, reason: string) => {
      if (decFinalized) return;
      decFinalized = true;
      ledger.appendEvent({
        run_id: runId,
        at: new Date().toISOString(),
        phase: "failed",
        kind: "failed",
        decision: "",
        reason,
        evidence_ref: "",
        result,
        rollback_plan: "",
        payload: { repo: repoSlug, branch, head_sha: quad.head_sha, gate: "decision", question },
      });
    };

    try {
      let verdict: Verdict;
      let modelFamily: string | null = null;
      let usage: Record<string, unknown> = {};
      const verdictFile = stringFlag(args.flags, "verdict-file");

      if (verdictFile) {
        const loaded = JSON.parse(readFileSync(verdictFile, "utf8")) as Record<string, unknown>;
        const checked = validateVerdict({
          ...loaded,
          schema_version: 1,
          run_id: runId,
          nonce: loaded["nonce"] ?? "local-decision",
          gate: "decision",
          head_sha: quad.head_sha,
        });
        if (!checked.ok) {
          const msg = checked.issues.map((i) => i.message).join("; ");
          recordDecisionFailure("VERDICT_SCHEMA_INVALID", msg);
          return errorOutput("decision", "VERDICT_SCHEMA_INVALID", msg, 1);
        }
        verdict = checked.value;
      } else {
        const expAgent = stringFlag(args.flags, "agent");
        const expModel = stringFlag(args.flags, "model");
        const ran = await runGateWithModelFallback({
          gate: "decision",
          role: "oracle",
          runId,
          headSha: quad.head_sha,
          cwd: repoRoot,
          allowedDecisions: ["DECIDE", "ESCALATE_HUMAN"],
          extraInstructions: `Closed option IDs: ${[...validOptionIds].join(", ")}. If choosing DECIDE, option_id MUST be one of those IDs and rollback_plan MUST be concrete and non-empty.`,
          untrustedSections: [
            { label: "decision_question", content: question },
            { label: "decision_options", content: JSON.stringify(options, null, 2) },
          ],
          config,
          ledger,
          authorFamily: null,
          ...(expAgent ? { explicitAgent: expAgent } : {}),
          ...(expModel ? { explicitModel: expModel } : {}),
        });
        if (!ran.ok || !ran.verdict) {
          recordDecisionFailure("WORKER_FAILED", ran.error ?? "oracle worker failed");
          return errorOutput("decision", "WORKER_FAILED", ran.error ?? "oracle worker failed", 1);
        }
        verdict = ran.verdict;
        modelFamily = ran.family;
        usage = workerUsagePayload(ran);
      }

      if (verdict.decision === "DECIDE") {
        if (!verdict.option_id || !validOptionIds.has(verdict.option_id) || !verdict.rollback_plan?.trim()) {
          recordDecisionFailure(
            "INVALID_ORACLE_DECISION",
            "Oracle DECIDE verdict must select a closed option_id and provide non-empty rollback_plan.",
          );
          return errorOutput(
            "decision",
            "INVALID_ORACLE_DECISION",
            "Oracle DECIDE verdict must select a closed option_id and provide non-empty rollback_plan.",
            1,
          );
        }
        if (verdictFile) persistFinalVerdict(runId, verdict);
        const decidedLabel = `DECIDE ${verdict.option_id}`;
        ledger.appendEvent({
          run_id: runId,
          at: new Date().toISOString(),
          phase: "completed",
          kind: "settled",
          decision: decidedLabel,
          reason: verdict.summary,
          evidence_ref: verdictFile ?? "",
          result: "delegated",
          rollback_plan: verdict.rollback_plan,
          payload: {
            repo: repoSlug,
            branch,
            head_sha: quad.head_sha,
            gate: "decision",
            decision: decidedLabel,
            question,
            option_id: verdict.option_id,
            presence,
            model_family: modelFamily,
            ...usage,
          },
        });
        decFinalized = true;
        return okOutput("decision", {
          runId,
          decision: "DECIDE",
          option_id: verdict.option_id,
          rollback_plan: verdict.rollback_plan,
          summary: verdict.summary,
          delegated: true,
          presence,
        });
      }

      if (verdictFile) persistFinalVerdict(runId, verdict);
      ledger.appendEvent({
        run_id: runId,
        at: new Date().toISOString(),
        phase: "escalated",
        kind: "escalated",
        decision: "ESCALATE_HUMAN",
        reason: verdict.summary,
        evidence_ref: verdictFile ?? "",
        result: "escalated",
        rollback_plan: "",
        payload: {
          repo: repoSlug,
          branch,
          head_sha: quad.head_sha,
          gate: "decision",
          decision: "ESCALATE_HUMAN",
          question,
          presence,
          model_family: modelFamily,
          ...usage,
        },
      });
      decFinalized = true;
      return okOutput("decision", {
        runId,
        decision: "ESCALATE_HUMAN",
        summary: verdict.summary,
        delegated: false,
        presence,
      });
    } catch (err) {
      recordDecisionFailure("UNEXPECTED_ERROR", err instanceof Error ? err.message : String(err));
      throw err;
    }
  } finally {
    ledger.close();
  }
}

export function handleStatus(ctx: CliRuntimeContext) {
  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
  try {
    const runs = ledger.listRuns();
    const paused = ledger.getKv("paused") === "1";
    return okOutput("status", { paused, count: runs.length, runs });
  } finally {
    ledger.close();
  }
}

export function handleShow(args: ParsedArgs, ctx: CliRuntimeContext) {
  const runId = args.positionals[1];
  if (!runId) return errorOutput("show", "MISSING_RUN_ID", "Usage: owlgate show <run_id> [--open]", 1);
  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
  try {
    const run = ledger.getRun(runId);
    const events = ledger.listEvents(runId);
    if (!run && events.length === 0) return errorOutput("show", "RUN_NOT_FOUND", `Run ${runId} not found.`, 1);
    let verdict: Record<string, unknown> | null = null;
    if (/^[A-Za-z0-9._-]+$/.test(runId)) {
      const runDir = join(defaultStateDir(), "runs", runId);
      let maxAttempt = 1;
      for (const ev of events) {
        if (ev.phase === "retrying_fallback") {
          const att = (ev.payload as { attempt?: unknown } | undefined)?.attempt;
          if (typeof att === "number" && Number.isInteger(att) && att > maxAttempt) maxAttempt = att;
        }
      }
      const legacyPath = maxAttempt > 1 ? join(runDir, `attempt-${maxAttempt}`, "verdict.json") : join(runDir, "verdict.json");
      const finalPath = join(runDir, "final-verdict.json");
      for (const [candidate, isFinal] of [[finalPath, true], [legacyPath, false]] as const) {
        if (!existsSync(candidate)) continue;
        try {
          const parsed = JSON.parse(readFileSync(candidate, "utf8")) as unknown;
          const checked = validateVerdict(parsed);
          if (!checked.ok) continue;
          if (!isFinal) {
            if (checked.value.run_id !== runId) continue;
            if (run?.gate && checked.value.gate !== run.gate) continue;
            if (run?.decision && checked.value.decision !== run.decision) continue;
          }
          verdict = checked.value as unknown as Record<string, unknown>;
          break;
        } catch {
        }
      }
    }
    let exportedPath: string | null = null;
    if (boolFlag(args.flags, "open")) {
      const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
      const reviewDir = join(repoRoot, ".owlgate", "review");
      mkdirSync(reviewDir, { recursive: true });
      exportedPath = join(reviewDir, `${runId}.owlgate`);
      writeFileSync(exportedPath, `${JSON.stringify({ run, events, ...(verdict ? { verdict } : {}) }, null, 2)}\n`, "utf8");
    }
    return okOutput("show", { run, events, ...(verdict ? { verdict } : {}), ...(exportedPath ? { exportedPath } : {}) });
  } finally {
    ledger.close();
  }
}
