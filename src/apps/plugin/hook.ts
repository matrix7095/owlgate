import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import type { OrcaToolBeforeEvent } from "orca/worker";
import { expandLeadingTilde, normalizeWorktreePath } from "../../adapters/fs/path.js";
import { resolveCurrentBranch, resolveRepoRoot } from "../../adapters/git/index.js";
import { findForcePushTargets, matchGatedShellCommands } from "../../kernel/hook-match.js";
import type { PolicyEvent } from "../../kernel/policy.js";
import { evaluateLocalReviewGate, type ReviewGateResult } from "../../usecases/push/gate.js";
import { type GateNoticeItem } from "../../usecases/push/notices.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "./i18n/index.js";

const FORCE_PUSH_DENY =
  "owlgate: Force-pushing the default branch (main/master) by an Agent is blocked under L2 red-line protection. Run it yourself in your own terminal if needed.";

/** The folder that a command works in after its directory changes. Null when that is unknown or missing. */
function targetFolder(dirs: readonly string[], cwd: string | null): string | null {
  const paths = [...(cwd ? [cwd] : []), ...dirs.map((dir) => expandLeadingTilde(dir, homedir()))];
  const target = paths.some((path) => isAbsolute(path)) ? resolve(...paths) : null;
  if (!target || !existsSync(target)) return null;
  // A linked checkout has a .git file, while the primary checkout has a directory.
  return basename(target) === ".git" ? dirname(target) : target;
}

/** The checkout that a command pushes, or the caller's own when the command does not lead to another one. */
function pushedCheckout(dirs: readonly string[], cwd: string): string {
  for (const folder of [targetFolder(dirs, cwd), cwd]) {
    try { if (folder) return resolveRepoRoot(folder); } catch { /* Not in a checkout. */ }
  }
  return cwd;
}

/** Red line, separate from review reminders: an agent never force-pushes main/master. */
function forcePushesDefaultBranch(command: string, cwd: string | null): boolean {
  return findForcePushTargets(command).some(({ dirs, branch }) => {
    if (branch === "default") return true;
    const checkout = targetFolder(dirs, cwd) ?? cwd;
    if (!checkout) return false;
    try { return /^(?:main|master)$/.test(resolveCurrentBranch(checkout)); } catch { return false; }
  });
}

export interface ToolBeforeHookOptions {
  readonly repoRoot?: string;
  readonly v1DbPath?: string;
  readonly locale?: SupportedLocale;
  readonly resolveWorkspacePath?: (workspaceId: string) => string | undefined;
  readonly onNotify?: (title: string, body: string) => void;
}

const POLICY_TEST_HINT_SUFFIX = ". Fix it and run `owlgate policy test` to verify.";

const POLICY_RELAX_MAP: Readonly<Record<string, (p: Record<string, never>, o: { locale: SupportedLocale }) => string>> = {
  "gate-relaxation: L2 rules removed or weakened": m.gate_relax_l2_rules,
  "gate-relaxation: L2 human escalation rule removed or weakened": m.gate_relax_l2_human,
  "gate-relaxation: skip rule added or broadened": m.gate_relax_skip_rule,
  "gate-relaxation: delegation.enabled re-enabled over disabled baseline": m.gate_relax_delegation_enabled,
  "gate-relaxation: delegation.allowed_paths removed or emptied": m.gate_relax_delegation_paths_removed,
  "gate-relaxation: delegation.allowed_paths broadened beyond baseline": m.gate_relax_delegation_paths_broadened,
};

function formatPolicyRelaxation(raw: string, locale: SupportedLocale): string {
  const trimmed = raw.trim();
  const o = { locale };
  const exact = POLICY_RELAX_MAP[trimmed];
  if (exact) return exact({}, o);
  const cf = /^gate-relaxation: cross_family\.(reviewer|oracle) weakened \(([^)]+) -> ([^)]+)\)$/.exec(trimmed);
  return cf ? m.gate_relax_cross_family({ role: cf[1]!, prev: cf[2]!, next: cf[3]! }, o) : trimmed;
}

const formatRelaxationList = (items: readonly string[], locale: SupportedLocale): string =>
  items.map((item) => formatPolicyRelaxation(item, locale)).join(locale === "zh-CN" ? "；" : "; ");

