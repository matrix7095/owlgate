import { describe, expect, it } from "vitest";
import { type StepVerdict, type WorktreePipelineView } from "../../src/kernel/pipeline/types.js";
import { LOCAL_HOST, toHostKey } from "../../src/apps/plugin/host-key.js";
import { PolicyTests } from "../../src/apps/plugin/policy/tests.js";
import type { PolicyTestView } from "../../src/apps/plugin/views/policy.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, type MountedPanel, type VNode } from "./helpers/panel-harness.js";

/** One way to begin, one word for one state, tabs that a keyboard and a screen reader know, and a visible way to the review data. */

const scenarios = loadPanelCheckScenarios();
const snapOf = (name: string) => scenarios[name]!.requests!["v1.snapshot"] as V1PanelSnapshot;
async function show(name: string, extra: { readonly storage?: Record<string, unknown>; readonly requests?: Record<string, unknown> } = {}): Promise<MountedPanel> {
  const { storage, requests } = scenarios[name]!, all = { ...storage, ...extra.storage }, h = mountPanel({ requests: { ...requests, ...extra.requests }, initialStorage: all, locale: String(all["panel.locale"] ?? "zh-CN") });
  h.setup(); await h.flush();
  return h;
}
const textOf = (h: MountedPanel) => collectText(h.render("polish"));
const nodes = (h: MountedPanel, type: string, test: (n: VNode) => boolean = () => true) => findNodes(h.render("polish"), (n) => n.type === type && test(n));

