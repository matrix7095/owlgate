export interface EscalationCandidateRun {
  readonly run_id: string;
  readonly repo: string;
  readonly branch: string;
  readonly head_sha: string;
  readonly gate: string;
  readonly status: string;
  readonly decision: string | null;
  readonly updated_at: string;
  readonly created_at?: string;
  readonly superseded?: boolean;
  readonly superseded_reason?: EscalationSupersedeReason;
  readonly escalation_reason?: string;
}

export interface EscalationResolutionEvent {
  readonly seq?: number;
  readonly run_id: string;
  readonly at: string;
  readonly kind: string;
  readonly result?: string;
  readonly reason?: string;
  readonly payload?: Readonly<Record<string, unknown>>;
}

export type EscalationSupersedeReason =
  | "superseded_by_newer_run"
  | "superseded_by_merge"
  | "superseded_by_attestation"
  | "dismissed";

export interface ActiveEscalationProjection {
  readonly runId: string;
  readonly repo: string;
  readonly branch: string;
  readonly headSha: string;
  readonly gate: string;
  readonly tier: "L2" | "ARBITRATION";
  readonly reason: string;
  readonly updatedAt: string;
}

export interface EscalationEvaluation {
  readonly active: readonly ActiveEscalationProjection[];
  readonly supersededByRunId: ReadonlyMap<string, EscalationSupersedeReason>;
  readonly reasonByRunId: ReadonlyMap<string, string>;
}

function isEscalatedRun(run: EscalationCandidateRun): boolean {
  return run.status === "escalated" || run.decision === "ESCALATE_HUMAN";
}

