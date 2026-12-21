import type { CaseStatus } from "../ports/store.js";
import { assertNever } from "./assert-never.js";
import { isPlainObject } from "./utils.js";

export type WorktreeBadgeStage = "plan" | "review" | "decide" | "arbitrate" | "human";

export type WorktreeBadgeStyle = "emoji" | "minimal" | "text";

export interface WorktreeBadgeConfig {
  readonly enabled: boolean;
  readonly style: WorktreeBadgeStyle;
}

export interface WorktreeBadgeLease {
  readonly worktreePath: string;
  readonly worktreeId: string;
  readonly caseId: string;
  readonly stage: WorktreeBadgeStage;
  readonly round: number;
  readonly originalDisplayName: string;
  readonly originalDisplayNameMode: "auto" | "fixed";
  readonly decoratedDisplayName: string;
  readonly appliedPrefix?: string;
  readonly fallbackAppliedPrefixes?: readonly string[];
  readonly markedUnread: boolean;
  readonly validWhileCaseStatus?: CaseStatus | (string & {});
  readonly validWhileCaseUpdatedAt?: string;
  readonly updatedAt: string;
  readonly expiresAt: string;
}

export type WorktreeDisplayRestore =
  | { readonly action: "restore_auto"; readonly displayName: "" }
  | { readonly action: "restore_fixed"; readonly displayName: string }
  | { readonly action: "noop" };

export const WORKTREE_BADGE_SETTING_KEY = "worktree_badge";
export const WORKTREE_BADGE_LEASE_PREFIX = "worktree_badge_lease:";
export const DEFAULT_WORKTREE_BADGE_CONFIG: WorktreeBadgeConfig = {
  enabled: true,
  style: "emoji",
};

const EMOJI_PREFIXES: Readonly<Record<WorktreeBadgeStage, string>> = {
  plan: "💡",
  review: "🔦",
  decide: "🧭",
  arbitrate: "🧭",
  human: "❗",
};

const MINIMAL_PREFIXES: Readonly<Record<WorktreeBadgeStage, string>> = {
  plan: "◇",
  review: "◎",
  decide: "◈",
  arbitrate: "◈",
  human: "❗",
};

const MANAGED_PREFIX_RE = /^(?:(?:💡|🔦|🧭|❗\uFE0F?|◇|◎|◈|\[(?:Plan(?:\s*R\d+)?|Rev(?:\s*R\d+)?|Decide|Arb|Human|方案(?:R\d+)?|审(?:R\d+)?|决策|仲裁|人工)\])\s+)/u;

export function isWorktreeBadgeStyle(value: unknown): value is WorktreeBadgeStyle {
  return value === "emoji" || value === "minimal" || value === "text";
}

const isWorktreeBadgeStage = (value: unknown): value is WorktreeBadgeStage =>
  value === "plan" || value === "review" || value === "decide" || value === "arbitrate" || value === "human";

export function parseWorktreeBadgeConfig(raw: string | null | undefined): WorktreeBadgeConfig {
  if (!raw || !raw.trim()) return DEFAULT_WORKTREE_BADGE_CONFIG;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return DEFAULT_WORKTREE_BADGE_CONFIG;
    const enabled = typeof parsed["enabled"] === "boolean" ? parsed["enabled"] : DEFAULT_WORKTREE_BADGE_CONFIG.enabled;
    const style = isWorktreeBadgeStyle(parsed["style"]) ? parsed["style"] : DEFAULT_WORKTREE_BADGE_CONFIG.style;
    return { enabled, style };
  } catch {
    return DEFAULT_WORKTREE_BADGE_CONFIG;
  }
}