const POLICY_ERR_RULES: readonly [RegExp, (match: RegExpExecArray, locale: SupportedLocale) => string][] = [
  [/^Repo policy (.+?) cannot relax global delegation boundary: ([\s\S]+)$/, (r, l) => m.gate_policy_err_delegation_conflict({ path: r[1]!, detail: formatRelaxationList(r[2]!.split(/\s*;\s*/).filter(Boolean), l) }, { locale: l })],
  [/^Global policy (.+?) cannot remove the L2 human escalation rule \(INV-18\)\.?$/, (r, l) => m.gate_policy_err_l2_human_removed({ path: r[1]! }, { locale: l })],
  [/^Invalid repo policy (.+?): personal delegation keys \(([^)]+)\) must be configured in global policy only\.?$/, (r, l) => m.gate_policy_err_forbidden_repo_keys({ path: r[1]!, keys: r[2]! }, { locale: l })],
  [/^Invalid policy config in (.+?): invalid IANA timezone "([^"]+)"\.?$/, (r, l) => m.gate_policy_err_invalid_timezone({ path: r[1]!, timezone: r[2]! }, { locale: l })],
  [/^Built-in default policy not found \(expected policy\/default\.yaml\)\.?$/, (_r, l) => m.gate_policy_err_default_missing({}, { locale: l })],
  [/^Invalid YAML syntax in (.+?): ([\s\S]+)$/, (r, l) => m.gate_policy_err_yaml({ path: r[1]!, detail: r[2]! }, { locale: l })],
  [/^Failed to read policy file (.+?): ([\s\S]+)$/, (r, l) => m.gate_policy_err_io({ path: r[1]!, detail: r[2]! }, { locale: l })],
  [/^Invalid merged policy after global layer (.+?): ([\s\S]+)$/, (r, l) => m.gate_policy_err_merged_global({ path: r[1]!, detail: r[2]! }, { locale: l })],
  [/^Invalid merged policy config in (.+?): ([\s\S]+)$/, (r, l) => m.gate_policy_err_merged_config({ path: r[1]!, detail: r[2]! }, { locale: l })],
  [/^Invalid policy config in (.+?): ([\s\S]+)$/, (r, l) => m.gate_policy_err_invalid_config({ path: r[1]!, detail: r[2]! }, { locale: l })],
];

function formatPolicyLoadError(raw: string, locale: SupportedLocale): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const hasTestHint = trimmed.endsWith(POLICY_TEST_HINT_SUFFIX);
  const core = hasTestHint ? trimmed.slice(0, -POLICY_TEST_HINT_SUFFIX.length).trim() : trimmed;
  let translated = core;
  for (const [re, fmt] of POLICY_ERR_RULES) {
    const hit = re.exec(core);
    if (hit) { translated = fmt(hit, locale); break; }
  }
  return hasTestHint
    ? m.gate_notify_invalid_policy_allow_body({ error: translated.replace(/[.。]+$/, "") }, { locale })
    : translated;
}

function formatGateNoticeItem(
  item: GateNoticeItem,
  locale: SupportedLocale,
): { readonly title: string; readonly body: string } {
  const o = { locale };
  switch (item.kind) {
    case "invalid_layer": {
      const errText = formatPolicyLoadError(item.error, locale).replace(/[.。]+$/, "");
      return {
        title: item.layer === "global"
          ? m.gate_notify_invalid_global_title({}, o)
          : m.gate_notify_invalid_primary_title({}, o),
        body: m.gate_notify_invalid_layer_body({ error: errText, path: item.path }, o),
      };
    }
    case "relaxed_layer": {
      const detail = formatRelaxationList(item.relaxations, locale);
      return item.layer === "global"
        ? { title: m.gate_notify_global_relaxed_title({}, o), body: m.gate_notify_global_relaxed_body({ path: item.path, detail }, o) }
        : { title: m.gate_notify_primary_relaxed_title({}, o), body: m.gate_notify_primary_relaxed_body({ path: item.path, detail }, o) };
    }
    case "delegation_conflict":
      return {
        title: item.blocking
          ? m.gate_notify_delegation_conflict_blocking_title({}, o)
          : m.gate_notify_delegation_conflict_enforcing_title({}, o),
        body: formatPolicyLoadError(item.error, locale),
      };
    case "invalid_policy_allow": {
      const hasEmbeddedHint = item.error.trim().endsWith(POLICY_TEST_HINT_SUFFIX);
      const errText = formatPolicyLoadError(item.error, locale);
      return {
        title: m.gate_notify_invalid_policy_allow_title({}, o),
        body: item.includeTestHint && !hasEmbeddedHint
          ? m.gate_notify_invalid_policy_allow_body({ error: errText.replace(/[.。]+$/, "") }, o)
          : errText,
      };
    }
    case "clean_sync_carry_forward":
      return {
        title: m.gate_notify_carry_forward_title({ sha7: item.sha7 }, o),
        body: m.gate_notify_carry_forward_body({ caseId: item.caseId, sha7: item.sha7 }, o),
      };
  }
}

