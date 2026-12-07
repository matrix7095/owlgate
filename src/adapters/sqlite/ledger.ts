import { mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PRE_DISPATCH_ROUND, projectRunsFromEvents } from "../../kernel/events.js";
import type { LedgerEvent, RunRecord, Store } from "../../kernel/ports.js";
import {
  CURRENT_LEDGER_VERSION,
  ensureLedgerMigrated,
  type MigrationCheckResult,
} from "./migrations.js";

export type ReleaseQaRoundCapBlockCode =
  | "MAX_ROUNDS_EXCEEDED"
  | "MAX_EXTENDED_ROUNDS_EXCEEDED"
  | "ROUND_IN_PROGRESS"
  | "EXTENSION_REQUIRES_ARBITRATION";

export const DEFAULT_ACTIVE_ROUND_STALE_MS = 60 * 60 * 1000;

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    return code === "EPERM";
  }
}

export class SqliteLedger implements Store {
  readonly db: DatabaseSync;
  readonly migrationState: MigrationCheckResult;
  private inImmediateTx = false;

  constructor(dbPath: string, binaryVersion: number = CURRENT_LEDGER_VERSION) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.migrationState = ensureLedgerMigrated(this.db, dbPath, binaryVersion);
    if (!this.migrationState.readOnly) {
      const stale = this.db
        .prepare(
          `SELECT 1 AS stale FROM runs r
           WHERE r.decision IS NULL
             AND EXISTS (
               SELECT 1 FROM events e
               WHERE e.run_id = r.run_id
                 AND e.kind IN ('settled', 'escalated')
                 AND e.decision <> ''
             )
           LIMIT 1`,
        )
        .get() as { stale?: number } | undefined;
      if (stale?.stale === 1) {
        this.rebuildRuns();
      }
    }
  }

  private assertWritable(): void {
    if (this.migrationState.readOnly) {
      throw new Error(
        `Ledger schema v${this.migrationState.dbVersion} requires min_writer>=${this.migrationState.minWriter}; opening read-only. Please upgrade owlgate.`,
      );
    }
  }

  private withImmediateTransaction<T>(fn: (rollback: () => void) => T): T {
    this.assertWritable();
    if (this.inImmediateTx) {
      throw new Error("Nested IMMEDIATE transaction is not supported");
    }
    this.db.exec("BEGIN IMMEDIATE;");
    this.inImmediateTx = true;
    let rolledBack = false;
    const rollback = (): void => {
      if (!rolledBack) {
        rolledBack = true;
        this.inImmediateTx = false;
        this.db.exec("ROLLBACK;");
      }
    };
    try {
      const result = fn(rollback);
      if (!rolledBack) {
        this.db.exec("COMMIT;");
      }
      return result;
    } catch (err) {
      try {
        rollback();
      } catch {
        // SQLite may have already rolled back the transaction on I/O or constraint abort.
      }
      throw err;
    } finally {
      this.inImmediateTx = false;
    }
  }

  appendEvent(event: Omit<LedgerEvent, "seq">): LedgerEvent {
    return this.withImmediateTransaction(() => {
      const stmt = this.db.prepare(
        `INSERT INTO events
          (run_id, at, phase, kind, decision, reason, evidence_ref, result, rollback_plan, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const info = stmt.run(
        event.run_id,
        event.at,
        event.phase,
        event.kind,
        event.decision,
        event.reason,
        event.evidence_ref,
        event.result,
        event.rollback_plan,
        JSON.stringify(event.payload),
      );
      const seq = Number(info.lastInsertRowid);
      const full: LedgerEvent = { seq, ...event };
      this.syncRunsTable();
      return full;
    });
  }

  acquireSettleLease(runId: string, token: string, at: string): boolean {
    return this.withImmediateTransaction((rollback) => {
      const updated = this.db
        .prepare(
          `UPDATE runs
           SET settle_token = ?, status = 'settling', updated_at = ?
           WHERE run_id = ? AND settled_at IS NULL AND settle_token IS NULL`,
        )
        .run(token, at, runId);
      if (Number(updated.changes) === 0) {
        rollback();
        return false;
      }
      this.db
        .prepare(
          `INSERT INTO events
            (run_id, at, phase, kind, decision, reason, evidence_ref, result, rollback_plan, payload_json)
           VALUES (?, ?, 'settling', 'lease_acquired', '', 'acquire settle lease', '', 'acquired', '', ?)`,
        )
        .run(runId, at, JSON.stringify({ settle_token: token }));
      return true;
    });
  }

  listEvents(runId?: string): readonly LedgerEvent[] {
    const rows = (
      runId
        ? this.db.prepare("SELECT * FROM events WHERE run_id = ? ORDER BY seq ASC").all(runId)
        : this.db.prepare("SELECT * FROM events ORDER BY seq ASC").all()
    ) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      seq: Number(row["seq"]),
      run_id: String(row["run_id"]),
      at: String(row["at"]),
      phase: String(row["phase"]) as LedgerEvent["phase"],
      kind: String(row["kind"]) as LedgerEvent["kind"],
      decision: String(row["decision"]),
      reason: String(row["reason"]),
      evidence_ref: String(row["evidence_ref"]),
      result: String(row["result"]),
      rollback_plan: String(row["rollback_plan"]),
      payload: JSON.parse(String(row["payload_json"])) as Record<string, unknown>,
    }));
  }

  getRun(runId: string): RunRecord | null {
    const row = this.db.prepare("SELECT * FROM runs WHERE run_id = ?").get(runId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return null;
    }
    return this.rowToRun(row);
  }

  listRuns(): readonly RunRecord[] {
    const staleDismissed = this.db
      .prepare(
        `SELECT 1 FROM events e JOIN runs r ON r.run_id = e.run_id
         WHERE e.result = 'escalation_dismissed' AND r.status = 'completed' LIMIT 1`,
      )
      .get();
    if (staleDismissed) {
      if (!this.migrationState.readOnly && !this.inImmediateTx) {
        return this.rebuildRuns();
      }
      return [...projectRunsFromEvents(this.listEvents()).values()].sort((a, b) => a.run_id.localeCompare(b.run_id));
    }
    const rows = this.db.prepare("SELECT * FROM runs ORDER BY run_id ASC").all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => this.rowToRun(r));
  }

  rebuildRuns(): readonly RunRecord[] {
    return this.withImmediateTransaction(() => {
      this.syncRunsTable();
      return this.listRuns();
    });
  }

  getKv(key: string, nowIso?: string): string | null {
    const row = this.db
      .prepare("SELECT value, expires_at FROM kv WHERE key = ?")
      .get(key) as { value?: string; expires_at?: string | null } | undefined;
    if (!row || typeof row.value !== "string") return null;
    if (row.expires_at && nowIso && row.expires_at <= nowIso) {
      return null;
    }
    return row.value;
  }

  setKv(key: string, value: string, expiresAt: string | null = null): void {
    this.assertWritable();
    this.db
      .prepare(
        `INSERT INTO kv(key, value, expires_at) VALUES(?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
      )
      .run(key, value, expiresAt);
  }

  deleteKv(key: string): void {
    this.assertWritable();
    this.db.prepare("DELETE FROM kv WHERE key = ?").run(key);
  }

  getPreflightCache(input: {
    readonly repoRoot: string;
    readonly baseSha: string;
    readonly headSha: string;
    readonly treeSha: string;
    readonly cmdHash: string;
  }): { readonly passed: boolean; readonly outputSummary: string; readonly recordedAt: string } | null {
    const row = this.db
      .prepare(
        `SELECT passed, output_summary, recorded_at FROM preflight_cache
         WHERE repo_root = ? AND base_sha = ? AND head_sha = ? AND tree_sha = ? AND cmd_hash = ?`,
      )
      .get(input.repoRoot, input.baseSha, input.headSha, input.treeSha, input.cmdHash) as
      | { passed?: number; output_summary?: string; recorded_at?: string }
      | undefined;
    if (!row || typeof row.passed !== "number") return null;
    return {
      passed: row.passed === 1,
      outputSummary: String(row.output_summary ?? ""),
      recordedAt: String(row.recorded_at ?? ""),
    };
  }

  setPreflightCache(input: {
    readonly repoRoot: string;
    readonly baseSha: string;
    readonly headSha: string;
    readonly treeSha: string;
    readonly cmdHash: string;
    readonly passed: boolean;
    readonly outputSummary: string;
    readonly recordedAt: string;
  }): void {
    this.assertWritable();
    this.db
      .prepare(
        `INSERT INTO preflight_cache
          (repo_root, base_sha, head_sha, tree_sha, cmd_hash, passed, output_summary, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(repo_root, base_sha, head_sha, tree_sha, cmd_hash)
         DO UPDATE SET passed = excluded.passed, output_summary = excluded.output_summary, recorded_at = excluded.recorded_at`,
      )
      .run(
        input.repoRoot,
        input.baseSha,
        input.headSha,
        input.treeSha,
        input.cmdHash,
        input.passed ? 1 : 0,
        input.outputSummary,
        input.recordedAt,
      );
  }

  countRoundsForBranchBase(repo: string, branch: string, baseSha: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM runs
         WHERE repo = ? AND branch = ? AND base_sha = ? AND gate = 'release-qa' AND round > ?`,
      )
      .get(repo, branch, baseSha, PRE_DISPATCH_ROUND) as { n?: number } | undefined;
    return Number(row?.n ?? 0);
  }

  private inspectRoundAt(
    repo: string,
    branch: string,
    baseSha: string,
    round: number,
    options?: { readonly nowMs?: number; readonly staleAfterMs?: number },
  ): {
    readonly total: number;
    readonly hasActive: boolean;
    readonly abandonedRunIds: readonly string[];
    readonly allRecoverableWithoutArbitration: boolean;
  } {
    const nowMs = options?.nowMs ?? Date.now();
    const staleAfterMs = options?.staleAfterMs ?? DEFAULT_ACTIVE_ROUND_STALE_MS;
    const rows = this.db
      .prepare(
        `SELECT
           r.run_id,
           r.status,
           r.decision,
           r.updated_at,
           (SELECT e.payload_json FROM events e
            WHERE e.run_id = r.run_id AND e.kind = 'run_created'
            ORDER BY e.seq ASC LIMIT 1) AS created_payload_json,
           EXISTS (
             SELECT 1 FROM events e
             WHERE e.kind = 'attestation_issued'
               AND (
                 e.run_id = r.run_id
                 OR json_extract(e.payload_json, '$.reused_from_run') = r.run_id
               )
           ) AS has_attestation
         FROM runs r
         WHERE r.repo = ? AND r.branch = ? AND r.base_sha = ?
           AND r.gate = 'release-qa' AND r.round = ?`,
      )
      .all(repo, branch, baseSha, round) as Array<{
      run_id: string;
      status: string;
      decision: string | null;
      updated_at: string;
      created_payload_json: string | null;
      has_attestation: number;
    }>;

    const currentHost = hostname();
    let hasActive = false;
    const abandonedRunIds: string[] = [];
    let recoverableCount = 0;

    for (const row of rows) {
      const hasDecision = typeof row.decision === "string" && row.decision.length > 0;
      if (row.status === "failed" && !hasDecision) {
        recoverableCount += 1;
        continue;
      }
      if (
        row.status === "completed" &&
        (row.decision === "APPROVED" || row.decision === "WAIVE_AND_MERGE") &&
        Number(row.has_attestation) === 0
      ) {
        recoverableCount += 1;
        continue;
      }
      if (row.status !== "completed" && row.status !== "escalated" && row.status !== "failed") {
        let isDeadLocalOwner = false;
        if (row.created_payload_json) {
          try {
            const payload = JSON.parse(row.created_payload_json) as Record<string, unknown>;
            const ownerPid = typeof payload["owner_pid"] === "number" ? payload["owner_pid"] : null;
            const ownerHost = typeof payload["owner_host"] === "string" ? payload["owner_host"] : null;
            if (ownerPid !== null && ownerHost === currentHost && !isProcessAlive(ownerPid)) {
              isDeadLocalOwner = true;
            }
          } catch {
            // Ignore malformed JSON; fall back to stale timestamp check.
          }
        }
        const updatedAtMs = Date.parse(row.updated_at);
        const isStale = Number.isFinite(updatedAtMs) && nowMs - updatedAtMs >= staleAfterMs;
        if (isDeadLocalOwner || isStale) {
          abandonedRunIds.push(row.run_id);
          recoverableCount += 1;
        } else {
          hasActive = true;
        }
      }
    }

    return {
      total: rows.length,
      hasActive,
      abandonedRunIds,
      allRecoverableWithoutArbitration: rows.length > 0 && recoverableCount === rows.length,
    };
  }

  checkReleaseQaRoundCap(input: {
    readonly repo: string;
    readonly branch: string;
    readonly baseSha: string;
    readonly maxRounds: number;
    readonly maxExtendedRounds: number;
    readonly extended: boolean;
    readonly nowMs?: number;
    readonly staleAfterMs?: number;
  }):
    | { readonly ok: true; readonly prevRounds: number; readonly abandonedRunIds: readonly string[] }
    | {
        readonly ok: false;
        readonly code: ReleaseQaRoundCapBlockCode;
        readonly prevRounds: number;
      } {
    const prevRounds = this.countRoundsForBranchBase(input.repo, input.branch, input.baseSha);
    if (prevRounds >= input.maxExtendedRounds) {
      return { ok: false, code: "MAX_EXTENDED_ROUNDS_EXCEEDED", prevRounds };
    }
    if (prevRounds >= input.maxRounds) {
      if (!input.extended) {
        return { ok: false, code: "MAX_ROUNDS_EXCEEDED", prevRounds };
      }
      const roundState = this.inspectRoundAt(input.repo, input.branch, input.baseSha, prevRounds, {
        ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {}),
        ...(input.staleAfterMs !== undefined ? { staleAfterMs: input.staleAfterMs } : {}),
      });
      if (roundState.hasActive) {
        return { ok: false, code: "ROUND_IN_PROGRESS", prevRounds };
      }
      if (
        !roundState.allRecoverableWithoutArbitration &&
        !this.hasApprovedExtensionForRound(input.repo, input.branch, input.baseSha, prevRounds)
      ) {
        return { ok: false, code: "EXTENSION_REQUIRES_ARBITRATION", prevRounds };
      }
      return { ok: true, prevRounds, abandonedRunIds: roundState.abandonedRunIds };
    }
    return { ok: true, prevRounds, abandonedRunIds: [] };
  }

  hasApprovedExtensionForRound(repo: string, branch: string, baseSha: string, minRound: number): boolean {
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(
             NULLIF(r.decision, ''),
             (SELECT e.decision FROM events e
              WHERE e.run_id = r.run_id AND e.kind IN ('settled', 'escalated') AND e.decision <> ''
              ORDER BY e.seq DESC LIMIT 1)
           ) AS effective_decision
         FROM runs r
         WHERE r.repo = ? AND r.branch = ? AND r.base_sha = ?
           AND r.gate = 'arbitration'
           AND r.round >= ?
           AND r.status IN ('completed', 'escalated')
         ORDER BY (
           SELECT MAX(e.seq) FROM events e
           WHERE e.run_id = r.run_id AND e.kind IN ('settled', 'escalated')
         ) DESC, r.updated_at DESC
         LIMIT 1`,
      )
      .get(repo, branch, baseSha, minRound) as { effective_decision?: string | null } | undefined;
    return row?.effective_decision === "EXTEND";
  }

  reserveReleaseQaRound(input: {
    readonly repo: string;
    readonly branch: string;
    readonly baseSha: string;
    readonly maxRounds: number;
    readonly maxExtendedRounds: number;
    readonly extended: boolean;
    readonly nowMs?: number;
    readonly staleAfterMs?: number;
    readonly event: Omit<LedgerEvent, "seq">;
  }):
    | { readonly ok: true; readonly round: number; readonly event: LedgerEvent }
    | {
        readonly ok: false;
        readonly code: ReleaseQaRoundCapBlockCode;
        readonly prevRounds: number;
      } {
    return this.withImmediateTransaction((rollback) => {
      const cap = this.checkReleaseQaRoundCap(input);
      if (!cap.ok) {
        rollback();
        return cap;
      }
      if (cap.abandonedRunIds.length > 0) {
        const abandonedAt = new Date(input.nowMs ?? Date.now()).toISOString();
        const markAbandoned = this.db.prepare(
          `INSERT INTO events
            (run_id, at, phase, kind, decision, reason, evidence_ref, result, rollback_plan, payload_json)
           VALUES (?, ?, 'failed', 'failed', '', ?, '', 'ABANDONED_RUN', '', ?)`,
        );
        for (const abandonedRunId of cap.abandonedRunIds) {
          markAbandoned.run(
            abandonedRunId,
            abandonedAt,
            "Marked failed after owner process exited or reservation exceeded stale timeout.",
            JSON.stringify({
              repo: input.repo,
              branch: input.branch,
              base_sha: input.baseSha,
              gate: "release-qa",
              round: cap.prevRounds,
            }),
          );
        }
      }
      const round = cap.prevRounds + 1;
      const payload = { ...input.event.payload, round };
      const info = this.db
        .prepare(
          `INSERT INTO events
            (run_id, at, phase, kind, decision, reason, evidence_ref, result, rollback_plan, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.event.run_id,
          input.event.at,
          input.event.phase,
          input.event.kind,
          input.event.decision,
          input.event.reason,
          input.event.evidence_ref,
          input.event.result,
          input.event.rollback_plan,
          JSON.stringify(payload),
        );
      this.syncRunsTable();
      return { ok: true, round, event: { seq: Number(info.lastInsertRowid), ...input.event, payload } };
    });
  }

  settleArbitrationUnderRoundCap(input: {
    readonly repo: string;
    readonly branch: string;
    readonly baseSha: string;
    readonly targetRound: number;
    readonly maxExtendedRounds: number;
    readonly candidateDecision: NonNullable<RunRecord["decision"]>;
    readonly event: Omit<LedgerEvent, "seq">;
  }): {
    readonly effectiveDecision: NonNullable<RunRecord["decision"]>;
    readonly effectiveRounds: number;
    readonly ledgerSeq: number;
  } {
    return this.withImmediateTransaction(() => {
      const branchRounds = this.countRoundsForBranchBase(input.repo, input.branch, input.baseSha);
      const effectiveRounds = Math.max(input.targetRound, branchRounds);
      const effectiveDecision: NonNullable<RunRecord["decision"]> =
        effectiveRounds >= input.maxExtendedRounds &&
        (input.candidateDecision === "EXTEND" || input.candidateDecision === "WAIVE_AND_MERGE")
          ? "ESCALATE_HUMAN"
          : input.candidateDecision;
      const phase = effectiveDecision === "ESCALATE_HUMAN" ? "escalated" : "completed";
      const payload = { ...input.event.payload, decision: effectiveDecision };
      const info = this.db
        .prepare(
          `INSERT INTO events
            (run_id, at, phase, kind, decision, reason, evidence_ref, result, rollback_plan, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.event.run_id,
          input.event.at,
          phase,
          input.event.kind,
          effectiveDecision,
          input.event.reason,
          input.event.evidence_ref,
          input.event.result,
          input.event.rollback_plan,
          JSON.stringify(payload),
        );
      this.syncRunsTable();
      return { effectiveDecision, effectiveRounds, ledgerSeq: Number(info.lastInsertRowid) };
    });
  }

  recordPreDispatchStop(input: {
    readonly runId: string;
    readonly at: string;
    readonly repo: string;
    readonly branch: string;
    readonly baseSha: string;
    readonly headSha: string;
    readonly gate: RunRecord["gate"];
    readonly authorSessionId: string;
    readonly reason: string;
    readonly result: string;
    readonly extraPayload?: Readonly<Record<string, unknown>>;
  }): void {
    this.withImmediateTransaction(() => {
      const insert = this.db.prepare(
        `INSERT INTO events
          (run_id, at, phase, kind, decision, reason, evidence_ref, result, rollback_plan, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      insert.run(
        input.runId,
        input.at,
        "preflight",
        "run_created",
        "",
        `${input.gate} (pre-dispatch stop)`,
        "",
        input.result,
        "",
        JSON.stringify({
          repo: input.repo,
          branch: input.branch,
          base_sha: input.baseSha,
          head_sha: input.headSha,
          gate: input.gate,
          round: PRE_DISPATCH_ROUND,
          author_session_id: input.authorSessionId,
        }),
      );
      insert.run(
        input.runId,
        input.at,
        "escalated",
        "settled",
        "ESCALATE_HUMAN",
        input.reason,
        "",
        input.result,
        "",
        JSON.stringify({
          gate: input.gate,
          decision: "ESCALATE_HUMAN",
          repo: input.repo,
          branch: input.branch,
          head_sha: input.headSha,
          ...(input.extraPayload ?? {}),
        }),
      );
      this.syncRunsTable();
    });
  }

  listBranchReleaseQaHistory(
    repo: string,
    branch: string,
    baseSha: string,
  ): {
    readonly rejectedRuns: readonly RunRecord[];
    readonly latestRejectedRun: RunRecord | null;
    readonly latestRejectedBlockingIds: readonly string[];
    readonly rejectedBlockingCounts: readonly number[];
    readonly waivedFindingIds: readonly string[];
    readonly rejectedSettlementMetaByRun: ReadonlyMap<
      string,
      {
        readonly droppedIds: ReadonlySet<string>;
        readonly downgradedIds: ReadonlySet<string>;
        readonly blockingIds: ReadonlySet<string>;
      }
    >;
  } {
    const allRuns = this.listRuns();
    const allRunsById = new Map<string, RunRecord>();
    for (const r of allRuns) allRunsById.set(r.run_id, r);
    const runs = allRuns
      .filter((r) => r.repo === repo && r.branch === branch && r.base_sha === baseSha && r.gate === "release-qa" && r.round > PRE_DISPATCH_ROUND)
      .sort((a, b) => a.round - b.round);
    const events = this.listEvents();
    const qaRunById = new Map<string, RunRecord>();
    let lastApprovedRound = 0;
    for (const r of runs) {
      qaRunById.set(r.run_id, r);
      if (r.decision === "APPROVED" || r.decision === "WAIVE_AND_MERGE") {
        lastApprovedRound = Math.max(lastApprovedRound, r.round);
      }
    }
    // A WAIVE_AND_MERGE arbitration settles on its own arbitration run linked via disputed_run_id;
    // resolve the arbitration run's recorded repo and head_sha and require an exact match with the disputed QA run (F1/F3).
    for (const ev of events) {
      if (ev.kind !== "settled") continue;
      if (ev.payload["gate"] === "arbitration" && ev.decision === "WAIVE_AND_MERGE") {
        const disputedId = typeof ev.payload["disputed_run_id"] === "string" ? ev.payload["disputed_run_id"] : null;
        if (disputedId === null) continue;
        const disputedRun = qaRunById.get(disputedId);
        if (!disputedRun) continue;
        const arbRun = allRunsById.get(ev.run_id);
        const evRepo = typeof ev.payload["repo"] === "string" ? ev.payload["repo"] : arbRun?.repo ?? null;
        const evHead = typeof ev.payload["head_sha"] === "string" ? ev.payload["head_sha"] : arbRun?.head_sha ?? null;
        if (evRepo !== null && evRepo !== repo) continue;
        if (!evHead || evHead !== disputedRun.head_sha) continue;
        lastApprovedRound = Math.max(lastApprovedRound, disputedRun.round);
      }
    }
    const activeCycleRuns = runs.filter((r) => r.round > lastApprovedRound);
    const runIds = new Set(activeCycleRuns.map((r) => r.run_id));
    const blockingIdsByRun = new Map<string, readonly string[]>();
    const blockingCountByRun = new Map<string, number>();
    const rejectedSettlementMetaByRun = new Map<
      string,
      {
        readonly droppedIds: ReadonlySet<string>;
        readonly downgradedIds: ReadonlySet<string>;
        readonly blockingIds: ReadonlySet<string>;
      }
    >();
    const waived = new Set<string>();

    const rejectedRuns = activeCycleRuns.filter((r) => r.decision === "REJECTED");
    const latestRejectedRun = rejectedRuns.length > 0 ? rejectedRuns[rejectedRuns.length - 1]! : null;
    const latestRejectedRunId = latestRejectedRun?.run_id ?? null;

    for (const ev of events) {
      if (ev.kind !== "settled") continue;
      if (ev.payload["gate"] === "release-qa" && runIds.has(ev.run_id) && ev.decision === "REJECTED") {
        const ids = Array.isArray(ev.payload["blockingFindingIds"])
          ? (ev.payload["blockingFindingIds"] as unknown[]).filter((x): x is string => typeof x === "string")
          : [];
        const droppedIds = new Set<string>();
        if (Array.isArray(ev.payload["dropped"])) {
          for (const d of ev.payload["dropped"] as unknown[]) {
            if (typeof d === "string") droppedIds.add(d);
            else if (typeof d === "object" && d !== null && typeof (d as Record<string, unknown>)["findingId"] === "string") {
              droppedIds.add(String((d as Record<string, unknown>)["findingId"]));
            }
          }
        }
        const downgradedIds = new Set<string>(
          Array.isArray(ev.payload["downgradedFollowUpIds"])
            ? (ev.payload["downgradedFollowUpIds"] as unknown[]).filter((x): x is string => typeof x === "string")
            : [],
        );
        const cnt = typeof ev.payload["blockingCount"] === "number" ? ev.payload["blockingCount"] : Math.max(1, ids.length);
        blockingIdsByRun.set(ev.run_id, ids);
        blockingCountByRun.set(ev.run_id, cnt);
        rejectedSettlementMetaByRun.set(ev.run_id, {
          droppedIds,
          downgradedIds,
          blockingIds: new Set(ids),
        });
      }
      // Scope waivers strictly to EXTEND/WAIVE_AND_MERGE arbitrations targeting the latest rejected run.
      if (
        ev.payload["gate"] === "arbitration" &&
        (ev.decision === "EXTEND" || ev.decision === "WAIVE_AND_MERGE") &&
        latestRejectedRunId !== null &&
        ev.payload["disputed_run_id"] === latestRejectedRunId
      ) {
        const wIds = ev.payload["waived_finding_ids"];
        if (Array.isArray(wIds)) {
          for (const id of wIds) {
            if (typeof id === "string" && /^F[1-9][0-9]*$/.test(id)) waived.add(id);
          }
        }
      }
    }

    const rejectedBlockingCounts = rejectedRuns.map((r) => blockingCountByRun.get(r.run_id) ?? 1);
    const latestRejectedBlockingIds = latestRejectedRun ? (blockingIdsByRun.get(latestRejectedRun.run_id) ?? []) : [];

    return {
      rejectedRuns,
      latestRejectedRun,
      latestRejectedBlockingIds,
      rejectedBlockingCounts,
      waivedFindingIds: [...waived],
      rejectedSettlementMetaByRun,
    };
  }

  findLatestApprovedHeadForBranchBase(
    repo: string,
    branch: string,
    baseSha: string,
  ): {
    readonly runId: string;
    readonly headSha: string;
    readonly verdict: "APPROVED" | "WAIVE_AND_MERGE";
  } | null {
    const allRuns = this.listRuns();
    const allRunsById = new Map<string, RunRecord>();
    for (const r of allRuns) allRunsById.set(r.run_id, r);
    const runs = allRuns
      .filter((r) => r.repo === repo && r.branch === branch && r.base_sha === baseSha && r.gate === "release-qa" && r.round > PRE_DISPATCH_ROUND)
      .sort((a, b) => a.round - b.round);
    if (runs.length === 0) return null;

    const qaRunById = new Map<string, RunRecord>();
    for (const r of runs) qaRunById.set(r.run_id, r);

    const events = this.listEvents();
    const settledApprovedByRunId = new Map<string, "APPROVED" | "WAIVE_AND_MERGE">();
    const waivedQaByRunId = new Map<string, "WAIVE_AND_MERGE">();

    for (const ev of events) {
      if (ev.kind !== "settled") continue;
      if (
        ev.payload["gate"] === "release-qa" &&
        qaRunById.has(ev.run_id) &&
        ev.payload["can_issue_attestation"] !== false &&
        (ev.decision === "APPROVED" || ev.decision === "WAIVE_AND_MERGE")
      ) {
        settledApprovedByRunId.set(ev.run_id, ev.decision);
      }
      if (
        ev.payload["gate"] === "arbitration" &&
        ev.decision === "WAIVE_AND_MERGE" &&
        ev.payload["can_issue_attestation"] !== false
      ) {
        const disputedId = typeof ev.payload["disputed_run_id"] === "string" ? ev.payload["disputed_run_id"] : null;
        if (disputedId === null) continue;
        const disputedRun = qaRunById.get(disputedId);
        if (!disputedRun) continue;
        const arbRun = allRunsById.get(ev.run_id);
        const evRepo = typeof ev.payload["repo"] === "string" ? ev.payload["repo"] : arbRun?.repo ?? null;
        const evHead = typeof ev.payload["head_sha"] === "string" ? ev.payload["head_sha"] : arbRun?.head_sha ?? null;
        if (evRepo !== repo) continue;
        if (!evHead || evHead !== disputedRun.head_sha) continue;
        waivedQaByRunId.set(disputedRun.run_id, "WAIVE_AND_MERGE");
      }
    }

    let best: { readonly runId: string; readonly headSha: string; readonly verdict: "APPROVED" | "WAIVE_AND_MERGE" } | null = null;
    for (const r of runs) {
      const settledVerdict = settledApprovedByRunId.get(r.run_id);
      if (settledVerdict) {
        best = { runId: r.run_id, headSha: r.head_sha, verdict: settledVerdict };
      } else if (waivedQaByRunId.has(r.run_id)) {
        best = { runId: r.run_id, headSha: r.head_sha, verdict: "WAIVE_AND_MERGE" };
      } else if (r.decision === "REJECTED") {
        best = null;
      }
    }
    return best;
  }

  findLatestApprovedRunByPatchId(repo: string, patchId: string): {
    readonly run_id: string;
    readonly verdict: "APPROVED" | "WAIVE_AND_MERGE";
  } | null {
    const events = this.listEvents();
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i]!;
      if (
        ev.kind === "attestation_issued" &&
        ev.payload["repo"] === repo &&
        ev.payload["patch_id"] === patchId &&
        (ev.payload["verdict"] === "APPROVED" || ev.payload["verdict"] === "WAIVE_AND_MERGE")
      ) {
        return {
          run_id: ev.run_id,
          verdict: ev.payload["verdict"],
        };
      }
      if (
        ev.kind === "settled" &&
        ev.payload["gate"] === "release-qa" &&
        ev.payload["repo"] === repo &&
        ev.payload["patch_id"] === patchId &&
        ev.payload["can_issue_attestation"] !== false &&
        (ev.decision === "APPROVED" || ev.decision === "WAIVE_AND_MERGE")
      ) {
        return {
          run_id: ev.run_id,
          verdict: ev.decision,
        };
      }
    }
    return null;
  }

  private syncRunsTable(): void {
    if (!this.inImmediateTx) {
      throw new Error("syncRunsTable must run inside an active IMMEDIATE transaction");
    }
    const projected = projectRunsFromEvents(this.listEvents());
    this.db.exec("DELETE FROM runs;");
    const insert = this.db.prepare(
      `INSERT INTO runs
        (run_id, repo, branch, base_sha, head_sha, gate, round, status,
         author_session_id, reviewer_session_id, decision, settle_token, settled_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const run of projected.values()) {
      insert.run(
        run.run_id,
        run.repo,
        run.branch,
        run.base_sha,
        run.head_sha,
        run.gate,
        run.round,
        run.status,
        run.author_session_id,
        run.reviewer_session_id,
        run.decision,
        run.settle_token,
        run.settled_at,
        run.updated_at,
      );
    }
  }

  private rowToRun(row: Record<string, unknown>): RunRecord {
    return {
      run_id: String(row["run_id"]),
      repo: String(row["repo"]),
      branch: String(row["branch"]),
      base_sha: String(row["base_sha"]),
      head_sha: String(row["head_sha"]),
      gate: String(row["gate"]) as RunRecord["gate"],
      round: Number(row["round"]),
      status: String(row["status"]) as RunRecord["status"],
      author_session_id: String(row["author_session_id"]),
      reviewer_session_id:
        row["reviewer_session_id"] === null ? null : String(row["reviewer_session_id"]),
      decision: row["decision"] === null ? null : (String(row["decision"]) as RunRecord["decision"]),
      settle_token: row["settle_token"] === null ? null : String(row["settle_token"]),
      settled_at: row["settled_at"] === null ? null : String(row["settled_at"]),
      updated_at: String(row["updated_at"]),
    };
  }

  dismissEscalation(
    runId: string,
    reason: string,
    at: string,
    repo?: string,
  ):
    | { readonly ok: true; readonly alreadyDismissed: boolean }
    | { readonly ok: false; readonly code: "RUN_NOT_FOUND" | "NOT_ESCALATED" | "AMBIGUOUS_RUN_ID" } {
    this.assertWritable();
    return this.withImmediateTransaction(() => {
      const run = this.getRun(runId);
      const events = this.listEvents(runId);
      if (!run && events.length === 0) {
        return { ok: false, code: "RUN_NOT_FOUND" };
      }
      const normalizedRepo = typeof repo === "string" ? repo.trim() : "";
      const escalatedEvents = events.filter(
        (ev) =>
          ev.result !== "escalation_dismissed" &&
          (ev.kind === "escalated" || ev.phase === "escalated" || ev.decision === "ESCALATE_HUMAN"),
      );
      const isEscalated =
        run?.status === "escalated" ||
        run?.decision === "ESCALATE_HUMAN" ||
        escalatedEvents.length > 0;
      if (!isEscalated) {
        return { ok: false, code: "NOT_ESCALATED" };
      }
      const repos = new Set<string>();
      if (run?.repo) repos.add(run.repo);
      for (const ev of escalatedEvents) {
        const evRepo = typeof ev.payload["repo"] === "string" ? ev.payload["repo"].trim() : "";
        if (evRepo) repos.add(evRepo);
      }
      if (repos.size > 1 && !normalizedRepo) {
        return { ok: false, code: "AMBIGUOUS_RUN_ID" };
      }
      const targetRepo = normalizedRepo || (repos.size === 1 ? [...repos][0]! : "");
      const relevantEscalated = targetRepo
        ? escalatedEvents.filter((ev) => {
            const evRepo = typeof ev.payload["repo"] === "string" ? ev.payload["repo"].trim() : "";
            return !evRepo || evRepo === targetRepo;
          })
        : escalatedEvents;
      const lastEscalatedSeq = relevantEscalated.reduce((max, ev) => Math.max(max, ev.seq), -1);
      const alreadyDismissed = events.some((ev) => {
        if (ev.result !== "escalation_dismissed" || ev.seq < lastEscalatedSeq) return false;
        const evRepo = typeof ev.payload["repo"] === "string" ? ev.payload["repo"].trim() : "";
        if (!targetRepo) return true;
        return evRepo ? evRepo === targetRepo : repos.size <= 1;
      });
      if (alreadyDismissed) {
        return { ok: true, alreadyDismissed: true };
      }
      this.db
        .prepare(
          `INSERT INTO events
            (run_id, at, phase, kind, decision, reason, evidence_ref, result, rollback_plan, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          runId,
          at,
          run?.status ?? "escalated",
          "state_changed",
          "",
          reason,
          "",
          "escalation_dismissed",
          "",
          JSON.stringify({ dismissed: true, ...(targetRepo ? { repo: targetRepo } : {}) }),
        );
      this.syncRunsTable();
      return { ok: true, alreadyDismissed: false };
    });
  }

  close(): void {
    this.db.close();
  }
}
