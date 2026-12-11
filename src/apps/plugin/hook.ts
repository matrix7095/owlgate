import { existsSync } from "node:fs";
import type { OrcaToolBeforeEvent } from "orca/worker";
import { matchGatedShellCommand } from "../../kernel/hook-match.js";
import { evaluateLocalReviewGate, type GateNoticeItem, type ReviewGateResult } from "../shared/review-gate.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "./i18n/index.js";

const BLOCKED_FALLBACK_PATTERNS: readonly { readonly re: RegExp; readonly reason: string }[] = [
  {
    re: /\bgit\s+push\b[^\n]*(--force|-f\b|--force-with-lease)[^\n]*\b(main|master)\b/i,
    reason:
      "owlgate: Force-pushing the default branch (main/master) by an Agent is blocked under L2 red-line protection. Run it yourself in your own terminal if needed.",
  },
];

export interface ToolBeforeHookOptions {
  readonly repoRoot?: string;
  readonly v1DbPath?: string;
  readonly locale?: SupportedLocale;
  readonly resolveWorkspacePath?: (workspaceId: string) => string | undefined;
  readonly onNotify?: (title: string, body: string) => void;
}

const POLICY_TEST_HINT_SUFFIX = ". Fix it and run `owlgate policy test` to verify.";

function formatPolicyRelaxation(raw: string, locale: SupportedLocale): string {
  const trimmed = raw.trim();
  const o = { locale };
  switch (trimmed) {
    case "gate-relaxation: L2 rules removed or weakened":
      return m.gate_relax_l2_rules({}, o);
    case "gate-relaxation: L2 human escalation rule removed or weakened":
      return m.gate_relax_l2_human({}, o);
    case "gate-relaxation: skip rule added or broadened":
      return m.gate_relax_skip_rule({}, o);
    case "gate-relaxation: delegation.enabled re-enabled over disabled baseline":
      return m.gate_relax_delegation_enabled({}, o);
    case "gate-relaxation: delegation.allowed_paths removed or emptied":
      return m.gate_relax_delegation_paths_removed({}, o);
    case "gate-relaxation: delegation.allowed_paths broadened beyond baseline":
      return m.gate_relax_delegation_paths_broadened({}, o);
  }
  const cfMatch = /^gate-relaxation: cross_family\.(reviewer|oracle) weakened \(([^)]+) -> ([^)]+)\)$/.exec(trimmed);
  if (cfMatch) return m.gate_relax_cross_family({ role: cfMatch[1]!, prev: cfMatch[2]!, next: cfMatch[3]! }, o);
  return trimmed;
}

function formatRelaxationList(items: readonly string[], locale: SupportedLocale): string {
  return items.map((item) => formatPolicyRelaxation(item, locale)).join(locale === "zh-CN" ? "；" : "; ");
}

