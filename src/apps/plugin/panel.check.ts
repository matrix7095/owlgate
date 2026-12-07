// Render scenarios for `orca plugin check` and `orca plugin shot` (run with `npm run plugin:check`).
import { defineCheck } from "orca/testing";
import type { CockpitSnapshot } from "./protocol.js";
import { buildStaleSnapshot } from "./snapshot.js";

const local = { hostId: "local", label: "本地", reachable: true, stale: false, lastSuccessIso: "2026-12-06T01:00:00.000Z", errorMessage: null };

function snap(overrides: Partial<CockpitSnapshot> = {}): CockpitSnapshot {
  return {
    ...buildStaleSnapshot({
      hostId: "local", hosts: [local], repos: [{ path: "/repo", name: "matrix7095/owlgate" }], selectedRepo: "/repo", protocolNotice: "",
      cliMissing: false, cliVersion: "0.1.1", localCliPath: null, discoverySummary: "", refreshedAt: "2026-12-06T01:00:00.000Z",
    }),
    repoInitialized: true, configLoaded: true, protocolCompatible: true, protocolNotice: null,
    ...overrides,
  };
}

const requests = (s: CockpitSnapshot) => ({
  "snapshot.cached": { snapshot: s, hosts: s.hosts, models: [] },
  "snapshot.get": s,
  "models.list": { ok: true, models: [], source: "orca" },
  "diagnostics.list": { entries: [], reportText: "" },
});

export default defineCheck({
  idle: { requests: requests(snap()) },
  needs_you: {
    requests: requests(snap({
      pendingEscalations: [{ id: "r-42", repo: "matrix7095/owlgate", tier: "L2", summary: "Needs human decision (release-qa)", runId: "r-42", orchestrationTaskId: null, branch: "feat/x", headSha: "abcdef12", gate: "release-qa", workspaceId: "ws-1", terminalId: "term-1" }],
      activeRuns: [{ runId: "r-43", role: "Reviewer", gateLabel: "release-qa R1", agentModel: "auto", crossVendor: true, elapsedSec: 95, terminalId: null, workspaceId: null, repo: "matrix7095/owlgate", branch: "feat/x" }],
    })),
  },
});