export function parseWorktreeBadgeLease(raw: string | null | undefined): WorktreeBadgeLease | null {
  if (!raw || !raw.trim()) return null;
  try {
    const o: unknown = JSON.parse(raw);
    if (!isPlainObject(o)) return null;
    const str = (k: string): string | null => {
      const v = o[k];
      return typeof v === "string" ? v : null;
    };
    const worktreePath = str("worktreePath");
    const worktreeId = str("worktreeId");
    const caseId = str("caseId");
    const stage = str("stage");
    const originalDisplayName = str("originalDisplayName");
    const originalDisplayNameMode = str("originalDisplayNameMode");
    const decoratedDisplayName = str("decoratedDisplayName");
    const updatedAt = str("updatedAt");
    const expiresAt = str("expiresAt");
    const round = typeof o["round"] === "number" && Number.isFinite(o["round"]) ? Math.max(1, Math.floor(o["round"])) : 1;
    if (
      !worktreePath || !worktreeId || !caseId || !isWorktreeBadgeStage(stage) ||
      originalDisplayName === null || (originalDisplayNameMode !== "auto" && originalDisplayNameMode !== "fixed") ||
      !decoratedDisplayName || !updatedAt || !expiresAt
    ) {
      return null;
    }
    const appliedPrefix = str("appliedPrefix");
    const fallbackAppliedPrefixes = Array.isArray(o["fallbackAppliedPrefixes"])
      ? [...new Set(o["fallbackAppliedPrefixes"].filter((v): v is string => typeof v === "string" && v.length > 0))]
      : [];
    const validWhileCaseStatus = str("validWhileCaseStatus");
    const validWhileCaseUpdatedAt = str("validWhileCaseUpdatedAt");
    return {
      worktreePath,
      worktreeId,
      caseId,
      stage,
      round,
      originalDisplayName,
      originalDisplayNameMode,
      decoratedDisplayName,
      ...(appliedPrefix ? { appliedPrefix } : {}),
      ...(fallbackAppliedPrefixes.length > 0 ? { fallbackAppliedPrefixes } : {}),
      markedUnread: o["markedUnread"] === true,
      ...(validWhileCaseStatus ? { validWhileCaseStatus } : {}),
      ...(validWhileCaseUpdatedAt ? { validWhileCaseUpdatedAt } : {}),
      updatedAt,
      expiresAt,
    };
  } catch {
    return null;
  }
}

export function formatWorktreeBadgePrefix(
  stage: WorktreeBadgeStage,
  style: WorktreeBadgeStyle,
  round?: number,
): string {
  switch (style) {
    case "emoji": return EMOJI_PREFIXES[stage];
    case "minimal": return MINIMAL_PREFIXES[stage];
    case "text": {
      const r = typeof round === "number" && Number.isFinite(round) && round > 0 ? Math.floor(round) : null;
      switch (stage) {
        case "plan": return r && r > 1 ? `[Plan R${r}]` : "[Plan]";
        case "review": return r ? `[Rev R${r}]` : "[Rev]";
        case "decide": return "[Decide]";
        case "arbitrate": return "[Arb]";
        case "human": return "[Human]";
        default: return assertNever(stage, "unexpected WorktreeBadgeStage");
      }
    }
    default: return assertNever(style, "unexpected WorktreeBadgeStyle");
  }
}

export function stripManagedWorktreeBadgePrefix(displayName: string): string {
  let out = displayName;
  while (MANAGED_PREFIX_RE.test(out)) {
    out = out.replace(MANAGED_PREFIX_RE, "");
  }
  return out;
}

export function formatDecoratedWorktreeDisplay(
  originalDisplayName: string,
  stage: WorktreeBadgeStage,
  style: WorktreeBadgeStyle,
  round?: number,
): { readonly decoratedDisplayName: string; readonly appliedPrefix: string } {
  const prefix = formatWorktreeBadgePrefix(stage, style, round);
  if (!originalDisplayName) return { decoratedDisplayName: prefix, appliedPrefix: prefix };
  const appliedPrefix = `${prefix} `;
  return { decoratedDisplayName: `${appliedPrefix}${originalDisplayName}`, appliedPrefix };
}

export function resolveOwnedLeasePrefix(lease: WorktreeBadgeLease): string | null {
  if (lease.appliedPrefix) return lease.appliedPrefix;
  if (lease.originalDisplayName && lease.decoratedDisplayName.endsWith(lease.originalDisplayName)) {
    const p = lease.decoratedDisplayName.slice(0, lease.decoratedDisplayName.length - lease.originalDisplayName.length);
    if (p.length > 0) return p;
  }
  const match = MANAGED_PREFIX_RE.exec(lease.decoratedDisplayName);
  return match?.[0] ?? null;
}

export function resolveOwnedLeasePrefixes(lease: WorktreeBadgeLease): readonly string[] {
  const primary = resolveOwnedLeasePrefix(lease);
  const seen = new Set<string>();
  const out: string[] = [];
  if (primary) {
    seen.add(primary);
    out.push(primary);
  }
  for (const prefix of lease.fallbackAppliedPrefixes ?? []) {
    if (prefix && !seen.has(prefix)) {
      seen.add(prefix);
      out.push(prefix);
    }
  }
  return out;
}

