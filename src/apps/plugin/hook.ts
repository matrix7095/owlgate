import { existsSync } from "node:fs";
import type { OrcaToolBeforeEvent } from "orca/worker";
import { matchGatedShellCommand } from "../../kernel/hook-match.js";
import { evaluateLocalReviewGate } from "../shared/review-gate.js";

const BLOCKED_FALLBACK_PATTERNS: readonly { readonly re: RegExp; readonly reason: string }[] = [
  {
    re: /\bgit\s+push\b[^\n]*--no-verify\b/i,
    reason: 'Blocked `git push --no-verify`; run `owlgate review` or `owlgate review --skip --reason "<原因>"`.',
  },
  {
    re: /\bgit\s+push\b[^\n]*(--force|-f\b|--force-with-lease)[^\n]*\b(main|master)\b/i,
    reason: "Blocked force push to default branch (L2 protection).",
  },
  {
    re: /\bgit\s+config\b[^\n]*core\.hooksPath\b/i,
    reason: "Blocked modifying `core.hooksPath` to bypass client hooks.",
  },
];

export interface ToolBeforeHookOptions {
  readonly repoRoot?: string;
  readonly v1DbPath?: string;
  readonly resolveWorkspacePath?: (workspaceId: string) => string | undefined;
  readonly onNotify?: (title: string, body: string) => void;
}

function extractRepoPathFromEvent(
  event: OrcaToolBeforeEvent,
  options?: ToolBeforeHookOptions,
): string | null {
  if (options?.repoRoot) return options.repoRoot;
  if (typeof event.input?.["cwd"] === "string" && existsSync(event.input["cwd"])) {
    return event.input["cwd"];
  }
  if (event.workspaceId) {
    const resolved = options?.resolveWorkspacePath?.(event.workspaceId);
    if (resolved && existsSync(resolved)) return resolved;
    const sep = event.workspaceId.indexOf("::");
    if (sep !== -1) {
      const maybePath = event.workspaceId.slice(sep + 2);
      if (maybePath && existsSync(maybePath)) return maybePath;
    }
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
      if (gate.notifyTitle && gate.notifyBody && options?.onNotify) {
        options.onNotify(gate.notifyTitle, gate.notifyBody);
      }
      if (gate.decision === "deny" && gate.denyMessage) {
        return { deny: gate.denyMessage };
      }
      return undefined;
    }

    for (const rule of BLOCKED_FALLBACK_PATTERNS) {
      if (rule.re.test(cmdText)) {
        return { deny: rule.reason };
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}
