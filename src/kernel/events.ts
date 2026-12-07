import type { LedgerEvent, RunRecord, WorktreeQuad } from "./ports.js";

export function canInitiateGate(env: Readonly<Record<string, string | undefined>>): {
  readonly allowed: boolean;
  readonly reason: string;
} {
  if (env["OWLGATE_ACTIVE"] === "1") {
    return {
      allowed: false,
      reason: "Recursive gate invocation blocked: OWLGATE_ACTIVE=1.",
    };
  }
  return { allowed: true, reason: "ok" };
}

export function validateReproFiles(
  files: readonly { readonly path: string; readonly content: string }[],
  trackedPaths: ReadonlySet<string>,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  for (const file of files) {
    const raw = file.path;
    if (raw.length === 0 || raw.startsWith("/") || raw.startsWith("\\") || /^[A-Za-z]:/.test(raw)) {
      return { ok: false, reason: `Absolute path forbidden in repro.files: ${raw}` };
    }
    const normalized = raw.replace(/\\/g, "/");
    const segments = normalized.split("/");
    if (segments.some((seg) => seg === ".." || seg === "" || seg === ".git")) {
      return { ok: false, reason: `Unsafe path segment in repro.files: ${raw}` };
    }
    if (trackedPaths.has(normalized)) {
      return {
        ok: false,
        reason: `repro.files cannot overwrite git-tracked file: ${normalized}`,
      };
    }
  }
  return { ok: true };
}

export function quadsEqual(a: WorktreeQuad, b: WorktreeQuad): boolean {
  return (
    a.head_sha === b.head_sha &&
    a.tree_sha === b.tree_sha &&
    a.status_hash === b.status_hash &&
    a.stash_hash === b.stash_hash
  );
}

export const PRE_DISPATCH_ROUND = 0;

export function projectRunsFromEvents(events: readonly LedgerEvent[]): Map<string, RunRecord> {
  const runs = new Map<string, RunRecord>();
  const ordered = [...events].sort((a, b) => a.seq - b.seq);

  for (const ev of ordered) {
    const existing = runs.get(ev.run_id);
    if (ev.kind === "run_created") {
      runs.set(ev.run_id, {
        run_id: ev.run_id,
        repo: String(ev.payload["repo"] ?? ""),
        branch: String(ev.payload["branch"] ?? ""),
        base_sha: String(ev.payload["base_sha"] ?? ""),
        head_sha: String(ev.payload["head_sha"] ?? ""),
        gate: (ev.payload["gate"] as RunRecord["gate"]) ?? "release-qa",
        round: Number(ev.payload["round"] ?? 1),
        status: ev.phase,
        author_session_id: String(ev.payload["author_session_id"] ?? "unknown"),
        reviewer_session_id: null,
        decision: null,
        settle_token: null,
        settled_at: null,
        updated_at: ev.at,
      });
      continue;
    }
    if (!existing) {
      continue;
    }
    if (ev.result === "escalation_dismissed") {
      continue;
    }
    if (ev.kind === "lease_acquired") {
      runs.set(ev.run_id, {
        ...existing,
        status: ev.phase,
        settle_token: String(ev.payload["settle_token"] ?? ""),
        updated_at: ev.at,
      });
    } else if (ev.kind === "settled" || ev.kind === "escalated") {
      const VALID_VERDICT_DECISIONS = new Set([
        "APPROVED",
        "REJECTED",
        "DECIDE",
        "WAIVE_AND_MERGE",
        "EXTEND",
        "ESCALATE_HUMAN",
      ]);
      const payloadDecision = typeof ev.payload["decision"] === "string" ? ev.payload["decision"] : "";
      const eventDecision =
        VALID_VERDICT_DECISIONS.has(ev.decision) || ev.decision.startsWith("DECIDE ") ? ev.decision : "";
      const resolvedDecision = payloadDecision || eventDecision;
      runs.set(ev.run_id, {
        ...existing,
        status: ev.phase,
        reviewer_session_id:
          typeof ev.payload["reviewer_session_id"] === "string"
            ? ev.payload["reviewer_session_id"]
            : existing.reviewer_session_id,
        decision: resolvedDecision ? (resolvedDecision as RunRecord["decision"]) : existing.decision,
        settled_at: ev.at,
        updated_at: ev.at,
      });
    } else {
      runs.set(ev.run_id, {
        ...existing,
        status: ev.phase,
        updated_at: ev.at,
      });
    }
  }

  return runs;
}
