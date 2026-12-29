import { afterEach, describe, expect, it, vi } from "vitest";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { GLOBAL_SCOPE } from "../../src/apps/plugin/panel/policy/draft.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, pickHostRow, shownHost, type MountedPanel } from "./helpers/panel-harness.js";

const sc = loadPanelCheckScenarios({ nowMs: Date.now() })["settings_policy"]!;
const base = sc.requests!["v1.snapshot"] as V1PanelSnapshot;
const focus = (hostId = "env:Gcp", repoRoot = "/Alpha") => ({ hostId, repoRoot, workspaceId: hostId + "::" + repoRoot, worktreePath: repoRoot });
const snapshot = (hostId = "env:Gcp", repoRoot = "/Alpha"): V1PanelSnapshot => ({
  ...base, hostId, repoRoot, repos: ["/Alpha", "/Beta"].map((path) => ({ name: path.slice(1), path, hasOverride: true })),
  policy: { ...base.policy, source: "repo", path: repoRoot + "/.owlgate/policy.yaml", layers: { repo: repoRoot + "/.owlgate/policy.yaml", global: "/g" }, hashes: { global: "G", repo: repoRoot } },
  presence: "online", cliAutoUpdate: { enabled: true, status: "idle" }, lastSuccessAt: new Date().toISOString(), refreshedAt: new Date().toISOString(),
});
interface Read { hostId: string; repoRoot?: string; scope?: string; cachedOnly?: boolean }
let h: MountedPanel;
async function open(storage: Record<string, unknown> = {}, requests: Record<string, unknown> = {}) {
  h = mountPanel({
    locale: "zh-CN", initialStorage: { ...sc.storage, activeHost: "env:Gcp", settingsScope: "/Alpha", ...storage },
    requests: {
      ...sc.requests, "v1.workspaceHost": focus(), "v1.snapshot": (p: Read) => snapshot(p.hostId, p.repoRoot),
      "v1.config.show": (p: Read) => ({ ok: true, scope: p.scope, policy: snapshot(p.hostId, p.repoRoot).policy }),
      ...requests,
    },
  });
  h.setup();
  await h.flush();
}
afterEach(() => { h?.dispose(); vi.useRealTimers(); });

const controls = (type: string, label: string) => findNodes(h.Panel(), (n) => n.type === type && (type === "Button" ? collectText(n) : n.props["label"]) === label);
const button = (name: string) => controls("Button", name)[0];
const press = (name: string) => h.press(button(name)!);
const icon = (name: string) => h.press(controls("IconButton", name)[0]!);
const input = (name = "轮数上限（轮）") => controls("Input", name)[0]!;
const toggle = (name: string) => controls("Switch", name)[0]!;
const requests = (name: string) => h.requestsSent.filter((i) => i.method === name).map((i) => i.payload);
const move = (hostId = "env:Gcp") => h.emitEvent("v1.workspaceHost.changed", focus(hostId, "/Beta"));
const push = (snap: V1PanelSnapshot) => h.emitEvent("v1.snapshot.updated", snap);
const save = (value: string) => { h.change(input(), value); press("保存"); };
const timeline = { panelTab: "timeline" }, system = { settingsTab: "system" };

