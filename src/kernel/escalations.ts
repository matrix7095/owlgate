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
  readonly created_seq?: number;
  readonly author_session_id?: string;
  readonly superseded?: boolean;
  readonly superseded_reason?: EscalationSupersedeReason;
  readonly escalation_reason?: string;
}

export interface EscalationResolutionEvent {
  readonly seq?: number;
  readonly run_id: string;
  readonly at: string;
  readonly phase?: string;
  readonly kind: string;
  readonly decision?: string;
  readonly result?: string;
  readonly reason?: string;
  readonly evidence_ref?: string;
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
  readonly createdAt?: string;
  readonly createdSeq?: number;
  readonly authorSessionId?: string;
}

export interface EscalationEvaluation {
  readonly active: readonly ActiveEscalationProjection[];
  readonly supersededByRunId: ReadonlyMap<string, EscalationSupersedeReason>;
  readonly reasonByRunId: ReadonlyMap<string, string>;
  readonly createdSeqByRunId: ReadonlyMap<string, number>;
}

const ATTEST_TAG_SHA_RE = /^refs\/tags\/owlgate\/attest\/([0-9a-f]{7,64})$/i;

function nonEmpty(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function effectiveRunDecision(
  run: EscalationCandidateRun,
  settledDecisionByRun: ReadonlyMap<string, string>,
): string | null {
  const direct = nonEmpty(run.decision);
  if (direct) return direct;
  const fromEvent = settledDecisionByRun.get(run.run_id);
  return fromEvent ? fromEvent : null;
}

function isEscalatedRun(
  run: EscalationCandidateRun,
  settledDecisionByRun: ReadonlyMap<string, string>,
): boolean {
  return run.status === "escalated" || effectiveRunDecision(run, settledDecisionByRun) === "ESCALATE_HUMAN";
}

function isSettledRun(
  run: EscalationCandidateRun,
  settledDecisionByRun: ReadonlyMap<string, string>,
): boolean {
  return (
    run.status === "completed" ||
    run.status === "escalated" ||
    effectiveRunDecision(run, settledDecisionByRun) !== null
  );
}

function extractAttestedSha(ev: EscalationResolutionEvent): string {
  const fromPayload = nonEmpty(typeof ev.payload?.["head_sha"] === "string" ? ev.payload["head_sha"] : "");
  if (fromPayload) return fromPayload;
  const ref = nonEmpty(ev.evidence_ref);
  const m = ATTEST_TAG_SHA_RE.exec(ref);
  return m?.[1] ?? "";
}

function isStrictlyNewerRun(
  other: EscalationCandidateRun,
  target: EscalationCandidateRun,
  createdSeqByRun: ReadonlyMap<string, number>,
  createdAtByRun: ReadonlyMap<string, string>,
): boolean {
  const otherSeq = other.created_seq ?? createdSeqByRun.get(other.run_id);
  const targetSeq = target.created_seq ?? createdSeqByRun.get(target.run_id);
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
  settledDecisionByRun: ReadonlyMap<string, string>,
): boolean {
  if (other.run_id === esc.run_id) return false;
  if (!isSettledRun(other, settledDecisionByRun)) return false;
  const escBranch = nonEmpty(esc.branch);
  if (!escBranch) return false;
  if (nonEmpty(other.repo) !== nonEmpty(esc.repo) || nonEmpty(other.branch) !== escBranch) return false;
  if (!isStrictlyNewerRun(other, esc, createdSeqByRun, createdAtByRun)) return false;

  // Coalesce to at most one active escalation per (repo, branch): any newer settled escalation supersedes older ones.
  if (isEscalatedRun(other, settledDecisionByRun)) return true;
  if (other.gate === esc.gate) return true;
  const otherDecision = effectiveRunDecision(other, settledDecisionByRun);
  if (otherDecision === "APPROVED" || otherDecision === "WAIVE_AND_MERGE") return true;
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
  const settledDecisionByRun = new Map<string, string>();
  const dismissedRunIds = new Set<string>();
  const attestations: Array<{ readonly repo: string; readonly headSha: string; readonly seq?: number; readonly at: string }> = [];
  const merges: Array<{ readonly repo: string; readonly branch: string; readonly headSha: string; readonly seq?: number; readonly at: string }> = [];

  const existingRunIds = new Set<string>();
  for (const run of runs) {
    existingRunIds.add(run.run_id);
    if (typeof run.created_seq === "number") createdSeqByRun.set(run.run_id, run.created_seq);
    if (run.created_at) createdAtByRun.set(run.run_id, run.created_at);
    const reason = nonEmpty(run.escalation_reason);
    if (reason) reasonByRunId.set(run.run_id, reason);
  }

  const standaloneEscalations = new Map<string, EscalationCandidateRun>();

  for (const ev of events) {
    if (ev.seq !== undefined) {
      if (!createdSeqByRun.has(ev.run_id)) createdSeqByRun.set(ev.run_id, ev.seq);
      const prev = latestSeqByRun.get(ev.run_id);
      if (prev === undefined || ev.seq > prev) latestSeqByRun.set(ev.run_id, ev.seq);
    }
    if (ev.kind === "run_created") {
      if (ev.seq !== undefined) createdSeqByRun.set(ev.run_id, ev.seq);
      if (ev.at && !createdAtByRun.has(ev.run_id)) createdAtByRun.set(ev.run_id, ev.at);
    } else if (ev.at && !createdAtByRun.has(ev.run_id)) {
      createdAtByRun.set(ev.run_id, ev.at);
    }
    if (ev.result === "escalation_dismissed") {
      dismissedRunIds.add(ev.run_id);
    }
    if (ev.kind === "settled") {
      const dec = nonEmpty(typeof ev.payload?.["decision"] === "string" ? ev.payload["decision"] : "") || nonEmpty(ev.decision);
      if (dec) settledDecisionByRun.set(ev.run_id, dec);
    }
    if ((ev.kind === "settled" || ev.kind === "escalated") && nonEmpty(ev.reason)) {
      reasonByRunId.set(ev.run_id, nonEmpty(ev.reason));
    }
    if (ev.kind === "attestation_issued") {
      const repo = nonEmpty(typeof ev.payload?.["repo"] === "string" ? ev.payload["repo"] : "");
      const headSha = extractAttestedSha(ev);
      if (repo && headSha) {
        attestations.push({ repo, headSha, ...(ev.seq !== undefined ? { seq: ev.seq } : {}), at: ev.at });
      }
    }
    if (ev.result === "merged_confirmed") {
      const repo = nonEmpty(typeof ev.payload?.["repo"] === "string" ? ev.payload["repo"] : "");
      const branch = nonEmpty(typeof ev.payload?.["branch"] === "string" ? ev.payload["branch"] : "");
      const headSha = nonEmpty(typeof ev.payload?.["head_sha"] === "string" ? ev.payload["head_sha"] : "");
      if (repo && (headSha || branch)) {
        merges.push({ repo, branch, headSha, ...(ev.seq !== undefined ? { seq: ev.seq } : {}), at: ev.at });
      }
    }
    // Synthesize standalone escalations recorded without a prior run_created event (Oracle decision, L2 stop, merge rebase limit).
    if (
      !existingRunIds.has(ev.run_id) &&
      ev.result !== "escalation_dismissed" &&
      (ev.kind === "escalated" || ev.phase === "escalated" || ev.decision === "ESCALATE_HUMAN")
    ) {
      const gate =
        nonEmpty(typeof ev.payload?.["gate"] === "string" ? ev.payload["gate"] : "") ||
        (ev.run_id.startsWith("merge-") ? "merge" : "decision");
      const reason =
        nonEmpty(ev.reason) ||
        nonEmpty(typeof ev.payload?.["question"] === "string" ? ev.payload["question"] : "") ||
        `Needs human decision (${gate})`;
      reasonByRunId.set(ev.run_id, reason);
      standaloneEscalations.set(ev.run_id, {
        run_id: ev.run_id,
        repo: nonEmpty(typeof ev.payload?.["repo"] === "string" ? ev.payload["repo"] : ""),
        branch: nonEmpty(typeof ev.payload?.["branch"] === "string" ? ev.payload["branch"] : ""),
        head_sha: nonEmpty(typeof ev.payload?.["head_sha"] === "string" ? ev.payload["head_sha"] : ""),
        gate,
        status: "escalated",
        decision: "ESCALATE_HUMAN",
        updated_at: ev.at,
        created_at: createdAtByRun.get(ev.run_id) ?? ev.at,
        ...(createdSeqByRun.has(ev.run_id) ? { created_seq: createdSeqByRun.get(ev.run_id)! } : {}),
      });
    }
  }

  const allCandidates: readonly EscalationCandidateRun[] = [...runs, ...standaloneEscalations.values()];
  const supersededByRunId = new Map<string, EscalationSupersedeReason>();
  const active: ActiveEscalationProjection[] = [];

  for (const run of allCandidates) {
    if (!isEscalatedRun(run, settledDecisionByRun)) continue;
    const escSeq = latestSeqByRun.get(run.run_id) ?? run.created_seq;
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
      if (!escRepo || m.repo !== escRepo) return false;
      if (m.branch) {
        if (!escBranch || m.branch !== escBranch) return false;
      } else if (!escSha || !m.headSha || m.headSha !== escSha) {
        return false;
      }
      return m.seq !== undefined && escSeq !== undefined ? m.seq >= escSeq : m.at >= escCreatedAt;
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

    if (
      allCandidates.some((other) =>
        runSupersedesEscalation(other, run, createdSeqByRun, createdAtByRun, settledDecisionByRun),
      )
    ) {
      supersededByRunId.set(run.run_id, "superseded_by_newer_run");
      continue;
    }

    const gate = nonEmpty(run.gate) || "gate";
    const createdSeq = run.created_seq ?? createdSeqByRun.get(run.run_id);
    const createdAt = run.created_at ?? createdAtByRun.get(run.run_id);
    const authorSessionId = nonEmpty(run.author_session_id);
    active.push({
      runId: run.run_id,
      repo: escRepo || "repo",
      branch: escBranch,
      headSha: escSha,
      gate,
      tier: gate === "arbitration" ? "ARBITRATION" : "L2",
      reason: reasonByRunId.get(run.run_id) ?? `Needs human decision (${gate})`,
      updatedAt: run.updated_at,
      ...(createdAt ? { createdAt } : {}),
      ...(createdSeq !== undefined ? { createdSeq } : {}),
      ...(authorSessionId ? { authorSessionId } : {}),
    });
  }

  active.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { active, supersededByRunId, reasonByRunId, createdSeqByRunId: createdSeqByRun };
}
