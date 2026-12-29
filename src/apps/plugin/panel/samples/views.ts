import type { PipelineStepView } from "../../../../kernel/pipeline/types.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { mkTodayIso } from "./pipelines.js";
import { baseRequests, READY_AGENTS } from "./requests.js";
import { REPO_OVERRIDE_POLICY, SAMPLE_HOSTS, sampleSnapshot } from "./snapshot.js";

/** One function for each view of the panel that is drawn and compared. */
interface Sample { readonly en: boolean; readonly nowMs: number; readonly ago: (minutes: number) => string; readonly snap: V1PanelSnapshot; readonly text: (zh: string, en: string) => string }
interface Scenario { readonly storage: Record<string, unknown>; readonly requests: Record<string, unknown> }

const scenario = ({ en }: Sample, stored: Record<string, unknown>, snap: V1PanelSnapshot, extra?: Record<string, unknown>): Scenario =>
  ({ storage: { "panel.locale": en ? "en" : "zh-CN", ...stored }, requests: baseRequests(snap, en, extra) });
const timeline = (listScope: "worktree" | "project" | "host", activeHost = "local") => ({ panelTab: "timeline", listScope, activeHost });
const SYSTEM_SETTINGS = { panelTab: "settings", settingsTab: "system", activeHost: "local" };
const REVIEW_SETTINGS = { panelTab: "settings", settingsTab: "review", settingsScope: "/repo", activeHost: "local" };

const emptyWorktree = (s: Sample) => scenario(s, timeline("worktree"), s.snap, {
  "v1.workspaceHost": { hostId: "local", workspaceId: "repo-1::/repo/rorqual", repoRoot: "/repo", worktreePath: "/repo/rorqual", displayName: "rorqual", branch: "matrix7095/rorqual" },
});

const askScope = ({ text }: Sample): Partial<PipelineStepView> => ({
  conclusion: "ASK_OWNER", summary: text("修缓存键时，命令行要不要一起改？", "Should the cache key fix also cover the CLI?"),
  ownerQuestion: {
    reason: "scope_change", recommendation: "panel",
    options: [
      { id: "panel", label: text("只改面板", "Only the panel"), tradeoffs: text("改动小。命令行里同样的问题先留着，另开一个 issue。", "A small change. The same problem stays in the CLI and gets its own issue."), reversible: true },
      { id: "both", label: text("面板和命令行一起改", "The panel and the CLI"), tradeoffs: text("一次改完，但所有人的本地缓存会失效一次。", "Done in one go, but everyone loses their local cache once."), reversible: false },
    ],
    ifNoDecision: text("先停在这里，不改代码。", "the work stops here and no code changes."),
  },
});
const waitForConfirmation = ({ text }: Sample): Partial<PipelineStepView> => ({ conclusion: "CONFIRM", summary: text("方案评审完成", "Plan review complete") });
function planWaits(s: Sample, waiting: Partial<PipelineStepView>): Scenario {
  const first = s.snap.pipelines[0]!, plan = first.steps.find((step) => step.kind === "plan")!, step: PipelineStepView = { ...plan, verdict: "human", ...waiting, sessionId: null };
  return scenario(s, timeline("worktree"), {
    ...s.snap, pipelines: [{ ...first, state: "human", steps: [step], findings: [], totals: { durationMs: step.durationMs, tokens: step.tokens, findings: 0, resolved: 0, open: 0 } }],
  });
}

function planStopped(s: Sample): Scenario {
  const first = s.snap.pipelines[0]!, plan = first.steps.find((step) => step.kind === "plan")!;
  const step: PipelineStepView = {
    ...plan, verdict: "decided", conclusion: "NO_CHANGE", sessionId: null,
    summary: s.text("切换主机时最多多读一次本地文件，没有人反馈过变慢。加缓存只会多一处要维护的代码。", "Switching hosts reads one local file more at most, and nobody has reported it as slow. A cache would only add code to maintain."),
    revisitWhen: s.text("有用户反馈切换主机超过 1 秒", "a user reports a switch of more than 1 second"),
  };
  return scenario(s, timeline("worktree"), {
    ...s.snap, pipelines: [{ ...first, state: "pass", steps: [step], findings: [], totals: { durationMs: step.durationMs, tokens: step.tokens, findings: 0, resolved: 0, open: 0 } }],
  });
}

function unconfirmed(s: Sample): Scenario {
  const first = s.snap.pipelines[0]!, unconfirmedSince = new Date(s.nowMs - 240_000).toISOString();
  const step = { ...first.steps[0]!, startedAt: unconfirmedSince, unconfirmedSince, sessionAlive: false, summary: null };
  return scenario(s, timeline("worktree"), { ...s.snap, pipelines: [{ ...first, updatedAt: unconfirmedSince, steps: [step, ...first.steps.slice(1)] }] });
}

