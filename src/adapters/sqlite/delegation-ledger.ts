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

function checkLease(sql: Sql, lease: DelegationLeaseRecord | null, leaseId: string, nowIso: string, repo: string | null): string | null {
  const name = `Delegation lease "${leaseId}"`;
  if (!lease) return `${name} no longer exists.`;
  if (lease.revokedAt !== null) return `${name} was revoked before Oracle returned.`;
  if (lease.expiresAt <= nowIso) return `${name} expired before Oracle returned.`;
  if (lease.requiresRenewal) return `${name} must be granted again.`;
  return activeLease(sql, nowIso, repo)?.leaseId === leaseId ? null : `${name} no longer applies to this repository.`;
}

/** The authority can end while Oracle works, so it is checked in the transaction that saves the decision (ADR-0022). */
export function settleDecision(sql: Sql, setting: (key: string) => string | null, { leaseId, scopeRepo, nowIso, caseRecord, decisionRecord }: DecisionSettlement): DecisionSettled {
  const isOwnerOnline = () => [...new Set([scopeRepo, caseRecord.repo, null].map(onlineOverrideSettingKey))].some((key) => isOnlineOverrideLive(parseOnlineOverrideSetting(setting(key)), Date.parse(nowIso)));
  const refusal = (lease: DelegationLeaseRecord | null): string | null => {
    if (setting("paused") === "1") return "owlgate dispatches were paused before decision settlement.";
    if (leaseId) return checkLease(sql, lease, leaseId, nowIso, scopeRepo ?? caseRecord.repo);
    return isOwnerOnline() ? "Online override became active before Oracle returned." : null;
  };
  return sql.transaction(() => {
    const lease = readLease(sql, leaseId), reason = refusal(lease);
    writeCase(sql, { ...caseRecord, status: reason ? "human" : "decided", updatedAt: nowIso });
    if (reason) return { settled: false, reason };
    DECISIONS.upsert(sql, decisionRecord);
    return { settled: true, lease };
  });
}
