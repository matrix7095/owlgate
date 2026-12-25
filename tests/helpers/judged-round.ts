import { readProjectSource } from "../../src/adapters/git/index.js";
import type { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { readProjectScope, scopeBasis } from "../../src/usecases/evidence/project-scope.js";
import { encodeRoundResult } from "../../src/kernel/round-outcome.js";

/** Stores round 1 of a seeded case as OwlGate would: with the scope and the project it was judged for. Without it, no verdict can be reused. */
export function seedJudgedRound(store: SqliteV1Store, repoRoot: string, caseId: string, result: Parameters<typeof encodeRoundResult>[0] = {}): void {
  const at = store.getCase(caseId)!.updatedAt;
  store.upsertRound({
    caseId, round: 1, headSha: store.getCase(caseId)!.lastReviewedSha, trigger: "manual", ruleIndex: null, reason: "seeded",
    agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai", cliVersion: null, promptHash: null,
    orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
    result: encodeRoundResult({ ...result, project_scope: scopeBasis(readProjectScope(repoRoot)), project_source: readProjectSource(repoRoot) }), startedAt: at, endedAt: at,
  });
}
