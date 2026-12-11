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
  readonly markedUnread: boolean;
  readonly validWhileCaseStatus?: string;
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

const VALID_STYLES = new Set<WorktreeBadgeStyle>(["emoji", "minimal", "text"]);
const VALID_STAGES = new Set<WorktreeBadgeStage>(["plan", "review", "decide", "arbitrate", "human"]);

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
  return typeof value === "string" && VALID_STYLES.has(value as WorktreeBadgeStyle);
}

export function parseWorktreeBadgeConfig(raw: string | null | undefined): WorktreeBadgeConfig {
  if (!raw || !raw.trim()) return DEFAULT_WORKTREE_BADGE_CONFIG;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULT_WORKTREE_BADGE_CONFIG;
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
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== "object" || Array.isArray(o)) return null;
    const str = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : null);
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
      !worktreePath || !worktreeId || !caseId || !stage || !VALID_STAGES.has(stage as WorktreeBadgeStage) ||
      originalDisplayName === null || (originalDisplayNameMode !== "auto" && originalDisplayNameMode !== "fixed") ||
      !decoratedDisplayName || !updatedAt || !expiresAt
    ) {
      return null;
    }
    const appliedPrefix = str("appliedPrefix");
    const validWhileCaseStatus = str("validWhileCaseStatus");
    const validWhileCaseUpdatedAt = str("validWhileCaseUpdatedAt");
    return {
      worktreePath,
      worktreeId,
      caseId,
      stage: stage as WorktreeBadgeStage,
      round,
      originalDisplayName,
      originalDisplayNameMode,
      decoratedDisplayName,
      ...(appliedPrefix ? { appliedPrefix } : {}),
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
  if (style === "emoji") return EMOJI_PREFIXES[stage];
  if (style === "minimal") return MINIMAL_PREFIXES[stage];
  const r = typeof round === "number" && Number.isFinite(round) && round > 0 ? Math.floor(round) : null;
  if (stage === "plan") return r && r > 1 ? `[Plan R${r}]` : "[Plan]";
  if (stage === "review") return r ? `[Rev R${r}]` : "[Rev]";
  if (stage === "decide") return "[Decide]";
  if (stage === "arbitrate") return "[Arb]";
  return "[Human]";
}

export function stripManagedWorktreeBadgePrefix(displayName: string): string {
  let out = displayName;
  while (MANAGED_PREFIX_RE.test(out)) {
    out = out.replace(MANAGED_PREFIX_RE, "");
  }
  return out;
}

export function applyWorktreeBadgePrefix(
  baseName: string,
  stage: WorktreeBadgeStage,
  style: WorktreeBadgeStyle,
  round?: number,
): string {
  const cleanBase = stripManagedWorktreeBadgePrefix(baseName).trim();
  const prefix = formatWorktreeBadgePrefix(stage, style, round);
  return cleanBase ? `${prefix} ${cleanBase}` : prefix;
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
  const ownedPrefix = resolveOwnedLeasePrefix(existingLease);
  const stripped = ownedPrefix && currentDisplayName.startsWith(ownedPrefix)
    ? currentDisplayName.slice(ownedPrefix.length)
    : currentDisplayName;
  return { originalDisplayName: stripped, originalDisplayNameMode: "fixed" };
}

export function computeRestoredWorktreeDisplay(
  currentDisplayName: string,
  lease: WorktreeBadgeLease,
): WorktreeDisplayRestore {
  if (currentDisplayName === lease.decoratedDisplayName) {
    if (lease.originalDisplayNameMode === "auto") return { action: "restore_auto", displayName: "" };
    return { action: "restore_fixed", displayName: lease.originalDisplayName };
  }
  const ownedPrefix = resolveOwnedLeasePrefix(lease);
  if (ownedPrefix && currentDisplayName.startsWith(ownedPrefix)) {
    return { action: "restore_fixed", displayName: currentDisplayName.slice(ownedPrefix.length) };
  }
  return { action: "noop" };
}

export function formatWorkerTerminalTitle(
  kind: "plan" | "review" | "decide" | "arbitrate",
  round: number,
  settled?: "block" | "revise" | "human",
): string {
  const r = Math.max(1, Math.floor(round || 1));
  if (settled === "human") return "OwlGate · Human";
  if (settled === "block") return `OwlGate · Review blocked R${r}`;
  if (settled === "revise") return r > 1 ? `OwlGate · Plan revise R${r}` : "OwlGate · Plan revise";
  if (kind === "plan") return r > 1 ? `OwlGate · Plan R${r}` : "OwlGate · Plan";
  if (kind === "review") return `OwlGate · Reviewing R${r}`;
  if (kind === "decide") return "OwlGate · Deciding";
  return "OwlGate · Arbitrating";
}
