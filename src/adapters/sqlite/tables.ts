import type { CaseRecord, DelegationDecisionRecord, DelegationLeaseRecord, FindingRecord, RoundRecord } from "../../ports/store.js";
import { normalizeWorktreePath } from "../fs/path.js";
import type { Row, Sql, SqlValue } from "./sql.js";

/** How a later write treats a column: `set` replaces it, `fixed` keeps the first value, `keep` replaces it unless the new value is null. */
type ColumnRule = "key" | "set" | "fixed" | "keep";

export interface Table<T> {
  readonly read: (row: Row) => T;
  readonly upsert: (sql: Sql, record: T) => void;
}

const columnOf = (property: string): string => property.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Describes a table once for reads and writes. The column of `caseId` is `case_id`. */
function table<T extends object>(name: string, rules: { readonly [K in keyof T]-?: ColumnRule }): Table<T> {
  const properties = Object.keys(rules) as (keyof T & string)[], columns = properties.map(columnOf), withRule = (rule: ColumnRule) => properties.filter((p) => rules[p] === rule).map(columnOf);
  const changes = [...withRule("set").map((c) => `${c}=excluded.${c}`), ...withRule("keep").map((c) => `${c}=COALESCE(excluded.${c}, ${name}.${c})`)];
  const statement = `INSERT INTO ${name} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")}) ON CONFLICT(${withRule("key").join(", ")}) DO UPDATE SET ${changes.join(", ")}`;
  return {
    read: (row) => Object.fromEntries(properties.map((p, i) => [p, row[columns[i]!] ?? null])) as T,
    upsert: (sql, record) => { sql.run(statement, ...properties.map((p) => (record[p] ?? null) as SqlValue)); },
  };
}

export const CASES = table<Omit<CaseRecord, "unconfirmedSince">>("cases", {
  caseId: "key", role: "set", kind: "set", repo: "set", branch: "set", worktreePath: "set", status: "set", round: "set", baseSha: "set", lastReviewedSha: "set",
  planPath: "set", planHash: "set", createdAt: "fixed", updatedAt: "set",
});
/** Every path of a worktree is stored in one spelling, because queries compare it as text. */
export const writeCase = (sql: Sql, record: CaseRecord): void => CASES.upsert(sql, { ...record, worktreePath: normalizeWorktreePath(record.worktreePath) });
export const ROUNDS = table<RoundRecord>("rounds", {
  caseId: "key", round: "key", headSha: "set", trigger: "set", ruleIndex: "set", reason: "set", agent: "set", model: "set", effort: "set", family: "set", cliVersion: "keep", promptHash: "keep",
  orcaRunId: "set", orcaTaskId: "set", orcaDispatchId: "set", terminalHandle: "set", sessionId: "set", result: "set", startedAt: "set", endedAt: "set",
});
export const FINDINGS = table<FindingRecord>("findings", {
  caseId: "key", findingId: "key", firstRound: "fixed", lastRound: "set", severity: "set", file: "set", line: "set", claim: "set", acceptanceCriteria: "keep", rubricId: "keep",
  status: "set", dispute: "set", rulingReason: "set",
});
// Keep old rows intact. Older readers refuse the 0/0 pair and older writers only issued positive limits.
type LeaseRow = Omit<DelegationLeaseRecord, "requiresRenewal"> & { readonly maxDecisions: number; readonly usedDecisions: number };
const leaseRows = table<LeaseRow>("delegation_leases", {
  leaseId: "key", scopeType: "set", repo: "set", maxDecisions: "fixed", usedDecisions: "fixed", grantedAt: "fixed", expiresAt: "set", revokedAt: "set",
});
export const LEASES: Table<DelegationLeaseRecord> = {
  read(row) {
    const { maxDecisions, usedDecisions, ...lease } = leaseRows.read(row);
    return maxDecisions === 0 && usedDecisions === 0 ? lease : { ...lease, requiresRenewal: true };
  },
  upsert(sql, record) { leaseRows.upsert(sql, { ...record, maxDecisions: 0, usedDecisions: 0 }); },
};
export const DECISIONS = table<DelegationDecisionRecord>("delegation_decisions", {
  caseId: "key", leaseId: "set", route: "set", optionId: "set", confidence: "set", rationale: "set", compensationJson: "set", reviewStatus: "set", reviewedAt: "set", createdAt: "fixed",
});

/** Groups rows of one case after the other, in the order of the query. */
export function readByCase<T extends { readonly caseId: string }>(from: Table<T>, rows: readonly Row[]): Map<string, T[]> {
  const byCase = new Map<string, T[]>();
  for (const record of rows.map(from.read)) {
    const list = byCase.get(record.caseId);
    if (list) list.push(record); else byCase.set(record.caseId, [record]);
  }
  return byCase;
}

/** Newest first, as the lists of cases and decisions need it. An empty value does not filter. */
export function selectRecent<T>(sql: Sql, name: string, from: Table<T>, filters: readonly (readonly [clause: string, value: SqlValue | undefined])[], time: { readonly column: string; readonly since?: string | undefined }, limit?: number): T[] {
  // A plain comparison of text would put times with different precision in the wrong order.
  const order = time.since ? `julianday(${time.column})` : time.column;
  const used = [...filters, [`julianday(${time.column}) >= julianday(?)`, time.since] as const].filter((f): f is readonly [string, SqlValue] => Boolean(f[1]));
  const where = used.length > 0 ? `WHERE ${used.map(([clause]) => clause).join(" AND ")}` : "", params = used.map(([, value]) => value);
  return sql.all(`SELECT * FROM ${name} ${where} ORDER BY ${order} DESC, rowid DESC ${limit ? "LIMIT ?" : ""}`, ...params, ...(limit ? [Math.max(1, Math.floor(limit))] : [])).map(from.read);
}
