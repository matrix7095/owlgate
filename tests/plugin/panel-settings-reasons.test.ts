import { afterEach, describe, expect, it, vi } from "vitest";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import { formatSyncTime } from "../../src/apps/plugin/panel/format/values.js";
import { describeStatusBar } from "../../src/apps/plugin/status-bar/text.js";
import { StatusBar } from "../../src/apps/plugin/status-bar/widget.js";
import { PluginUpdater } from "../../src/apps/plugin/updates/plugin-updater.js";
import { UpdateState } from "../../src/apps/plugin/updates/state.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { auditDesignSystemInvariants } from "./helpers/orca-layout-validator.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, type MountedPanel, type VNode } from "./helpers/panel-harness.js";

const scenarios = loadPanelCheckScenarios();
const open: MountedPanel[] = [];
afterEach(() => {
  vi.useRealTimers();
  while (open.length > 0) open.pop()!.dispose();
});

const snapOf = (name: string) => scenarios[name]!.requests!["v1.snapshot"] as V1PanelSnapshot;
async function show(name: string, requests: Record<string, unknown> = {}) {
  const { storage, requests: known } = scenarios[name]!, panel = mountPanel({ requests: { ...known, ...requests }, initialStorage: storage!, locale: String(storage!["panel.locale"]) });
  open.push(panel);
  panel.setup();
  await panel.flush();
  return panel;
}
const buttons = (tree: unknown, label: string | RegExp): VNode[] => findNodes(tree, (n) => n.type === "Button" && collectText(n.props["children"]).match(label) !== null);
/** The first answer is old data, and the next one does not come. */
const thenWaits = (snap: V1PanelSnapshot) => {
  let asked = 0;
  return () => (asked++ === 0 ? snap : new Promise(() => {}));
};
const yesterday = () => {
  const day = new Date();
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1, 18, 6).toISOString();
};

describe("settings that can only be read say why", () => {
  it.each([
    ["settings_policy", "正在同步，完成后才能修改。当前数据：昨天 18:06"],
    ["settings_policy_en", "Syncing. You can edit when it is done. This data is from yesterday 18:06."],
  ])("%s while the host has not answered yet", async (name, reason) => {
    const old = { ...snapOf(name), dataStale: true, lastSuccessAt: yesterday(), timelineSyncedAt: yesterday() }, tree = (await show(name, { "v1.snapshot": thenWaits(old) })).render(name);
    expect(collectText(tree)).toContain(reason);
    expect(auditDesignSystemInvariants(tree, { locale: name.endsWith("_en") ? "en" : "zh-CN" }).issues).toEqual([]);
  });

  it.each([["settings_offline", "连上主机之前只能看，不能改。"], ["settings_offline_en", "You can look but not edit until the host answers."]])("%s when the host did not answer", async (name, reason) => {
    const tree = (await show(name)).render(name), rows = findNodes(tree, (n) => n.type === "ListItem" && /GPT|Opus/.test(collectText(n)));
    expect(collectText(tree)).toContain(reason);
    // The names stay clear, and only what would change something is pale.
    expect(rows).toHaveLength(4);
    expect(rows.every((n) => !n.props["disabled"] && !n.props["onPress"])).toBe(true);
    const order = findNodes(tree, (n) => n.type === "IconButton" && ["collapse", "expand", "delete"].includes(String(n.props["icon"])));
    expect(order.length).toBeGreaterThan(0);
    expect(order.every((n) => n.props["disabled"] === true)).toBe(true);
  });

  it("does not say so when they can be changed, nor in the timeline", async () => {
    for (const name of ["settings_policy", "settings_system", "offline"]) expect(collectText((await show(name)).render(name))).not.toMatch(/不能改|才能修改/);
  });

  it("names the day of data from another day", () => {
    const at = (days: number) => { const day = new Date(); return new Date(day.getFullYear(), day.getMonth(), day.getDate() - days, 9, 5).toISOString(); };
    expect(formatSyncTime(at(0), "zh-CN")).toBe("09:05");
    expect(formatSyncTime(at(1), "zh-CN")).toBe("昨天 09:05");
    expect(formatSyncTime(at(1), "en")).toBe("yesterday 09:05");
    expect(formatSyncTime(at(3), "zh-CN")).toMatch(/^\d+月\d+日 09:05$/);
    expect(formatSyncTime(at(3), "en")).toMatch(/^[A-Z][a-z]{2} \d+ 09:05$/);
    expect(formatSyncTime(null, "zh-CN")).toBe("未知时间");
  });
});

