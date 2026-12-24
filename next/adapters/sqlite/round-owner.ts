import { hostname } from "node:os";
import { isPlainObject } from "../../kernel/utils.js";
import { INTERRUPTED_SUFFIX } from "../../kernel/round-outcome.js";
import type { CaseRecord } from "../../ports/store.js";
import type { Sql } from "./sql.js";
import { CASES, writeCase } from "./tables.js";

export interface RecoveredInterruptedRound {
  readonly caseId: string;
  readonly round: number;
  readonly orcaDispatchId: string | null;
  readonly terminalHandle: string | null;
}

/** Stored as a setting for as long as a round runs. Other OwlGate versions read it too. */
interface Owner {
  readonly caseId: string; readonly round: number; readonly updatedAt: string; readonly host: string; readonly pid: number;
  readonly agent?: string; readonly previous: CaseRecord | null; readonly confirmedAt?: number;
}

const PREFIX = "round-owner:", CHECK_INTERVAL_MS = 60_000, UNCONFIRMED_AFTER_MS = 180_000;
const keyOf = (caseId: string): string => PREFIX + caseId;

function parseOwner(value: string | null): Partial<Owner> | null {
  try {
    const parsed: unknown = JSON.parse(value ?? "null");
    return isPlainObject(parsed) ? parsed : null;
  } catch { return null; }
}

/** The agent of a round that has no worker yet. */
export const ownerAgent = (value: string | null): string | null => {
  const agent = parseOwner(value)?.agent;
  return typeof agent === "string" && agent.trim() ? agent.trim().toLowerCase() : null;
};

function isGone(pid: number): boolean {
  try { process.kill(pid, 0); return false; } catch (err) { return (err as NodeJS.ErrnoException).code === "ESRCH"; }
}

const isCompleteOwner = (o: Partial<Owner> | null): o is Owner =>
  Number.isSafeInteger(o?.pid) && o!.pid! > 0 && Number.isInteger(o!.round) && typeof o!.updatedAt === "string" && typeof o!.caseId === "string";

/** An interrupted re-review leaves the case where it was before, so that its open findings still count. */
const isResumable = (previous: CaseRecord | null | undefined, { caseId, round }: Owner): previous is CaseRecord =>
  previous?.caseId === caseId && previous.round === round - 1 && ((previous.kind === "review" && previous.status === "block") || (previous.kind === "plan" && previous.status === "revise"));

/** Records which process runs a round, and closes the rounds of a process that has ended. */
export class RoundOwners {
  private readonly owned = new Map<string, string>();
  constructor(private readonly sql: Sql) {}

  private read(key: string): string | null {
    const value = this.sql.get("SELECT value FROM settings WHERE key = ?", key)?.["value"];
    return typeof value === "string" ? value : null;
  }

  /** Opens a round: marks the case running with this process as its owner, unless `refuse` finds a reason not to. */
  claim<T>(record: CaseRecord, agent: string | null, refuse: () => T | null): T | null {
    const { caseId, round, updatedAt } = record, key = keyOf(caseId);
    let value = "";
    const refused = this.sql.transaction(() => {
      const reason = refuse();
      if (reason) return reason;
      const row = round > 1 ? this.sql.get("SELECT * FROM cases WHERE case_id = ?", caseId) : undefined;
      value = JSON.stringify({ caseId, round, updatedAt, host: hostname(), pid: process.pid, ...(agent ? { agent } : {}), previous: row ? CASES.read(row) : null } satisfies Owner);
      writeCase(this.sql, record);
      this.sql.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);
      return null;
    });
    if (refused) return refused;
    if (this.owned.size === 0) process.once("exit", this.finishAll);
    this.owned.set(key, value);
    return null;
  }

  /** Closes a round without a result, unless its command has already settled it. */
  private finish(key: string, value: string): RecoveredInterruptedRound | null {
    const owner = JSON.parse(value) as Owner, { caseId, round, updatedAt, previous } = owner, now = new Date().toISOString();
    return this.sql.transaction(() => {
      if (this.read(key) !== value) return null;
      const interrupted = this.sql.run("UPDATE cases SET status='error', updated_at=? WHERE case_id=? AND round=? AND status='running' AND updated_at=?", now, caseId, round, updatedAt) > 0;
      this.sql.run("DELETE FROM settings WHERE key = ?", key);
      if (!interrupted) return null;
      if (isResumable(previous, owner)) writeCase(this.sql, { ...previous, updatedAt: now });
      this.sql.run("UPDATE rounds SET ended_at=?, reason=reason || ? WHERE case_id=? AND round=? AND ended_at IS NULL AND result IS NULL", now, INTERRUPTED_SUFFIX, caseId, round);
      const row = this.sql.get("SELECT orca_dispatch_id, terminal_handle FROM rounds WHERE case_id=? AND round=?", caseId, round);
      return { caseId, round, orcaDispatchId: (row?.["orca_dispatch_id"] as string | null | undefined) ?? null, terminalHandle: (row?.["terminal_handle"] as string | null | undefined) ?? null };
    });
  }

  private readonly finishAll = (): void => {
    for (const [key, value] of this.owned) this.finish(key, value);
    this.owned.clear();
  };

  /** Closes the rounds of processes on this computer that no longer run. */
  recover(): readonly RecoveredInterruptedRound[] {
    return this.sql.all("SELECT key, value FROM settings WHERE key LIKE ? ORDER BY key ASC", `${PREFIX}%`).flatMap(({ key, value }) => {
      const owner = parseOwner(value as string);
      return isCompleteOwner(owner) && owner.host === hostname() && key === keyOf(owner.caseId) && isGone(owner.pid) ? this.finish(key, value as string) ?? [] : [];
    });
  }

  /** Notes that the worker of an own round was seen alive, at most once a minute. */
  recordCheck(caseId: string, round: number, at: number): void {
    const key = keyOf(caseId), stored = this.owned.get(key), owner = parseOwner(stored ?? null);
    if (!stored || !owner || owner.round !== round || at - (owner.confirmedAt ?? 0) < CHECK_INTERVAL_MS) return;
    const value = JSON.stringify({ ...owner, confirmedAt: at });
    if (this.sql.run("UPDATE settings SET value=? WHERE key=? AND value=?", value, key, stored) > 0) this.owned.set(key, value);
  }

  /** Since when nothing has confirmed that a running case still runs. Undefined while it is recent. */
  unconfirmedSince(c: CaseRecord, now: number): string | undefined {
    if (c.status !== "running") return undefined;
    const owner = parseOwner(this.read(keyOf(c.caseId))), isOwn = owner?.caseId === c.caseId && owner.round === c.round && owner.updatedAt === c.updatedAt;
    const checked = isOwn && Number.isFinite(owner.confirmedAt) && owner.confirmedAt! <= now ? owner.confirmedAt! : 0, last = Math.max(Date.parse(c.updatedAt), checked);
    return now - last >= UNCONFIRMED_AFTER_MS ? new Date(last).toISOString() : undefined;
  }

  close(): void {
    process.off("exit", this.finishAll);
    this.finishAll();
  }
}
