import type { PipelineStepView } from "../../kernel/pipeline/types.js";
import { computeMedianMs } from "./diagnostics.js";

export type Period = "today" | "day" | "week";
export type ReviewScope = "worktree" | "project" | "host";
export interface DiagnosticRound {
  readonly caseId: string;
  readonly round: number;
  readonly path: string;
  readonly repo?: string;
  readonly agent: string;
  readonly startedAt: string;
  readonly durationMs: number | null;
  readonly outcome: "PASS" | "BLOCK" | null;
}
export interface TraceEvent {
  readonly atMs: number;
  readonly kind: "tool" | "result" | "usage" | "reply";
  readonly tool?: "read" | "shell" | "search" | "other";
  readonly call?: number;
  readonly repeatedCall?: number;
  readonly truncated?: boolean;
  readonly input?: number;
  readonly output?: number;
  readonly cacheRead?: number;
}
export interface TraceResult {
  readonly events: readonly TraceEvent[];
  readonly reason: "unavailable" | "ambiguous" | "unsupported" | "limit" | "partial";
  readonly excerpts?: readonly { readonly event: number; readonly text: string }[];
}
export type TraceRequest = Pick<DiagnosticRound, "caseId" | "round" | "startedAt" | "path"> & { readonly excerpts: boolean };

export function startOfPeriod(period: Period, now: number): number {
  if (period === "today") return new Date(now).setHours(0, 0, 0, 0);
  return now - (period === "week" ? 7 : 1) * 86_400_000;
}

export function snapshotRounds(path: string, repo: string, steps: readonly PipelineStepView[]): DiagnosticRound[] {
  return steps.flatMap((s) => {
    if (s.role !== "reviewer" || !s.agent || s.verdict === "skipped") return [];
    return [{
      caseId: s.caseId, round: s.round, path, repo, agent: s.agent, startedAt: s.startedAt,
      durationMs: s.endedAt ? s.durationMs : null,
      outcome: s.endedAt && ((s.verdict === "pass" && s.conclusion === "PASS") || (s.verdict === "block" && s.conclusion === "BLOCK")) ? s.conclusion : null,
    }];
  });
}

const format = { format: "owlgate.review-diagnostics", version: 1 } as const;

export function summarizeRounds(input: readonly DiagnosticRound[], scope: ReviewScope, period: Period, now: number, limited: boolean) {
  const start = startOfPeriod(period, now);
  const unique = new Map<string, DiagnosticRound>();
  for (const row of input) {
    const time = Date.parse(row.startedAt);
    if (time >= start && time <= now) unique.set(JSON.stringify([row.caseId, row.round]), row);
  }
  const rows = [...unique.values()].sort((a, b) => (b.durationMs ?? -1) - (a.durationMs ?? -1));
  const durations = rows.flatMap((r) => r.durationMs !== null && Number.isFinite(r.durationMs) && r.durationMs >= 0 ? [r.durationMs] : []);
  const summary = {
    ...format, level: "summary", scope, period, source: limited ? "visible_snapshot" : "ledger",
    rounds: rows.length, verdicts: rows.filter((r) => r.outcome !== null).length,
    timed: durations.length, medianMs: computeMedianMs(durations),
  };
  return { summary, rows };
}

// Never serialize a source row or an arbitrary transcript field. Only user-selected
// visible excerpts may add prose, after a separate preview and confirmation.
export function roundPreview(row: DiagnosticRound, trace: TraceResult, excerpt?: number) {
  const { agent, round, durationMs, outcome } = row;
  const selected = excerpt !== undefined ? trace.excerpts?.[excerpt] : undefined;
  const events = trace.events;
  return JSON.stringify({
    ...format, level: selected ? "excerpts" : events.length ? "trace" : "summary", scope: "round",
    review: { round, agent: ["claude", "codex", "antigravity", "pi", "opencode"].includes(agent) ? agent : "other", durationMs, outcome },
    coverage: trace.reason,
    ...(events.length ? { events, observedCalls: events.filter((e) => e.kind === "tool").length } : {}),
    ...(selected ? { excerpt: { event: selected.event, text: selected.text } } : {}),
  });
}