function formatPolicyLoadError(raw: string, locale: SupportedLocale): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const o = { locale };
  const hasTestHint = trimmed.endsWith(POLICY_TEST_HINT_SUFFIX);
  const core = hasTestHint ? trimmed.slice(0, -POLICY_TEST_HINT_SUFFIX.length).trim() : trimmed;
  let translated = core;
  let matched = false;
  const delMatch = /^Repo policy (.+?) cannot relax global delegation boundary: ([\s\S]+)$/.exec(core);
  if (delMatch) {
    const detail = formatRelaxationList(delMatch[2]!.split(/\s*;\s*/).filter(Boolean), locale);
    translated = m.gate_policy_err_delegation_conflict({ path: delMatch[1]!, detail }, o);
    matched = true;
  }
  if (!matched) {
    const l2Match = /^Global policy (.+?) cannot remove the L2 human escalation rule \(INV-18\)\.?$/.exec(core);
    if (l2Match) {
      translated = m.gate_policy_err_l2_human_removed({ path: l2Match[1]! }, o);
      matched = true;
    }
  }
  if (!matched) {
    const forbiddenMatch = /^Invalid repo policy (.+?): personal delegation keys \(([^)]+)\) must be configured in global policy only\.?$/.exec(core);
    if (forbiddenMatch) {
      translated = m.gate_policy_err_forbidden_repo_keys({ path: forbiddenMatch[1]!, keys: forbiddenMatch[2]! }, o);
      matched = true;
    }
  }
  if (!matched) {
    const tzMatch = /^Invalid policy config in (.+?): invalid IANA timezone "([^"]+)"\.?$/.exec(core);
    if (tzMatch) {
      translated = m.gate_policy_err_invalid_timezone({ path: tzMatch[1]!, timezone: tzMatch[2]! }, o);
      matched = true;
    }
  }
  if (!matched && /^Built-in default policy not found \(expected policy\/default\.yaml\)\.?$/.test(core)) {
    translated = m.gate_policy_err_default_missing({}, o);
    matched = true;
  }
  if (!matched) {
    const yamlMatch = /^Invalid YAML syntax in (.+?): ([\s\S]+)$/.exec(core);
    if (yamlMatch) {
      translated = m.gate_policy_err_yaml({ path: yamlMatch[1]!, detail: yamlMatch[2]! }, o);
      matched = true;
    }
  }
  if (!matched) {
    const ioMatch = /^Failed to read policy file (.+?): ([\s\S]+)$/.exec(core);
    if (ioMatch) {
      translated = m.gate_policy_err_io({ path: ioMatch[1]!, detail: ioMatch[2]! }, o);
      matched = true;
    }
  }
  if (!matched) {
    const mergedGlobalMatch = /^Invalid merged policy after global layer (.+?): ([\s\S]+)$/.exec(core);
    if (mergedGlobalMatch) {
      translated = m.gate_policy_err_merged_global({ path: mergedGlobalMatch[1]!, detail: mergedGlobalMatch[2]! }, o);
      matched = true;
    }
  }
  if (!matched) {
    const mergedCfgMatch = /^Invalid merged policy config in (.+?): ([\s\S]+)$/.exec(core);
    if (mergedCfgMatch) {
      translated = m.gate_policy_err_merged_config({ path: mergedCfgMatch[1]!, detail: mergedCfgMatch[2]! }, o);
      matched = true;
    }
  }
  if (!matched) {
    const invalidCfgMatch = /^Invalid policy config in (.+?): ([\s\S]+)$/.exec(core);
    if (invalidCfgMatch) {
      translated = m.gate_policy_err_invalid_config({ path: invalidCfgMatch[1]!, detail: invalidCfgMatch[2]! }, o);
      matched = true;
    }
  }
  if (hasTestHint) {
    return m.gate_notify_invalid_policy_allow_body({ error: translated.replace(/[.。]+$/, "") }, o);
  }
  return translated;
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
    case "retired_key":
      return {
        title: m.gate_notify_retired_key_title({}, o),
        body: item.key === "enforce"
          ? m.gate_notify_retired_enforce_body({ path: item.path }, o)
          : m.gate_notify_retired_reviewer_family_body({ path: item.path }, o),
      };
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
    if (repoRoot) {
      const matched = matchGatedShellCommand(cmdText);
      if (!matched) return undefined;
      const gate = evaluateLocalReviewGate({
        repoRoot,
        event: matched.event,
        ...(options?.v1DbPath ? { v1DbPath: options.v1DbPath } : {}),
      });
      const localized = formatGateNotification(gate, options?.locale ?? DEFAULT_LOCALE);
      if (localized) options?.onNotify?.(localized.title, localized.body);
      return gate.decision === "deny" && gate.denyMessage ? { deny: gate.denyMessage } : undefined;
    }
    const hit = BLOCKED_FALLBACK_PATTERNS.find((r) => r.re.test(cmdText));
    return hit ? { deny: hit.reason } : undefined;
  } catch {
    return undefined;
  }
}
