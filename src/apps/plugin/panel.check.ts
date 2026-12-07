// Render scenarios for `orca plugin check` and `orca plugin shot --scenario` (run with `npm run plugin:check`).
import { defineCheck } from "orca/testing";
import type { CockpitSnapshot, ModelOptionView } from "./protocol.js";
import { buildStaleSnapshot } from "./snapshot.js";

const local = { hostId: "local", label: "本地", reachable: true, stale: false, lastSuccessIso: "2026-12-07T09:50:30.000Z", errorMessage: null };
const sampleModels: readonly ModelOptionView[] = [
  { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", label: "GPT-6.2-Astra", efforts: ["low", "medium", "high", "xhigh"] },
  { id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "anthropic", label: "Opus 5.5", efforts: ["low", "medium", "high"] },
  { id: "antigravity/gemini-4-neon", agent: "antigravity", model: "gemini-4-neon", family: "google", label: "Gemini 4 Neon" },
  { id: "opencode/deepseek-r1", agent: "opencode", model: "deepseek-r1", family: "deepseek", label: "DeepSeek R1" },
];

function snap(overrides: Partial<CockpitSnapshot> = {}): CockpitSnapshot {
  return {
    ...buildStaleSnapshot({
      hostId: "local", hosts: [local], repos: [{ path: "/repo", name: "matrix7095/owlgate" }], selectedRepo: "/repo", protocolNotice: "",
      cliMissing: false, cliVersion: "0.3.0", pluginVersion: "0.3.0", localCliPath: null, discoverySummary: "", refreshedAt: "2026-12-07T09:50:30.000Z",
    }),
    repoInitialized: true,
    configLoaded: true,
    protocolCompatible: true,
    protocolNotice: null,
    overnightWindow: { enabled: true, start: "23:00", end: "09:00", timezone: "Asia/Shanghai", progressPct: 0 },
    roleChains: {
      reviewer: { crossFamily: true, chain: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }] },
      oracle: { crossFamily: true, chain: [{ agent: "claude", model: "claude-opus-5-5", effort: "high" }] },
    },
    availableModels: sampleModels,
    ...overrides,
  };
}

const requests = (s: CockpitSnapshot) => ({
  "workspace.host": { hostId: s.hostId, workspaceId: null },
  "snapshot.cached": { snapshot: s, hosts: s.hosts, models: sampleModels },
  "snapshot.get": s,
  "models.list": { ok: true, models: sampleModels, source: "orca" },
  "diagnostics.list": { entries: [], reportText: "" },
});

const richRuns = [
  { runId: "r-41", repo: "matrix7095/owlgate", branch: "feat/panel-ux", gate: "release-qa", decision: "APPROVED", status: "completed", model: "gpt-6.2-astra", tokens: 18200, durationMs: 84000, updatedAt: "2026-12-07T09:42:08.000Z" },
  { runId: "r-40", repo: "local/angelfish", repoDisplay: "owlgate", branch: "fix/auth", gate: "release-qa", decision: "REJECTED", status: "completed", model: "claude-opus-5-5", findings: 2, tokens: 24500, durationMs: 112000, updatedAt: "2026-12-07T08:15:44.000Z" },
];

export default defineCheck({
  idle: { requests: requests(snap()) },
  needs_you: {
    requests: requests(snap({
      firstRoundPassRate7d: 0.86,
      ketchupBanner: { mergedPrs: 4, delegatedDecisions: 2, pendingEscalations: 1 },
      pendingEscalations: [{ id: "r-42", repo: "matrix7095/owlgate", tier: "L2", summary: "Needs human decision (release-qa)", runId: "r-42", orchestrationTaskId: null, branch: "feat/x", headSha: "abcdef12", gate: "release-qa", updatedAt: "2026-12-07T09:49:12.000Z", workspaceId: "ws-1", terminalId: "term-1" }],
      activeRuns: [{ runId: "r-43", role: "Reviewer", gateLabel: "release-qa R1", agentModel: "auto", crossVendor: true, elapsedSec: 95, terminalId: null, workspaceId: null, repo: "matrix7095/owlgate", branch: "feat/x" }],
      recentRuns: richRuns,
    })),
  },
  history: {
    storage: { panelTab: "history" },
    requests: requests(snap({ recentRuns: richRuns })),
  },
  resting_scheduled: {
    requests: requests(snap({
      presenceMode: "resting",
      presenceSource: "overnight_window",
      presenceExpiresAt: null,
      recentRuns: richRuns,
    })),
  },
  resting_manual: {
    requests: requests(snap({
      presenceMode: "resting",
      presenceSource: "manual_override",
      presenceExpiresAt: "2026-12-07T17:50:30.000Z",
      recentRuns: richRuns,
    })),
  },
});
