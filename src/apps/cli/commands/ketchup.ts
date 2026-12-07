import { dispatchWorkerProcess } from "../../../adapters/agent-cli/index.js";
import { defaultLedgerPath, defaultStateDir } from "../../../adapters/fs/config.js";
import { SqliteLedger } from "../../../adapters/sqlite/ledger.js";
import {
  analyzeInsights,
  buildKetchupBrief,
  formatDecisionTrailTsv,
} from "../../../kernel/analytics.js";
import { parseDurationMs } from "../../../kernel/presence.js";
import { wrapUntrustedData } from "../../../kernel/prompts.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "./init-doctor.js";
import { selectModelsForRole } from "./worker-runner.js";

export async function handleKetchup(args: ParsedArgs, ctx: CliRuntimeContext) {
  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
  try {
    const events = ledger.listEvents();
    const now = new Date();
    const windowStart = new Date(now.getTime() - 10 * 3_600_000).toISOString();
    const windowEnd = now.toISOString();

    const dismissedRunIds = new Set(events.filter((e) => e.result === "escalation_dismissed").map((e) => e.run_id));
    const escalated = events.filter(
      (e) =>
        e.result !== "escalation_dismissed" &&
        !dismissedRunIds.has(e.run_id) &&
        (e.phase === "escalated" || e.decision === "ESCALATE_HUMAN"),
    );
    const delegated = events.filter((e) => e.result === "delegated");
    const mergedPrs = events.filter((e) => e.result === "merged_confirmed");
    const manual = events.filter((e) => e.payload["manual"] === true);
    const unauditedCount = Number.parseInt(ledger.getKv("audit:latest_unaudited") ?? "0", 10);

    const actionItems = [
      ...escalated.map((e) => ({
        id: `esc-${e.seq}`,
        call: `审阅升级事项 ${e.run_id}`,
        pick: "核对风险并决定是否放行",
        changes_for_users: e.reason || "涉及 L2 或仲裁升级",
        evidence: e.evidence_ref || `event#${e.seq}`,
        risk: "高风险或未收敛，需要人工拍板",
        link: `owlgate show ${e.run_id}`,
      })),
      ...manual.map((e) => ({
        id: `manual-${e.seq}`,
        call: `复核人工签发证明 ${e.run_id}`,
        pick: "补做常规门禁审查",
        changes_for_users: e.reason || "应急人工签发",
        evidence: e.evidence_ref || `event#${e.seq}`,
        risk: "绕过了自动门禁审查",
        link: `owlgate show ${e.run_id}`,
      })),
    ];

    let crossFamilyReviewerFamily: string | null = null;
    let focusHighlights =
      actionItems.length > 0
        ? actionItems.map((a) => `${a.id}: ${a.call}`)
        : ["夜间无异常升级或人工签发记录。"];

    if (boolFlag(args.flags, "with-llm")) {
      const executorFamilies = events
        .map((e) => (typeof e.payload["model_family"] === "string" ? e.payload["model_family"] : null))
        .filter((f): f is string => f !== null);
      const primaryExecutorFamily = executorFamilies[executorFamilies.length - 1] ?? null;
      const selection = await selectModelsForRole({
        role: "ketchup",
        config: null,
        authorFamily: primaryExecutorFamily,
      });
      if (!selection.same_family && selection.primary.family) {
        const tsv = formatDecisionTrailTsv(events.slice(-200));
        const focusSchema = JSON.stringify({
          type: "object",
          required: ["highlights"],
          properties: { highlights: { type: "array", items: { type: "string" } } },
        });
        const res = await dispatchWorkerProcess({
          agent: selection.primary.agent,
          model: selection.primary.model,
          effort: "low",
          prompt: [
            "Read the overnight decision trail TSV and output JSON {\"highlights\": [\"...\"]} listing up to 5 key risks or anomalies.",
            wrapUntrustedData("decision_trail_tsv", tsv),
          ].join("\n\n"),
          schemaJson: focusSchema,
          cwd: ctx.cwd,
          runId: `ketchup-${now.getTime()}`,
          runDir: `${defaultStateDir()}/runs/ketchup-${now.getTime()}`,
          nonce: "ketchup",
          staleTimeoutMs: 60_000,
        });
        const h = (res.verdictRaw as { highlights?: unknown } | null)?.highlights;
        if (res.ok && Array.isArray(h) && h.every((x) => typeof x === "string") && h.length > 0) {
          crossFamilyReviewerFamily = selection.primary.family;
          focusHighlights = h;
        }
      }
    }

    const brief = buildKetchupBrief({
      generatedAt: windowEnd,
      windowStart,
      windowEnd,
      stats: {
        merged_prs: mergedPrs.length,
        delegated_decisions: delegated.length,
        pending_escalations: escalated.length,
        unaudited_commits: unauditedCount,
      },
      actionItems,
      whatHappenedRaw: `昨晚合入 ${mergedPrs.length} 个 PR，代理 ${delegated.length} 项决策，升级 ${escalated.length} 项。`,
      crossFamilyReviewerFamily,
      focusHighlights,
    });

    ledger.setKv("ketchup:latest", JSON.stringify(brief));
    return okOutput("ketchup", brief as unknown as Record<string, unknown>);
  } finally {
    ledger.close();
  }
}

export function handleTrail(args: ParsedArgs, ctx: CliRuntimeContext) {
  const since = stringFlag(args.flags, "since");
  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
  try {
    const events = ledger.listEvents().filter((e) => (!since ? true : e.at >= since));
    return okOutput("trail", { count: events.length, tsv: formatDecisionTrailTsv(events) });
  } finally {
    ledger.close();
  }
}

export function handleInsights(args: ParsedArgs, ctx: CliRuntimeContext) {
  const days = Number.parseInt(stringFlag(args.flags, "days") ?? "7", 10);
  const cutoffIso = new Date(Date.now() - days * 86_400_000).toISOString();
  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
  try {
    const suggestions = analyzeInsights(ledger.listEvents().filter((e) => e.at >= cutoffIso));
    return okOutput("insights", { days, count: suggestions.length, suggestions });
  } finally {
    ledger.close();
  }
}

export function handlePresence(args: ParsedArgs, ctx: CliRuntimeContext) {
  const sub = args.positionals[1];
  const mode = args.positionals[2];
  if (sub !== "set" || (mode !== "online" && mode !== "resting")) {
    return errorOutput("presence", "INVALID_ARGS", "Usage: owlgate presence set <online|resting> [--for 8h]", 1);
  }
  const durationSpec = stringFlag(args.flags, "for") ?? "8h";
  const expiresAtMs = Date.now() + parseDurationMs(durationSpec);
  const expiresAtIso = new Date(expiresAtMs).toISOString();
  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
  try {
    ledger.setKv("presence_override", JSON.stringify({ mode, expiresAtMs }), expiresAtIso);
    return okOutput("presence", { mode, duration: durationSpec, expiresAt: expiresAtIso });
  } finally {
    ledger.close();
  }
}

export function handlePauseResume(action: "pause" | "resume", ctx: CliRuntimeContext) {
  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
  try {
    if (action === "pause") {
      ledger.setKv("paused", "1");
      return okOutput("pause", { paused: true });
    }
    ledger.deleteKv("paused");
    return okOutput("resume", { paused: false });
  } finally {
    ledger.close();
  }
}
