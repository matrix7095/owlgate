import { isOnlineOverrideLive, onlineOverrideSettingKey, parseOnlineOverrideSetting } from "../../kernel/delegation-time.js";
import type { CaseRecord, DelegationDecisionRecord, DelegationLeaseRecord } from "../../ports/store.js";
import type { Sql } from "./sql.js";
import { DECISIONS, LEASES, writeCase } from "./tables.js";

export interface DecisionSettlement { readonly scopeRepo?: string | null; readonly leaseId: string | null; readonly nowIso: string; readonly caseRecord: CaseRecord; readonly decisionRecord: DelegationDecisionRecord }
export type DecisionSettled = { readonly settled: true; readonly lease: DelegationLeaseRecord | null } | { readonly settled: false; readonly reason: string };

export function activeLease(sql: Sql, nowIso: string, repo?: string | null): DelegationLeaseRecord | null {
  const live = sql.all("SELECT * FROM delegation_leases WHERE revoked_at IS NULL AND expires_at > ? ORDER BY granted_at DESC, rowid DESC", nowIso).map(LEASES.read);
  return (repo ? live.find((l) => l.scopeType === "repo" && l.repo === repo) : undefined) ?? live.find((l) => l.scopeType === "global") ?? null;
}

/** Without a repository every lease ends. */
export const revokeLeases = (sql: Sql, nowIso: string, repo?: string | null): number =>
  sql.run(`UPDATE delegation_leases SET revoked_at = ? WHERE revoked_at IS NULL AND expires_at > ?${repo ? " AND scope_type = 'repo' AND repo = ?" : ""}`, nowIso, nowIso, ...(repo ? [repo] : []));

const readLease = (sql: Sql, leaseId: string | null): DelegationLeaseRecord | null => {
  const row = leaseId ? sql.get("SELECT * FROM delegation_leases WHERE lease_id = ?", leaseId) : undefined;
  return row ? LEASES.read(row) : null;
};

/** Takes one decision from the lease. Returns why that is not possible. */
function spendLease(sql: Sql, leaseId: string, nowIso: string): string | null {
  const spent = sql.run("UPDATE delegation_leases SET used_decisions = used_decisions + 1 WHERE lease_id = ? AND revoked_at IS NULL AND expires_at > ? AND used_decisions < max_decisions", leaseId, nowIso);
  if (spent === 1) return null;
  const lease = readLease(sql, leaseId), name = `Delegation lease "${leaseId}"`;
  if (!lease) return `${name} no longer exists.`;
  if (lease.revokedAt !== null) return `${name} was revoked before Oracle returned.`;
  if (lease.expiresAt <= nowIso) return `${name} expired before Oracle returned.`;
  return `${name} budget was exhausted (${lease.usedDecisions}/${lease.maxDecisions}) by a concurrent decision.`;
}

/** The authority can end while Oracle works, so it is checked in the transaction that saves the decision (ADR-0022). */
export function settleDecision(sql: Sql, setting: (key: string) => string | null, { leaseId, scopeRepo, nowIso, caseRecord, decisionRecord }: DecisionSettlement): DecisionSettled {
  const isOwnerOnline = () => [...new Set([scopeRepo, caseRecord.repo, null].map(onlineOverrideSettingKey))].some((key) => isOnlineOverrideLive(parseOnlineOverrideSetting(setting(key)), Date.parse(nowIso)));
  const refusal = (): string | null => {
    if (setting("paused") === "1") return "owlgate dispatches were paused before decision settlement.";
    if (leaseId) return spendLease(sql, leaseId, nowIso);
    return isOwnerOnline() ? "Online override became active before Oracle returned." : null;
  };
  return sql.transaction(() => {
    const reason = refusal();
    writeCase(sql, { ...caseRecord, status: reason ? "human" : "decided", updatedAt: nowIso });
    if (reason) return { settled: false, reason };
    DECISIONS.upsert(sql, decisionRecord);
    return { settled: true, lease: readLease(sql, leaseId) };
  });
}