describe("a worktree without reviews", () => {
  const empty = (preview?: Partial<PolicyTestView>, snap: Partial<V1PanelSnapshot> = {}, name = "timeline_worktree_empty") => show(name, {
    requests: { "v1.snapshot": { ...snapOf(name), ...snap }, ...(preview ? { "v1.policyTest": { ok: true, ruleIndex: 2, reason: "src/** 有改动", agent: "codex", model: "gpt-6.2-astra", ...preview } } : {}) },
  });

  it("names one command and copies it", async () => {
    const copied: string[] = [], h = await show("timeline_worktree_empty", { requests: { "diagnostics.copy": (p: { text: string }) => { copied.push(p.text); return { ok: true }; } } });
    try {
      expect(textOf(h)).toContain("push 只会提醒，不会自动开始审查。提交改动后，在这个仓库里运行：");
      expect(nodes(h, "Code").map(collectText)).toEqual(["owlgate review"]);
      h.press(nodes(h, "Button", (n) => collectText(n) === "复制")[0]!); await h.flush();
      expect(copied).toEqual(["owlgate review"]);
    } finally { h.dispose(); }
  });

  it.each([
    [{ action: "review" }, "现在送审会由 Codex · gpt-6.2-astra 审查"], [{ action: "review", agent: undefined, model: undefined }, "现在送审会由 Reviewer 审查"],
    [{ action: "skip" }, "现在送审会跳过"], [{ action: "human" }, "现在送审要你先确认"],
    [{ action: "review", riskWarnings: [{ id: "L2-PATH-SQL", reviewMode: "warn", reason: "SQL", matchedPaths: ["a.sql"] }] }, "现在送审会由 Codex · gpt-6.2-astra 审查，属于高风险"],
  ] as [Partial<PolicyTestView>, string][])("says what a review would do now: %j", async (preview, expected) => {
    const h = await empty(preview);
    try {
      expect(nodes(h, "Text", (n) => collectText(n) === expected)).toHaveLength(1);
      expect(nodes(h, "Button", (n) => collectText(n) === "查看策略 ›")).toHaveLength(1);
    } finally { h.dispose(); }
  });

  const review = { ok: true, action: "review", agent: "codex", model: "new" };
  const expectedReview = "现在送审会由 Codex · new 审查";
  async function openPreviews(name = "timeline_worktree_empty") {
    const probes: Array<PromiseWithResolvers<PolicyTestView> & { path: string }> = [];
    const tests = new PolicyTests(Date.now, (_, path) => {
      const probe = Promise.withResolvers<PolicyTestView>();
      probes.push({ path, ...probe });
      return probe.promise;
    });
    const workspace = (path: string) => ({ hostId: LOCAL_HOST, workspaceId: path, repoRoot: "/repo", worktreePath: path });
    const h = await show(name, { requests: {
      "v1.workspaceHost": workspace("/repo/A"),
      "v1.snapshot": ({ hostId, force }: { hostId: string; force?: boolean }) => {
        if (force) tests.forget(toHostKey(hostId));
        return snapOf(name);
      },
      "v1.policyTest": ({ hostId, repoRoot, force = false }: { hostId: string; repoRoot: string; force?: boolean }) =>
        tests.run(toHostKey(hostId), repoRoot, force),
    } });
    const select = async (path: string) => { h.emitEvent("v1.workspaceHost.changed", workspace(path)); await h.flush(); };
    const refresh = async () => { h.press(nodes(h, "IconButton", n => n.props["icon"] === "refresh")[0]!); await h.flush(); };
    return { h, probes, tests, select, refresh };
  }

  it.each([
    ["skip", "timeline_worktree_empty", expectedReview],
    ["reject", "timeline_worktree_empty", expectedReview],
    ["unsuccessful", "timeline_worktree_empty_en", "A review now would run on Codex · new"],
  ])("keeps the refreshed A preview after late B and obsolete A (%s)", async (outcome, name, expected) => {
    const { h, probes, tests, select, refresh } = await openPreviews(name);
    try {
      await select("/repo/B");
      await refresh();
      await select("/repo/A");
      expect(probes.map(p => p.path)).toEqual(["/repo/A", "/repo/B", "/repo/A"]);
      probes[2]!.resolve(review); await h.flush();
      expect(textOf(h)).toContain(expected);
      probes[1]!.resolve({ ok: true, action: "human" }); await h.flush();
      expect(textOf(h)).toContain(expected);
      if (outcome === "reject") probes[0]!.reject(new Error("obsolete preview"));
      else probes[0]!.resolve(outcome === "skip" ? { ok: true, action: "skip" } : { ok: false });
      await h.flush();
      const cached = tests.run(LOCAL_HOST, "/repo/A", false);
      await h.flush();
      expect(probes).toHaveLength(3);
      expect(await cached).toEqual(review);
      expect(textOf(h)).toContain(expected);
    } finally { h.dispose(); }
  });

  it("shares the pending A probe when returning from B without a refresh", async () => {
    const { h, probes, select } = await openPreviews();
    try {
      await select("/repo/B");
      await select("/repo/A");
      expect(h.requestsSent.filter(r => r.method === "v1.policyTest")).toHaveLength(3);
      expect(probes.map(p => p.path)).toEqual(["/repo/A", "/repo/B"]);
      probes[0]!.resolve(review); await h.flush();
      probes[1]!.resolve({ ok: true, action: "skip" }); await h.flush();
      expect(textOf(h)).toContain(expectedReview);
    } finally { h.dispose(); }
  });

  it("retries a rejected current preview and refreshes an unsuccessful reply", async () => {
    const { h, probes, select, refresh } = await openPreviews();
    try {
      probes[0]!.reject(new Error("current preview")); await h.flush();
      expect(textOf(h)).not.toContain("现在送审");
      await select("/repo/A");
      probes[1]!.resolve({ ok: false }); await h.flush();
      expect(textOf(h)).not.toContain("现在送审");
      await select("/repo/A");
      expect(probes).toHaveLength(2);
      await refresh();
      probes[2]!.resolve(review); await h.flush();
      expect(textOf(h)).toContain(expectedReview);
    } finally { h.dispose(); }
  });

  it("does not offer a command that cannot start a review", async () => {
    const paused = await empty({ action: "review" }, { paused: true });
    try {
      expect(textOf(paused)).toContain("审查已暂停，继续后才能开始。");
      expect(nodes(paused, "Code")).toHaveLength(0);
    } finally { paused.dispose(); }
    const missing = await empty(undefined, { cliMissing: true });
    try { expect(nodes(missing, "Code").map(collectText)).not.toContain("owlgate review"); } finally { missing.dispose(); }
  });

  it("names the host when the command has to run somewhere else", async () => {
    const h = await empty({ action: "review" }, { hostId: "env:Gcp", pipelines: [] });
    try { h.change(nodes(h, "Select", (n) => n.props["label"] === "主机")[0]!, "env:Gcp"); await h.flush(); expect(textOf(h)).toContain("在 Gcp 运行："); } finally { h.dispose(); }
  });
});

