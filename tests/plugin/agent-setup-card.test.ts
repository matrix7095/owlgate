import { describe, expect, it } from "vitest";
import { loadRemoteGuidanceStatus } from "../helpers/paired-host.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, type VNode } from "./helpers/panel-harness.js";

const agent = (id: string, state: string, skill?: string) => ({
  id, name: id, supported: true, state, reason: "", actionHint: null, configPaths: [], ...(skill ? { skill: { state: skill, path: `/h/${id}` } } : {}),
});

async function openCard(agents: readonly unknown[], enabled = true, actionError?: string) {
  const scenario = loadPanelCheckScenarios()["settings_system"]!;
  const status = { enabled, agents };
  let failRefresh = false;
  const h = mountPanel({
    locale: "zh-CN",
    initialStorage: scenario.storage ?? {}, initialPluginStorage: scenario.storage ?? {},
    requests: {
      ...scenario.requests,
      "v1.guidance.status": () => failRefresh ? { ok: false, error: "refresh failed" } : { ok: true, hostId: "local", status: { ...status } },
      "v1.guidance.action": actionError ? { ok: false, error: actionError } : { ok: true, hostId: "local", status },
    },
  });
  h.setup();
  await h.flush();
  const button = (label: string): VNode[] => findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === label);
  const toggle = () => h.press(findNodes(h.Panel(), (n) => n.type === "IconButton" && (n.props["label"] === "展开 Agent 名单" || n.props["label"] === "收起 Agent 名单"))[0]!);
  const refresh = async (next: readonly unknown[] | null = status.agents) => {
    failRefresh = next === null;
    if (next) status.agents = next;
    h.press(findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "刷新 Agent 接入状态")[0]!);
    await h.flush();
  };
  return { h, button, toggle, refresh, text: () => collectText(h.Panel()) };
}

describe("Agent setup card", () => {
  it("shows a missing or outdated skill on hooked agents and repairs that agent", async () => {
    const { h, button, text } = await openCard([agent("claude", "active", "missing"), agent("codex", "active", "outdated"), agent("pi", "active", "ready")]);
    expect(text()).toContain("Agent 接入");
    expect(text()).toContain("1/3 已就绪");
    expect(text()).toContain("缺 skill");
    expect(text()).toContain("skill 待更新");
    expect(button("移除")).toHaveLength(1);
    expect(button("一键安装")[0]!.props["variant"]).toBe("solid");
    h.press(button("补齐")[0]!);
    await h.flush();
    expect(h.requestsSent.find((r) => r.method === "v1.guidance.action")?.payload).toMatchObject({ hostId: "local", action: "install", agent: "claude" });
  });

  it("keeps the switch visible and shows one shared note for five ready agents", async () => {
    const agents = ["claude", "codex", "opencode", "pi", "antigravity"].map((id) => agent(id, "active", "external"));
    const { h, button, text, toggle, refresh } = await openCard(agents);
    expect(text()).toContain("5/5 已就绪");
    expect(button("移除")).toHaveLength(0);
    expect(button("全部移除")).toHaveLength(0);
    expect(findNodes(h.Panel(), (n) => n.type === "Switch" && n.props["label"] === "启用自动提醒")).toHaveLength(1);
    toggle();
    await refresh();
    expect(button("移除")).toHaveLength(5);
    expect(text().match(/由其他工具管理/g)).toHaveLength(1);
    expect(button("全部移除")).toHaveLength(1);
    toggle();
    expect(button("移除")).toHaveLength(0);
    expect(h.requestsSent.some((r) => r.method === "v1.guidance.action")).toBe(false);
  });

  it("puts problems first and respects collapse until a new problem arrives", async () => {
    const ready = agent("claude", "active", "ready"), trust = agent("codex", "needs_trust", "external");
    const { text, toggle, refresh } = await openCard([ready, trust]);
    expect(text()).toMatch(/codex.*待确认信任.*claude/s);
    toggle();
    await refresh([trust, ready]);
    expect(text()).not.toContain("待确认信任");
    await refresh([ready, agent("codex", "active", "outdated")]);
    expect(text()).toContain("skill 待更新");
    await refresh([ready]);
    expect(text()).not.toContain("全部移除");
  });

  it("keeps a repair collapsed through a failed refresh and retry", async () => {
    const { text, toggle, refresh } = await openCard([agent("claude", "active", "missing")]);
    toggle();
    await refresh(null);
    expect(text()).toContain("refresh failed");
    await refresh();
    expect(text()).toContain("0/1 已就绪");
    expect(text()).not.toContain("缺 skill");
    await refresh([agent("claude", "active", "outdated")]);
    expect(text()).toContain("skill 待更新");
  });

  it("keeps a repair collapsed when the reminder switch rolls back", async () => {
    const { h, text, toggle } = await openCard([agent("claude", "active", "missing")], true, "toggle failed");
    toggle();
    const reminders = () => findNodes(h.Panel(), (n) => n.type === "Switch" && n.props["label"] === "启用自动提醒")[0]!;
    h.change(reminders(), false);
    await h.flush();
    expect(text()).toContain("toggle failed");
    expect(reminders().props["checked"]).toBe(true);
    expect(text()).not.toContain("缺 skill");
  });

  it("counts an external skill as ready and says that OwlGate leaves it alone", async () => {
    const { button, text, toggle } = await openCard([agent("claude", "active", "external"), agent("pi", "active", "ready")]);
    expect(text()).toContain("2/2 已就绪");
    toggle();
    expect(text()).toContain("claude 的 skill 由其他工具管理");
    expect(button("一键安装")[0]!.props["variant"]).toBe("outline");
  });

  it("keeps paused reminders compact and reveals help without opening the list", async () => {
    const { h, button, text } = await openCard([agent("claude", "paused_by_switch", "ready")], false);
    expect(text()).toContain("已关闭");
    expect(text()).not.toContain("不拦截操作");
    h.press(findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "自动提醒说明")[0]!);
    expect(text()).toContain("不拦截操作");
    expect(button("移除")).toHaveLength(0);
  });

  it("offers a skill repair while reminders are paused", async () => {
    const { button, text } = await openCard([agent("claude", "paused_by_switch", "missing")], false);
    expect(text()).toContain("已关闭");
    expect(text()).toContain("缺 skill");
    expect(button("补齐")).toHaveLength(1);
  });

  it("makes no skill claim for an older CLI that does not report it", async () => {
    const { button, text, toggle } = await openCard([agent("claude", "active")]);
    expect(text()).toContain("1/1 已生效");
    expect(text()).toContain("只能安装会话提醒");
    toggle();
    expect(text()).toContain("已安装");
    expect(text()).not.toContain("已就绪");
    expect(button("补齐")).toHaveLength(0);
  });

  it("parses the optional skill field from a paired host and drops unknown states", async () => {
    const agents = [agent("claude", "active", "external"), agent("codex", "active", "surprise"), agent("pi", "active")];
    const res = await loadRemoteGuidanceStatus("Gcp", {
      runRemote: async () => ({ ok: true, output: { schema_version: 1, ok: true, command: "guidance", protocol_version: 1, data: { enabled: true, agents } } }),
    });
    expect(res.status?.agents.map((a) => a.skill)).toEqual([{ state: "external", path: "/h/claude" }, undefined, undefined]);
  });
});
