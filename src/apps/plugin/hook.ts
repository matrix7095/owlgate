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

function formatGateNoticeItem(
  item: GateNoticeItem,
  locale: SupportedLocale,
): { readonly title: string; readonly body: string } {
  const o = { locale };
  switch (item.kind) {
    case "invalid_layer":
      return {
        title: item.layer === "global"
          ? m.gate_notify_invalid_global_title({}, o)
          : m.gate_notify_invalid_primary_title({}, o),
        body: m.gate_notify_invalid_layer_body({ error: item.error, path: item.path }, o),
      };
    case "relaxed_layer": {
      const detail = item.relaxations.join("; ");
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
        body: item.error,
      };
    case "invalid_policy_allow":
      return {
        title: m.gate_notify_invalid_policy_allow_title({}, o),
        body: item.includeTestHint
          ? m.gate_notify_invalid_policy_allow_body({ error: item.error }, o)
          : item.error,
      };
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
