import { describe, expect, it } from "vitest";
import { loadRemoteGuidanceStatus } from "../../src/apps/plugin/remote-host-service.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, type VNode } from "./helpers/panel-harness.js";

const agent = (id: string, state: string, skill?: string) => ({
  id, name: id, supported: true, state, reason: "", actionHint: null, configPaths: [], ...(skill ? { skill: { state: skill, path: `/h/${id}` } } : {}),
});

async function openCard(agents: readonly unknown[], enabled = true) {
  const scenario = loadPanelCheckScenarios()["settings_system"]!;
  const status = { enabled, agents };
  const h = mountPanel({
    locale: "zh-CN",
    initialStorage: scenario.storage ?? {}, initialPluginStorage: scenario.storage ?? {},
    requests: { ...scenario.requests, "v1.guidance.status": { ok: true, hostId: "local", status }, "v1.guidance.action": { ok: true, hostId: "local", status } },
  });
  h.setup();
  await h.flush();
  const button = (label: string): VNode[] => findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === label);
  return { h, button, text: () => collectText(h.Panel()) };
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

  it("counts an external skill as ready and says that OwlGate leaves it alone", async () => {
    const { button, text } = await openCard([agent("claude", "active", "external"), agent("pi", "active", "ready")]);
    expect(text()).toContain("2/2 已就绪");
    expect(text()).toContain("skill 由其他工具管理，OwlGate 不会改动它");
    expect(button("一键安装")[0]!.props["variant"]).toBe("outline");
  });

  it("offers a skill repair while reminders are paused", async () => {
    const { button, text } = await openCard([agent("claude", "paused_by_switch", "missing")], false);
    expect(text()).toContain("已关闭");
    expect(text()).toContain("缺 skill");
    expect(button("补齐")).toHaveLength(1);
  });

  it("makes no skill claim for an older CLI that does not report it", async () => {
    const { button, text } = await openCard([agent("claude", "active")]);
    expect(text()).toContain("1/1 已生效");
    expect(text()).toContain("已安装");
    expect(text()).toContain("只能安装会话提醒");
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