function nonEmpty(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function isStrictlyNewerRun(
  other: EscalationCandidateRun,
  target: EscalationCandidateRun,
  createdSeqByRun: ReadonlyMap<string, number>,
  createdAtByRun: ReadonlyMap<string, string>,
): boolean {
  const otherSeq = createdSeqByRun.get(other.run_id);
  const targetSeq = createdSeqByRun.get(target.run_id);
  if (otherSeq !== undefined && targetSeq !== undefined && otherSeq !== targetSeq) {
    return otherSeq > targetSeq;
  }
  const otherCreated = other.created_at ?? createdAtByRun.get(other.run_id);
  const targetCreated = target.created_at ?? createdAtByRun.get(target.run_id);
  if (otherCreated && targetCreated && otherCreated !== targetCreated) {
    return otherCreated > targetCreated;
  }
  if (other.updated_at !== target.updated_at) {
    return other.updated_at > target.updated_at;
  }
  return false;
}

function runSupersedesEscalation(
  other: EscalationCandidateRun,
  esc: EscalationCandidateRun,
  createdSeqByRun: ReadonlyMap<string, number>,
  createdAtByRun: ReadonlyMap<string, string>,
): boolean {
  if (other.run_id === esc.run_id) return false;
  const escBranch = nonEmpty(esc.branch);
  if (!escBranch) return false;
  if (nonEmpty(other.repo) !== nonEmpty(esc.repo) || nonEmpty(other.branch) !== escBranch) return false;
  if (!isStrictlyNewerRun(other, esc, createdSeqByRun, createdAtByRun)) return false;

  if (other.gate === esc.gate) return true;
  if (other.decision === "APPROVED" || other.decision === "WAIVE_AND_MERGE") return true;
  const otherSha = nonEmpty(other.head_sha);
  const escSha = nonEmpty(esc.head_sha);
  return Boolean(otherSha && escSha && otherSha !== escSha);
}

/** Current-state read model for active human escalations, coalesced per (repo, branch). */
export function evaluateEscalations(
  runs: readonly EscalationCandidateRun[],
  events: readonly EscalationResolutionEvent[] = [],
): EscalationEvaluation {
  const createdSeqByRun = new Map<string, number>();
  const createdAtByRun = new Map<string, string>();
  const latestSeqByRun = new Map<string, number>();
  const reasonByRunId = new Map<string, string>();
  const dismissedRunIds = new Set<string>();
  const attestations: Array<{ readonly repo: string; readonly headSha: string; readonly seq?: number; readonly at: string }> = [];
  const merges: Array<{ readonly repo: string; readonly branch: string; readonly headSha: string; readonly seq?: number; readonly at: string }> = [];

  for (const run of runs) {
    const reason = nonEmpty(run.escalation_reason);
    if (reason) reasonByRunId.set(run.run_id, reason);
  }

  for (const ev of events) {
    if (ev.seq !== undefined) {
      const prev = latestSeqByRun.get(ev.run_id);
      if (prev === undefined || ev.seq > prev) latestSeqByRun.set(ev.run_id, ev.seq);
    }
    if (ev.kind === "run_created") {
      if (ev.seq !== undefined && !createdSeqByRun.has(ev.run_id)) createdSeqByRun.set(ev.run_id, ev.seq);
      if (ev.at && !createdAtByRun.has(ev.run_id)) createdAtByRun.set(ev.run_id, ev.at);
    }
    if (ev.result === "escalation_dismissed") {
      dismissedRunIds.add(ev.run_id);
    }
    if ((ev.kind === "settled" || ev.kind === "escalated") && nonEmpty(ev.reason)) {
      reasonByRunId.set(ev.run_id, nonEmpty(ev.reason));
    }
    if (ev.kind === "attestation_issued") {
      const repo = nonEmpty(typeof ev.payload?.["repo"] === "string" ? ev.payload["repo"] : "");
      const headSha = nonEmpty(typeof ev.payload?.["head_sha"] === "string" ? ev.payload["head_sha"] : "");
      if (repo && headSha) {
        attestations.push({ repo, headSha, ...(ev.seq !== undefined ? { seq: ev.seq } : {}), at: ev.at });
      }
    }
    if (ev.result === "merged_confirmed") {
      const repo = nonEmpty(typeof ev.payload?.["repo"] === "string" ? ev.payload["repo"] : "");
      const branch = nonEmpty(typeof ev.payload?.["branch"] === "string" ? ev.payload["branch"] : "");
      const headSha = nonEmpty(typeof ev.payload?.["head_sha"] === "string" ? ev.payload["head_sha"] : "");
      if (headSha || (repo && branch)) {
        merges.push({ repo, branch, headSha, ...(ev.seq !== undefined ? { seq: ev.seq } : {}), at: ev.at });
      }
    }
  }

  const supersededByRunId = new Map<string, EscalationSupersedeReason>();
  const active: ActiveEscalationProjection[] = [];

  for (const run of runs) {
    if (!isEscalatedRun(run)) continue;
    const escSeq = latestSeqByRun.get(run.run_id);
    const escCreatedAt = run.created_at ?? createdAtByRun.get(run.run_id) ?? run.updated_at;
    const escRepo = nonEmpty(run.repo);
    const escBranch = nonEmpty(run.branch);
    const escSha = nonEmpty(run.head_sha);

    if (dismissedRunIds.has(run.run_id) || run.superseded_reason === "dismissed") {
      supersededByRunId.set(run.run_id, "dismissed");
      continue;
    }
    if (run.superseded === true) {
      supersededByRunId.set(run.run_id, run.superseded_reason ?? "superseded_by_newer_run");
      continue;
    }

    const merged = merges.some((m) => {
      if (escSha && m.headSha && m.headSha === escSha) {
        return m.seq !== undefined && escSeq !== undefined ? m.seq >= escSeq : m.at >= escCreatedAt;
      }
      if (escRepo && escBranch && m.repo === escRepo && m.branch === escBranch) {
        return m.seq !== undefined && escSeq !== undefined ? m.seq >= escSeq : m.at >= escCreatedAt;
      }
      return false;
    });
    if (merged) {
      supersededByRunId.set(run.run_id, "superseded_by_merge");
      continue;
    }

    const attested = attestations.some((a) => {
      if (!escRepo || !escSha || a.repo !== escRepo || a.headSha !== escSha) return false;
      return a.seq !== undefined && escSeq !== undefined ? a.seq >= escSeq : a.at >= run.updated_at;
    });
    if (attested) {
      supersededByRunId.set(run.run_id, "superseded_by_attestation");
      continue;
    }

    if (runs.some((other) => runSupersedesEscalation(other, run, createdSeqByRun, createdAtByRun))) {
      supersededByRunId.set(run.run_id, "superseded_by_newer_run");
      continue;
    }

    const gate = nonEmpty(run.gate) || "gate";
    active.push({
      runId: run.run_id,
      repo: escRepo || "repo",
      branch: escBranch,
      headSha: escSha,
      gate,
      tier: gate === "arbitration" ? "ARBITRATION" : "L2",
      reason: reasonByRunId.get(run.run_id) ?? `Needs human decision (${gate})`,
      updatedAt: run.updated_at,
    });
  }

  active.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { active, supersededByRunId, reasonByRunId };
}