export function formatGateNotification(
  gate: Pick<ReviewGateResult, "notifyTitle" | "notifyBody" | "notifyItems">,
  locale: SupportedLocale = DEFAULT_LOCALE,
): { readonly title: string; readonly body: string } | null {
  const items = gate.notifyItems;
  if (items && items.length > 0) {
    const rendered = items.map((item) => formatGateNoticeItem(item, locale));
    const title = items[0]!.kind === "clean_sync_carry_forward" || rendered.length === 1
      ? rendered[0]!.title
      : m.gate_notify_multi_layer_title({}, { locale });
    return { title, body: rendered.map((r) => r.body).join("\n") };
  }
  if (gate.notifyTitle && gate.notifyBody) return { title: gate.notifyTitle, body: gate.notifyBody };
  return null;
}

function formatReviewReminder(gate: ReviewGateResult, locale: SupportedLocale): string {
  const sha7 = gate.headSha?.slice(0, 7) ?? "HEAD";
  switch (gate.reason) {
    case "plan_owner": return m.gate_notify_reminder_owner({ sha7 }, { locale });
    case "plan_required": return m.gate_notify_reminder_plan({ sha7 }, { locale });
    case "policy_config_error": return formatPolicyLoadError(gate.denyMessage ?? "", locale);
    default: return m.gate_notify_reminder_unreviewed({ sha7 }, { locale });
  }
}

function extractRepoPathFromEvent(event: OrcaToolBeforeEvent, options?: ToolBeforeHookOptions): string | null {
  if (options?.repoRoot) return options.repoRoot;
  const cwd = event.input?.["cwd"];
  if (typeof cwd === "string" && existsSync(cwd)) return cwd;
  if (event.workspaceId) {
    const resolved = options?.resolveWorkspacePath?.(event.workspaceId);
    if (resolved && existsSync(resolved)) return resolved;
    const sep = event.workspaceId.indexOf("::");
    const maybePath = sep !== -1 ? event.workspaceId.slice(sep + 2) : "";
    if (maybePath && existsSync(maybePath)) return maybePath;
  }
  return null;
}

/** Tells the owner what the review record says about the commit checked out there. */
function remindAboutCheckout(repoRoot: string, event: PolicyEvent, options?: ToolBeforeHookOptions): void {
  const gate = evaluateLocalReviewGate({ repoRoot, event, ...(options?.v1DbPath ? { v1DbPath: options.v1DbPath } : {}) });
  const locale = options?.locale ?? DEFAULT_LOCALE, localized = formatGateNotification(gate, locale);
  if (gate.decision === "deny") {
    const body = formatReviewReminder(gate, locale);
    options?.onNotify?.(m.gate_notify_review_reminder_title({}, { locale }), localized && gate.reason !== "policy_config_error" ? `${body}\n${localized.body}` : body);
  } else if (localized) options?.onNotify?.(localized.title, localized.body);
}

export function evaluateToolBeforeHook(
  event: OrcaToolBeforeEvent,
  options?: ToolBeforeHookOptions,
): { readonly deny: string } | undefined {
  try {
    const cmdText =
      typeof event.command === "string"
        ? event.command
        : typeof event.input?.["command"] === "string"
          ? String(event.input["command"])
          : "";
    if (!cmdText) return undefined;
    const repoRoot = extractRepoPathFromEvent(event, options);
    const matched = matchGatedShellCommands(cmdText);
    if (matched.length > 0 && forcePushesDefaultBranch(cmdText, repoRoot)) return { deny: FORCE_PUSH_DENY };
    if (!repoRoot) return undefined;
    // One reminder for each checkout, however the line spells its path.
    const checked = new Set<string>();
    for (const [first] of Map.groupBy(matched, ({ dirs }) => JSON.stringify(dirs)).values()) {
      const { event: policyEvent, dirs } = first!, checkout = pushedCheckout(dirs, repoRoot), key = normalizeWorktreePath(checkout);
      if (!checked.has(key)) remindAboutCheckout(checkout, policyEvent, options);
      checked.add(key);
    }
    return undefined;
  } catch {
    return undefined;
  }
}