function question(s: Sample): Scenario {
  const first = s.snap.pipelines[0]!, syncedAt = new Date(s.nowMs - 12_000).toISOString();
  const step: PipelineStepView = {
    ...first.steps[0]!, verdict: "human", conclusion: "HUMAN", attention: "reviewer_question", endedAt: syncedAt, sessionAlive: false, summary: s.text("等待回复", "Waiting for a reply"),
  };
  return scenario(s, timeline("worktree", "env:Gcp"), {
    ...s.snap, hostId: "env:Gcp", lastSuccessAt: syncedAt, timelineSyncedAt: syncedAt, refreshedAt: syncedAt, connection: s.text("配对环境 Gcp", "Paired Gcp"),
    pipelines: [{ ...first, state: "human", steps: [step, ...first.steps.slice(1)] }],
  });
}

/** A paired host whose CLI is older than the plugin while the automatic update is on, with the versions open. */
function systemOutdated(s: Sample): Scenario {
  const syncedAt = new Date(s.nowMs - 28_000).toISOString();
  return scenario(s, { ...SYSTEM_SETTINGS, activeHost: "env:Gcp", "panel.checkSeed": { versionOpen: true } }, {
    ...s.snap, hostId: "env:Gcp", lastSuccessAt: syncedAt, timelineSyncedAt: syncedAt, refreshedAt: syncedAt, connection: s.text("配对环境 Gcp", "Paired Gcp"),
    cliVersion: "1.10.2", cliUpdateAvailable: true, cliAutoUpdate: { enabled: true, status: "idle" },
  });
}
const orcaCliMissing = (s: Sample) => scenario(s, { panelTab: "timeline", activeHost: "local" }, { ...s.snap, hosts: SAMPLE_HOSTS.slice(0, 1), hostDiscoveryIssue: "orca_cli_missing" });
const cliMissing = (s: Sample) => scenario(s, { panelTab: "timeline", activeHost: "env:BuildPC" }, {
  ...s.snap, hostId: "env:BuildPC", cliVersion: null, cliMissing: true, localCliPath: null, connection: s.text("配对环境 BuildPC", "Paired BuildPC"),
  hostError: s.text("远端主机 BuildPC 尚未安装 owlgate CLI。", "owlgate CLI is not installed on BuildPC."), pipelines: [],
});
const unreachable = (s: Sample, minutes: number): V1PanelSnapshot => ({
  ...s.snap, hostId: "env:Gcp", hosts: SAMPLE_HOSTS.map((h) => (h.hostId === "env:Gcp" ? { ...h, reachable: false, stale: true } : h)),
  connection: s.text("配对环境 Gcp", "Paired Gcp"), dataStale: true, lastSuccessAt: s.ago(minutes), hostError: s.text("连接 Gcp 超时", "Connection to Gcp timed out"),
});
const offline = (s: Sample) => scenario(s, timeline("worktree", "env:Gcp"), unreachable(s, 15));
/** Settings of the day before that can only be read. The model that is tried first has nothing left. */
const settingsOffline = (s: Sample) => scenario(s, { ...REVIEW_SETTINGS, activeHost: "env:Gcp" }, { ...unreachable(s, 20 * 60), policy: REPO_OVERRIDE_POLICY }, {
  "v1.quotas.list": { ok: true, hostId: "env:Gcp", agents: [{ agent: "codex", status: "ok", session: null, weekly: { remainingPct: 0, usedPercent: 100, windowMinutes: 10080 } }] },
});
const policyError = (s: Sample) => scenario(s, timeline("worktree"), {
  ...s.snap, policy: { ...REPO_OVERRIDE_POLICY, source: "error", error: s.text(".owlgate/policy.yaml 第 12 行语法错误", "Invalid YAML at .owlgate/policy.yaml:12:5") },
});
function noSnapshot(s: Sample): Scenario {
  const { storage, requests } = scenario(s, timeline("worktree"), s.snap);
  return { storage, requests: { ...requests, "v1.snapshot": null } };
}