describe("the panel uses the selected operation target", () => {
  it("reads Beta despite a fresh Alpha cache and ignores a late Alpha push", async () => {
    vi.useFakeTimers();
    await open(timeline);
    move();
    await vi.advanceTimersByTimeAsync(700);
    expect(requests("v1.snapshot").at(-1)).toMatchObject({ hostId: "env:Gcp", repoRoot: "/Beta" });
    push(snapshot());
    expect(collectText(h.Panel())).toContain("Beta");
    press("托管");
    press("开始托管");
    expect(requests("v1.delegation.grantLease")).toMatchObject([{ hostId: "env:Gcp", repoRoot: "/Beta", scopeType: "repo" }]);
  });

  it("does not revive a cached lease when a newer failed focus push precedes the debounce", async () => {
    vi.useFakeTimers();
    await open(timeline);
    move();
    push(snapshot("env:Gcp", "/Beta"));
    await vi.advanceTimersByTimeAsync(700);
    h.emitEvent("v1.workspaceHost.changed", focus());
    push({ ...snapshot(), dataStale: true, hostError: "timeout" });
    await vi.advanceTimersByTimeAsync(700);
    expect(collectText(h.Panel())).not.toMatch(/^OwlGate 正常/);
    expect(button("托管")).toBeUndefined();
    icon("刷新");
    await h.flush();
    expect(button("托管")).toBeDefined();
  });

  it("keeps an expired Alpha result read-only on startup until Alpha itself answers", async () => {
    const live = Promise.withResolvers<unknown>();
    await open(timeline, { "v1.snapshot": (request: Read) => request.cachedOnly ? { ...snapshot(), dataStale: true } : live.promise });
    expect(requests("v1.snapshot").at(-1)).toMatchObject({ hostId: "env:Gcp", repoRoot: "/Alpha", exactRepo: true });
    expect(button("托管")).toBeUndefined();
    live.resolve(snapshot());
    await h.flush();
    press("托管");
    press("开始托管");
    expect(requests("v1.delegation.grantLease")).toMatchObject([{ hostId: "env:Gcp", scopeType: "repo", repoRoot: "/Alpha" }]);
  });

  it("loads the newly followed local repository even without another workspace event", async () => {
    const local = focus("local", "/Alpha");
    await open({ ...timeline, activeHost: "local", followWorkspace: false }, { "v1.workspaceHost": () => local });
    Object.assign(local, focus("local", "/Beta"));
    h.emitEvent("v1.workspaceHost.changed", local);
    pickHostRow(h, "follow");
    await h.flush();
    expect(requests("v1.snapshot").at(-1)).toMatchObject({ hostId: "local", repoRoot: "/Beta" });
    press("托管");
    press("开始托管");
    expect(requests("v1.delegation.grantLease")).toMatchObject([{ hostId: "local", scopeType: "repo", repoRoot: "/Beta" }]);
  });

  it("browses another worktree without using it as the delegation target", async () => {
    await open({ ...timeline, listScope: "host" });
    const other = findNodes(h.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("krill")).at(-1)!;
    h.press(other);
    await h.flush();
    expect(collectText(h.Panel())).toContain("当前工作树 krill");
    press("托管");
    press("开始托管");
    expect(requests("v1.delegation.grantLease")).toMatchObject([{ hostId: "env:Gcp", repoRoot: "/Alpha", scopeType: "repo" }]);
  });

  it.each(["move", "unresolved", "disabled", "started"])("invalidates the existing drawer on %s without widening the request", async (cause) => {
    await open(timeline);
    press("托管");
    const old = button("开始托管")!;
    if (cause === "move") move();
    else if (cause === "unresolved") h.emitEvent("v1.workspaceHost.changed", { hostId: null, workspaceId: null, repoRoot: null, unresolved: true });
    else if (cause === "disabled") push({ ...snapshot(), delegation: { ...snapshot().delegation!, enabled: false, reasonCode: "disabled_in_repo" } });
    else push({ ...snapshot(), presence: "resting", delegation: { ...snapshot().delegation!, presence: "resting" } });
    await h.flush();
    expect(button("开始托管")).toBeUndefined();
    h.press(old);
    expect(requests("v1.delegation.grantLease")).toEqual([]);
  });

  it("never sends Alpha preconditions to Beta when the new policy read fails", async () => {
    let timeout = true;
    await open({}, { "v1.config.show": (p: Read) => {
      if (timeout && p.repoRoot === "/Beta") throw new Error("timeout");
      return { ok: true, policy: snapshot(p.hostId, p.repoRoot).policy };
    } });
    move();
    await h.flush();
    expect(h.storage.get("settingsScope")).toBe("/Beta");
    expect(input().props["disabled"]).toBe(true);
    h.change(input(), "8");
    if (button("保存") && !button("保存")!.props["disabled"]) press("保存");
    expect(requests("v1.config.save")).toEqual([]);
    timeout = false;
    icon("刷新");
    await h.flush();
    save("8");
    expect(requests("v1.config.save")).toMatchObject([{ hostId: "env:Gcp", scope: "repo", repoRoot: "/Beta", expectHash: "/Beta", expectPath: "/Beta/.owlgate/policy.yaml" }]);
  });
});