describe("the list of candidates", () => {
  const codexIsEmpty = { "v1.quotas.list": { ok: true, hostId: "local", agents: [{ agent: "codex", status: "ok", session: null, weekly: { remainingPct: 0, usedPercent: 100, windowMinutes: 10080 } }] } };
  it("tells that a model without quota is skipped, also the first one", async () => {
    expect(collectText((await show("settings_policy", codexIsEmpty)).render("quota"))).toContain("额度已耗尽，先跳过");
  });

  it("adds a model that is not in the list, and none when all are", async () => {
    const panel = await show("settings_policy"), names = () => findNodes(panel.render("names"), (n) => n.type === "List" && /^Reviewer 候选 \d+$/.test(String(n.props["label"]))).map((n) => collectText(n).split(" 首选")[0]!.trim());
    const listed = (scenarios["settings_policy"]!.requests!["v1.models.list"] as { models: unknown[] }).models.length;
    for (let i = names().length; i < listed; i += 1) {
      panel.press(buttons(panel.render("add"), "添加候选")[0]!);
      await panel.flush();
    }
    expect(names()).toHaveLength(listed);
    expect(new Set(names()).size).toBe(listed);
    panel.press(buttons(panel.render("add one more"), "添加候选")[0]!);
    await panel.flush();
    expect(names().at(-1)).toContain("选择模型");
  });
});

describe("updates of the plugin", () => {
  const withUpdate = (extra: object = {}) => ({ "v1.snapshot": { ...snapOf("settings_system"), pluginVersion: "5.1.2", cliVersion: "5.1.2", pluginUpdate: { latestVersion: "5.1.3", updateAvailable: true, pluginKey: "owlgate", command: "orca plugin update owlgate", ...extra } } });

  it("says on the button which version comes", async () => {
    const tree = (await show("settings_policy", withUpdate())).render("update");
    expect(buttons(tree, "更新到 v5.1.3")).toHaveLength(1);
    expect(collectText(tree).match(/v5\.1\.\d/g)).toEqual(["v5.1.2", "v5.1.3"]);
  });

  it("copies the command when the new version needs an approval, because the update would fail again", async () => {
    const approvalCommand = "orca plugin update owlgate --approve ap1-x", panel = await show("settings_system", withUpdate({ approvalCommand })), tree = panel.render("approval");
    expect(buttons(tree, /更新插件|更新到/)).toHaveLength(0);
    const copies = buttons(tree, "复制审批命令");
    expect(copies.map((n) => n.props["variant"])).toEqual(["solid", "outline"]);
    for (const button of copies) panel.press(button);
    await panel.flush();
    expect(panel.requestsSent.filter(({ method }) => method === "diagnostics.copy").map(({ payload }) => payload)).toEqual([{ text: approvalCommand }, { text: approvalCommand }]);
    expect(panel.requestsSent.some(({ method }) => method === "v1.updatePlugin")).toBe(false);
  });

  it("looks for a new version every six hours while Orca runs", async () => {
    vi.useFakeTimers();
    const hour = 3_600_000, stored = new Map<string, unknown>(), storage = { get: async (key: string) => stored.get(key) ?? null, set: async (key: string, value: unknown) => void stored.set(key, value) };
    let nowMs = 1_700_000_000_000, tag = `v${PLUGIN_VERSION}`, asked = 0;
    const posted: string[] = [], session = { isDisposed: false, activeHost: "local" }, updates = new UpdateState(storage as never, () => nowMs, false);
    const updater = new PluginUpdater({
      session, updates, board: { repost: (hostId: string) => void posted.push(hostId) }, now: () => nowMs, fetchTag: async () => { asked += 1; return { ok: true, tag }; }, inspect: async () => null,
    } as never);
    const pass = async (hours: number) => { for (let i = 0; i < hours; i += 1) { nowMs += hour; await vi.advanceTimersByTimeAsync(hour); } };
    await updater.watch();
    expect([asked, posted.length]).toEqual([1, 0]);
    await pass(5);
    expect(asked).toBe(1);
    tag = "v99.0.0";
    await pass(1);
    expect([asked, posted.length, updates.targetVersion]).toEqual([2, 1, "99.0.0"]);
    // The panel hears of a version once.
    await pass(6);
    expect([asked, posted.length]).toEqual([3, 1]);
    updater.stop();
    await pass(12);
    expect(asked).toBe(3);
  });
});

describe("the status bar and the header say the same", () => {
  const stale = { ...snapOf("settings_policy"), dataStale: true, hostError: "timeout" } as V1PanelSnapshot, fresh = snapOf("settings_policy");
  it("shows that old data is read again", () => {
    expect(describeStatusBar(stale, "zh-CN").text).toContain("同步失败");
    expect(describeStatusBar(stale, "zh-CN", undefined, true)).toMatchObject({ text: "OwlGate · 同步中", tone: "neutral" });
    expect(describeStatusBar(fresh, "zh-CN", undefined, true)).toEqual(describeStatusBar(fresh, "zh-CN"));
  });

  it("does so exactly while the panel waits for the host on the screen", async () => {
    const shown: string[] = [], session = { activeHost: "local", chosenRepo: () => null, locale: "zh-CN", isDisposed: false };
    const bar = new StatusBar({ orca: { host: { has: () => true, call: async (_name: string, entry: { text: string }) => void shown.push(entry.text) } }, session, snapshots: { current: () => stale }, now: () => 0, live: {} } as never);
    let answer = (_: string) => {};
    const waiting = bar.during("local", new Promise<string>((resolve) => { answer = resolve; }));
    void bar.during("env:Gcp", Promise.reject(new Error("late"))).catch(() => {});
    answer("ok");
    expect(await waiting).toBe("ok");
    bar.stop();
    expect(shown).toEqual(["OwlGate · 同步中", "OwlGate · 同步失败"]);
  });
});