const reviewDrawer = (s: Sample) => scenario(s, { ...timeline("host"), "panel.checkSeed": { reviewDrawerOpen: true } }, s.snap, {
  "reviewDiagnostics.list": [85000, 134000, 388000].map((durationMs, i) => ({
    caseId: `demo-${i}`, round: 1, path: "/repo/ratfish", agent: "codex", durationMs, startedAt: new Date(s.nowMs - 600_000 - i * 500_000).toISOString(), outcome: i === 0 ? "BLOCK" : "PASS",
  })),
});
const hostMenu = (s: Sample) => scenario(s, timeline("worktree"), {
  ...s.snap,
  hosts: [
    { hostId: "local", label: s.text("本地 (MBP14)", "Local (MBP14)"), kind: "local", reachable: true, stale: false },
    ...SAMPLE_HOSTS.slice(1),
    { hostId: "env:WinNas", label: "WinNas", kind: "environment", reachable: false, stale: true, errorMessage: "offline" },
  ],
});
const delegationActive = (s: Sample) => scenario(s, timeline("host"), {
  ...s.snap,
  presence: "resting",
  delegation: {
    presence: "resting", route: "lease", reason: s.text("托管租约生效中", "Active delegation lease"), enabled: true,
    activeLease: { leaseId: "lease-demo-1", scopeType: "repo", repo: "matrix7095/owlgate", maxDecisions: 5, usedDecisions: 1, grantedAt: s.ago(90), expiresAt: s.ago(-150) },
    remainingLeaseMs: 2 * 3600 * 1000 + 30 * 60 * 1000, remainingBudget: 4, scriptProbe: { ok: true, state: "resting", reason: "night window" },
    pendingDecisions: [{
      caseId: "dec-001", leaseId: "lease-demo-1", route: "auto_decide", optionId: "opt-a", confidence: "high",
      rationale: s.text("沿用现有缓存键结构，改动最小且完全可逆", "Reuse existing cache key structure; minimal and reversible"),
      compensationJson: JSON.stringify({ kind: "git_revert", baseSha: "614a79b000000" }), reviewStatus: "pending", reviewedAt: null, createdAt: s.ago(20),
    }],
  },
});

const VIEWS = {
  timeline_worktree: (s: Sample) => scenario(s, timeline("worktree"), s.snap),
  timeline_step_open: (s: Sample) => scenario(s, { ...timeline("worktree"), "panel.checkSeed": { stepOpen: "rev-001#2" } }, s.snap),
  timeline_worktree_empty: emptyWorktree,
  timeline_project: (s: Sample) => scenario(s, timeline("project"), s.snap),
  timeline_host: (s: Sample) => scenario(s, timeline("host"), s.snap),
  settings_policy: (s: Sample) => scenario(s, REVIEW_SETTINGS, { ...s.snap, policy: REPO_OVERRIDE_POLICY }),
  settings_rubric_open: (s: Sample) => scenario(s, { ...REVIEW_SETTINGS, "panel.checkSeed": { rubricOpen: "owlgate/reviewer-lean-diff" } }, { ...s.snap, policy: REPO_OVERRIDE_POLICY }),
  settings_offline: settingsOffline,
  settings_system: (s: Sample) => scenario(s, SYSTEM_SETTINGS, s.snap),
  settings_system_ready: (s: Sample) => scenario(s, SYSTEM_SETTINGS, s.snap, {
    "v1.guidance.status": { ok: true, hostId: s.snap.hostId, status: { enabled: true, agents: READY_AGENTS } },
  }),
  settings_system_outdated: systemOutdated,
  orca_cli_missing: orcaCliMissing,
  cli_missing: cliMissing,
  timeline_confirm: (s: Sample) => planWaits(s, waitForConfirmation(s)),
  timeline_owner: (s: Sample) => planWaits(s, askScope(s)),
  timeline_no_change: planStopped,
  timeline_unconfirmed: unconfirmed,
  timeline_question: question,
  offline,
  delegation_active: delegationActive,
  settings_policy_dirty: (s: Sample) => scenario(s, { ...REVIEW_SETTINGS, "panel.checkSeed": { draftPatch: { arbitrateAfter: "0" } } }, { ...s.snap, policy: REPO_OVERRIDE_POLICY }),
  policy_error: policyError,
  error_no_snapshot: noSnapshot,
  paused: (s: Sample) => scenario(s, timeline("worktree"), { ...s.snap, paused: true }),
  lease_drawer: (s: Sample) => scenario(s, { ...timeline("worktree"), "panel.checkSeed": { leaseDrawerOpen: true } }, s.snap),
  host_menu: hostMenu,
  review_drawer: reviewDrawer,
};
type View = keyof typeof VIEWS;

/** Each view in both languages. The English one has `_en` after its name. */
export function buildPanelCheckScenarios(nowMs: number = Date.now()): Record<View | `${View}_en`, Scenario> {
  const ago = mkTodayIso(nowMs), sample = (en: boolean): Sample => ({ en, nowMs, ago, snap: sampleSnapshot(en, ago), text: (zh, english) => (en ? english : zh) });
  const zh = sample(false), en = sample(true);
  return Object.fromEntries(Object.entries(VIEWS).flatMap(([name, view]) => [[name, view(zh)], [`${name}_en`, view(en)]])) as Record<View | `${View}_en`, Scenario>;
}