describe("policy draft ownership", () => {
  it("does not select Alpha again when its save answers after a move", async () => {
    const reply = Promise.withResolvers<unknown>();
    await open({}, { "v1.config.save": () => reply.promise });
    save("9");
    move();
    push(snapshot("env:Gcp", "/Beta"));
    reply.resolve({ ok: true, policy: snapshot().policy, snapshot: snapshot() });
    await h.flush();
    icon("刷新");
    expect(requests("v1.snapshot").at(-1)).toMatchObject({ hostId: "env:Gcp", repoRoot: "/Beta" });
    expect(h.storage.get("settingsScope")).toBe("/Beta");
  });

  it("keeps a dirty repository when hidden instead of switching to global", async () => {
    await open();
    h.change(input(), "9");
    push({ ...snapshot(), repos: [], hiddenRepoPaths: ["/Alpha"] });
    expect(h.storage.get("settingsScope")).toBe("/Alpha");
    expect(input().props["value"]).toBe("9");
    expect(button("放弃修改")).toBeDefined();
    expect(button("保存")?.props["disabled"]).toBe(true);
    push(snapshot());
    press("保存");
    expect(requests("v1.config.save")).toMatchObject([{ scope: "repo", repoRoot: "/Alpha", patch: { review: { max_rounds: 9 } } }]);
  });

  it("rebuilds the global draft after discarding an edit while Alpha is hidden", async () => {
    const snap = snapshot(), globalPolicy = { ...snap.policy, source: "global" as const, crossFamily: { ...snap.policy.crossFamily, reviewer: "require_cross" as const } };
    await open();
    h.change(input(), "9");
    push({ ...snap, globalPolicy, repos: [], hiddenRepoPaths: ["/Alpha"] });
    press("放弃修改");
    await h.flush();
    expect(h.storage.get("settingsScope")).toBe(GLOBAL_SCOPE);
    save("8");
    const request = requests("v1.config.save").at(-1) as { patch: unknown };
    expect(request).toMatchObject({ scope: "global", expectHash: "G" });
    expect(request.patch).toEqual({ review: { max_rounds: 8 } });
  });

  it("loads the canonical baseline after discarding an edit on a newly aliased repository", async () => {
    await open();
    h.change(input(), "9");
    push({ ...snapshot(), repos: [{ path: "/Beta", name: "Beta", aliasPaths: ["/Alpha"] }] });
    expect(h.storage.get("settingsScope")).toBe("/Alpha");
    press("放弃修改");
    await h.flush();
    expect(h.storage.get("settingsScope")).toBe("/Beta");
    save("8");
    expect(requests("v1.config.save")).toMatchObject([{ scope: "repo", repoRoot: "/Beta", expectHash: "/Beta", expectPath: "/Beta/.owlgate/policy.yaml" }]);
  });

  it("keeps the failed last change, using the first success as its retry baseline", async () => {
    const first = Promise.withResolvers<unknown>(), second = Promise.withResolvers<unknown>();
    const writes = [first.promise, second.promise];
    await open({}, { "v1.config.save": () => writes.shift() });
    save("8");
    save("9");
    expect(requests("v1.config.save")).toHaveLength(2);
    const { policy } = snapshot();
    first.resolve({ ok: true, policy: { ...policy, review: { ...policy.review, max_rounds: 8 }, hashes: { global: "G", repo: "H8" } } });
    second.resolve({ ok: false, error: "timeout" });
    await h.flush();
    expect(input().props["value"]).toBe("9");
    expect(collectText(h.Panel())).toContain("timeout");
    press("保存");
    expect(requests("v1.config.save").at(-1)).toMatchObject({ repoRoot: "/Alpha", expectHash: "H8", patch: { review: { max_rounds: 9 } } });
  });

  it("restores a failed save and receipt only at their original host and scope", async () => {
    const reply = Promise.withResolvers<unknown>();
    await open({ settingsScope: GLOBAL_SCOPE }, { "v1.config.save": () => reply.promise });
    save("9");
    pickHostRow(h, "BuildPC");
    await h.flush();
    reply.resolve({ ok: false, error: "write timeout" });
    await h.flush();
    expect(collectText(h.Panel())).not.toContain("write timeout");
    pickHostRow(h, "Gcp");
    await h.flush();
    expect(input().props["value"]).toBe("9");
    expect(collectText(h.Panel())).toContain("write timeout");
    expect(button("保存")).toBeDefined();
  });

  it("keeps a failed repository save out of the global draft on return", async () => {
    const reply = Promise.withResolvers<unknown>();
    await open({}, { "v1.config.save": () => reply.promise });
    save("9");
    pickHostRow(h, "BuildPC");
    await h.flush();
    reply.resolve({ ok: false, error: "repository timeout" });
    await h.flush();
    pickHostRow(h, "Gcp");
    await h.flush();
    expect(h.storage.get("settingsScope")).toBe(GLOBAL_SCOPE);
    expect(collectText(h.Panel())).not.toContain("repository timeout");
    press("本仓库 Alpha");
    await h.flush();
    expect(input().props["value"]).toBe("9");
    expect(collectText(h.Panel())).toContain("repository timeout");
    press("保存");
    expect(requests("v1.config.save").at(-1)).toMatchObject({ hostId: "env:Gcp", repoRoot: "/Alpha", expectHash: "/Alpha", patch: { review: { max_rounds: 9 } } });
  });

  it("resolves the newest focus after discarding a draft that paused following", async () => {
    let current = focus();
    await open({}, { "v1.workspaceHost": () => current });
    h.change(input(), "9");
    move("local");
    expect(shownHost(h.Panel())).toBe("Gcp");
    icon("刷新");
    await h.flush();
    expect(requests("v1.snapshot").at(-1)).toMatchObject({ hostId: "env:Gcp", repoRoot: "/Alpha", isProbe: true });
    current = focus("local", "/Beta");
    press("放弃修改");
    await h.flush();
    icon("刷新");
    expect(requests("v1.snapshot").at(-1)).toMatchObject({ hostId: "local", repoRoot: "/Beta" });
  });

  it.each(["success", "failure", "newer edit", "discard scope"])("resumes at C after A → B → C only when a draft is settled (%s)", async (result) => {
    const reply = Promise.withResolvers<unknown>();
    let current = focus();
    await open({}, { "v1.workspaceHost": () => current, "v1.config.save": () => reply.promise });
    h.change(input(), "9");
    move("env:BuildPC");
    current = focus("local", "/C");
    h.emitEvent("v1.workspaceHost.changed", current);
    if (result === "discard scope") {
      press("全局默认");
      h.press(controls("Button", "放弃修改")[0]!);
    } else {
      press("保存");
      await h.flush();
      expect(shownHost(h.Panel())).toBe("Gcp");
      if (result === "newer edit") h.change(input(), "10");
      reply.resolve(result === "failure" ? { ok: false, error: "timeout" } : { ok: true, policy: snapshot().policy });
    }
    await h.flush();
    if (result === "failure" || result === "newer edit") {
      expect(shownHost(h.Panel())).toBe("Gcp");
      expect(input().props["value"]).toBe(result === "newer edit" ? "10" : "9");
      return;
    }
    icon("刷新");
    await h.flush();
    expect(requests("v1.snapshot").at(-1)).toMatchObject({ hostId: "local", repoRoot: "/C" });
    expect(requests("v1.snapshot").at(-1)).not.toHaveProperty("isProbe");
    press("托管");
    press("开始托管");
    expect(requests("v1.delegation.grantLease")).toMatchObject([{ hostId: "local", scopeType: "repo", repoRoot: "/C" }]);
  });

  it.each(["/Alpha", GLOBAL_SCOPE])("resumes after a successful save of %s even if scope changed while waiting", async (settingsScope) => {
    const reply = Promise.withResolvers<unknown>();
    let current = focus();
    await open({ settingsScope }, { "v1.workspaceHost": () => current, "v1.config.save": () => reply.promise });
    h.change(input(), "9");
    move("env:BuildPC");
    current = focus("local", "/C");
    h.emitEvent("v1.workspaceHost.changed", current);
    press("保存");
    press(settingsScope === GLOBAL_SCOPE ? "本仓库 Alpha" : "全局默认");
    await h.flush();
    expect(shownHost(h.Panel())).toBe("Gcp");
    expect(h.storage.get("settingsScope")).toBe(settingsScope === GLOBAL_SCOPE ? "/Alpha" : GLOBAL_SCOPE);
    reply.resolve({ ok: true, policy: snapshot().policy });
    await h.flush();
    icon("刷新");
    await h.flush();
    expect(requests("v1.snapshot").at(-1)).toMatchObject({ hostId: "local", repoRoot: "/C" });
    expect(requests("v1.snapshot").at(-1)).not.toHaveProperty("isProbe");
    press("托管");
    press("开始托管");
    expect(requests("v1.delegation.grantLease")).toMatchObject([{ hostId: "local", scopeType: "repo", repoRoot: "/C" }]);
  });

  it("dismisses the old pending switch when the footer discards in place", async () => {
    await open();
    h.change(input(), "9");
    press("全局默认");
    h.press(controls("Button", "放弃修改").at(-1)!);
    await h.flush();
    expect(h.storage.get("settingsScope")).toBe("/Alpha");
    expect(collectText(h.Panel())).not.toContain("当前范围有未保存的修改");
  });
});