export function extractUserBaselineFromCurrent(
  currentDisplayName: string,
  currentMode: "auto" | "fixed",
  existingLease: WorktreeBadgeLease | null,
): { readonly originalDisplayName: string; readonly originalDisplayNameMode: "auto" | "fixed" } {
  if (!existingLease) {
    return { originalDisplayName: currentDisplayName, originalDisplayNameMode: currentMode };
  }
  if (currentMode === "auto") {
    return { originalDisplayName: currentDisplayName, originalDisplayNameMode: "auto" };
  }
  if (currentDisplayName === existingLease.decoratedDisplayName) {
    return {
      originalDisplayName: existingLease.originalDisplayName,
      originalDisplayNameMode: existingLease.originalDisplayNameMode,
    };
  }
  if (currentDisplayName === existingLease.originalDisplayName) {
    return { originalDisplayName: currentDisplayName, originalDisplayNameMode: "fixed" };
  }
  for (const ownedPrefix of resolveOwnedLeasePrefixes(existingLease)) {
    if (currentDisplayName === `${ownedPrefix}${existingLease.originalDisplayName}`) {
      return {
        originalDisplayName: existingLease.originalDisplayName,
        originalDisplayNameMode: existingLease.originalDisplayNameMode,
      };
    }
    if (currentDisplayName.startsWith(ownedPrefix)) {
      return { originalDisplayName: currentDisplayName.slice(ownedPrefix.length), originalDisplayNameMode: "fixed" };
    }
  }
  return { originalDisplayName: currentDisplayName, originalDisplayNameMode: "fixed" };
}

export function computeRestoredWorktreeDisplay(
  currentDisplayName: string,
  lease: WorktreeBadgeLease,
): WorktreeDisplayRestore {
  if (currentDisplayName === lease.decoratedDisplayName) {
    if (lease.originalDisplayNameMode === "auto") return { action: "restore_auto", displayName: "" };
    return { action: "restore_fixed", displayName: lease.originalDisplayName };
  }
  if (currentDisplayName === lease.originalDisplayName) {
    return { action: "noop" };
  }
  for (const ownedPrefix of resolveOwnedLeasePrefixes(lease)) {
    if (currentDisplayName === `${ownedPrefix}${lease.originalDisplayName}`) {
      if (lease.originalDisplayNameMode === "auto") return { action: "restore_auto", displayName: "" };
      return { action: "restore_fixed", displayName: lease.originalDisplayName };
    }
    if (currentDisplayName.startsWith(ownedPrefix)) {
      return { action: "restore_fixed", displayName: currentDisplayName.slice(ownedPrefix.length) };
    }
  }
  return { action: "noop" };
}

export function reviewTabName(repo: string, caseId: string, activeRepos: readonly string[]): string {
  const leaf = repo.split("/").at(-1)?.trim();
  const shortId = caseId.replace(/^rev-/, "");
  if (!leaf) return shortId;
  return activeRepos.some(other => other.split("/").at(-1)?.trim() === leaf) ? leaf + " · " + shortId : leaf;
}

export function formatWorkerTerminalTitle(
  kind: "plan" | "review" | "decide" | "arbitrate",
  round: number,
  settled?: "block" | "revise" | "human",
  repo?: string,
): string {
  const r = Math.max(1, Math.floor(round || 1));
  const name = kind === "review" ? repo?.split("/").at(-1)?.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim() : undefined;
  if (settled !== undefined) {
    switch (settled) {
      case "human": return `${name || "OwlGate"} · Human`;
      case "block": return `${name || "OwlGate"} · Review blocked R${r}`;
      case "revise": return r > 1 ? `OwlGate · Plan revise R${r}` : "OwlGate · Plan revise";
      default: return assertNever(settled, "unexpected settled terminal status");
    }
  }
  switch (kind) {
    case "plan": return r > 1 ? `OwlGate · Plan R${r}` : "OwlGate · Plan";
    case "review": return name ? `${name} · Review R${r}` : `OwlGate · Reviewing R${r}`;
    case "decide": return "OwlGate · Deciding";
    case "arbitrate": return "OwlGate · Arbitrating";
    default: return assertNever(kind, "unexpected worker terminal kind");
  }
}