describe("a row of the project view", () => {
  const withSteps = (verdicts: readonly StepVerdict[], state: WorktreePipelineView["state"]): V1PanelSnapshot => {
    const snap = snapOf("timeline_project"), pipe = snap.pipelines[0]!, step = pipe.steps[0]!;
    const steps = verdicts.map((verdict, index) => ({ ...step, key: `s${index}`, round: verdicts.length - index, verdict, conclusion: null, raised: [], unconfirmedSince: undefined }));
    return { ...snap, pipelines: [{ ...pipe, state, steps } as unknown as WorktreePipelineView] };
  };
  it.each([
    [["pass", "block"], "pass", "放行 · R2 R1 拦截"], [["running", "block"], "running", "进行中 · R2 R1 拦截"], [["block", "block"], "blocked", "拦截 · R2 R1 拦截"], [["error", "pass"], "pass", "放行 · R2 出错 R1 放行"],
  ] as [StepVerdict[], WorktreePipelineView["state"], string][])("%j says each state once", async (verdicts, state, expected) => {
    const h = await show("timeline_project", { requests: { "v1.snapshot": withSteps(verdicts, state) } });
    try { expect(textOf(h).replace(/\s+/g, " ")).toContain(expected); } finally { h.dispose(); }
  });
});

describe("the tabs", () => {
  it("are real tabs for the three scopes, and change the scope", async () => {
    const h = await show("timeline_worktree");
    try {
      const tabs = nodes(h, "Tabs")[0]!;
      expect(tabs.props["value"]).toBe("worktree");
      expect(tabs.props["label"]).toBe("查看范围");
      expect(findNodes(tabs, (n) => n.type === "Tab").map((n) => [n.props["value"], n.props["label"]])).toEqual([["worktree", "worktree"], ["project", "项目"], ["host", "主机"]]);
      h.change(tabs, "host"); await h.flush();
      expect(nodes(h, "Tabs")[0]!.props["value"]).toBe("host");
      expect(textOf(h)).toContain("2 个项目");
    } finally { h.dispose(); }
  });

  it("are real tabs in the settings, and leave the accent color to what can be done", async () => {
    const h = await show("settings_policy");
    try {
      const tabs = nodes(h, "Tabs")[0]!;
      expect(findNodes(tabs, (n) => n.type === "Tab").map((n) => n.props["label"])).toEqual(["策略", "主机与系统"]);
      expect(nodes(h, "IconButton", (n) => n.props["icon"] === "settings")[0]!.props["tone"]).toBe("neutral");
      h.change(tabs, "system"); await h.flush();
      expect(textOf(h)).toContain("Agent 接入");
    } finally { h.dispose(); }
  });
});

describe("the review data", () => {
  it("has a button with a name, next to the version", async () => {
    const h = await show("timeline_worktree");
    try {
      const open = nodes(h, "Button", (n) => collectText(n) === "诊断")[0]!;
      expect(open.props["tooltip"]).toBe("查看当前worktree的审查诊断");
      expect(nodes(h, "Button", (n) => /^v\d/.test(collectText(n)))).toHaveLength(0);
      h.press(open); await h.flush();
      expect(textOf(h)).toContain("审查诊断");
    } finally { h.dispose(); }
  });

  it("keeps the button as an icon when an update needs the room", async () => {
    const snap = snapOf("timeline_worktree"), h = await show("timeline_worktree", { requests: { "v1.snapshot": { ...snap, pluginUpdate: { ...snap.pluginUpdate, updateAvailable: true, isDevInstall: false, latestVersion: "9.9.9" } } } });
    try {
      expect(nodes(h, "Button", (n) => collectText(n) === "诊断")).toHaveLength(0);
      const open = nodes(h, "IconButton", (n) => n.props["label"] === "审查诊断")[0]!;
      h.press(open); await h.flush();
      expect(nodes(h, "Select", (n) => n.props["label"] === "审查时段")).toHaveLength(1);
    } finally { h.dispose(); }
  });

  it("writes the time of a round as a local time", async () => {
    const h = await show("timeline_worktree", { requests: { "reviewDiagnostics.list": [{ path: "/repo/ratfish", caseId: "c", agent: "codex", round: 2, durationMs: 5000, startedAt: new Date(Date.now() - 60_000).toISOString(), outcome: "BLOCK" }] } });
    try {
      h.press(nodes(h, "Button", (n) => collectText(n) === "诊断")[0]!); await h.flush();
      h.press(nodes(h, "Button", (n) => /查看全部/.test(collectText(n)))[0]!); await h.flush();
      expect(textOf(h)).toMatch(/ratfish\s+·\s+(?:昨天 )?\d{2}:\d{2}/);
      expect(textOf(h)).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    } finally { h.dispose(); }
  });
});