describe("host settings and receipts", () => {
  it("keeps the global update choice across warm hosts and locks stale settings", async () => {
    await open(system, { "v1.cliAutoUpdate.set": { ok: true } });
    pickHostRow(h, "BuildPC");
    await h.flush();
    h.change(toggle("自动更新 CLI"), false);
    await h.flush();
    pickHostRow(h, "Gcp");
    await h.flush();
    expect(toggle("自动更新 CLI").props["checked"]).toBe(false);
    push({ ...snapshot(), dataStale: true, hostError: "timeout" });
    expect(toggle("自动更新 CLI").props["disabled"]).toBe(true);
  });

  it("rolls back the global update choice when a write fails on a different host", async () => {
    const late = Promise.withResolvers<unknown>();
    await open(system, { "v1.cliAutoUpdate.set": () => late.promise });
    pickHostRow(h, "BuildPC");
    await h.flush();
    h.change(toggle("自动更新 CLI"), false);
    pickHostRow(h, "Gcp");
    await h.flush();
    expect(toggle("自动更新 CLI").props["checked"]).toBe(false);
    late.resolve({ ok: false, error: "timeout" });
    await h.flush();
    expect(toggle("自动更新 CLI").props["checked"]).toBe(true);
    pickHostRow(h, "BuildPC");
    await h.flush();
    expect(toggle("自动更新 CLI").props["checked"]).toBe(true);
  });

  it("drops a guidance read started before the switch was changed", async () => {
    const late = Promise.withResolvers<unknown>(), status = { enabled: true, agents: [] };
    await open(system, {
      "v1.guidance.status": (p: { force?: boolean }) => p.force ? late.promise : { ok: true, status },
      "v1.guidance.action": { ok: true, status: { ...status, enabled: false } },
    });
    icon("刷新 Agent 接入状态");
    h.change(toggle("启用自动提醒"), false);
    await h.flush();
    late.resolve({ ok: true, status });
    await h.flush();
    expect(toggle("启用自动提醒").props["checked"]).toBe(false);
  });

  it.each(["timezone", "start"])("invalidates successful probes on external %s changes and rejects invalid windows", async (key) => {
    const snap = snapshot(), policy = { ...snap.policy, source: "global" as const }, window = { start: "23:00", end: "08:30", timezone: "UTC" };
    const global = (value: string) => ({ ...policy, delegation: { ...policy.delegation!, quiet_window: { ...window, [key]: value } } });
    await open({ settingsScope: GLOBAL_SCOPE }, {
      "v1.snapshot": { ...snap, globalPolicy: global(window[key as keyof typeof window]) },
      "v1.delegation.testScript": { ok: true, state: "resting", reason: "probe_result" },
    });
    press("测试");
    await h.flush();
    expect(collectText(h.Panel())).toContain("probe_result");
    push({ ...snap, globalPolicy: global(key === "start" ? "22:00" : "Asia/Shanghai") });
    expect(collectText(h.Panel())).not.toContain("probe_result");
    h.change(input("默认托管时段"), "25:00-09:00");
    if (!button("测试")!.props["disabled"]) press("测试");
    expect(requests("v1.delegation.testScript")).toHaveLength(1);
  });

  it.each(["refresh", "reenter"])("retries a timed-out model list on %s", async (how) => {
    await open({}, { "v1.models.list": () => { throw new Error("timeout"); } });
    const count = requests("v1.models.list").length;
    if (how === "refresh") icon("刷新");
    else { press("← 时间线"); icon("设置"); }
    await h.flush();
    expect(requests("v1.models.list")).toHaveLength(count + 1);
  });

  it.each(["refresh", "reenter"])("retries a failed manual catalog read even inside the success TTL on %s", async (how) => {
    let calls = 0;
    await open({}, { "v1.models.list": () => {
      if (++calls === 2) throw new Error("timeout");
      return { ok: true, models: [] };
    } });
    h.press(findNodes(h.Panel(), (n) => n.type === "ListItem")[0]!);
    icon("刷新模型目录");
    await h.flush();
    expect(calls).toBe(2);
    if (how === "refresh") icon("刷新");
    else { press("← 时间线"); icon("设置"); }
    await h.flush();
    expect(calls).toBe(3);
  });

  it("requires a positive clear receipt and shows pending refresh", async () => {
    const pending = Promise.withResolvers<unknown>();
    await open(system, { "diagnostics.clear": null, "v1.snapshot": (p: Read) => p.cachedOnly ? snapshot() : pending.promise });
    icon("清空日志");
    await h.flush();
    expect(collectText(h.Panel())).toContain("操作失败");
    icon("刷新");
    expect(collectText(h.Panel())).toMatch(/^OwlGate 同步中/);
    pending.resolve(snapshot());
    await h.flush();
    expect(collectText(h.Panel())).toMatch(/^OwlGate 正常/);
  });
});
