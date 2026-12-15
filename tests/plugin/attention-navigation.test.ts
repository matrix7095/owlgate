import { expect, it } from "vitest";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel } from "./helpers/panel-harness.js";
import { m } from "../../src/apps/plugin/i18n/index.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/v1-panel-service.js";

const fixtures = loadPanelCheckScenarios();

it.each(["zh-CN", "en"] as const)("can focus, inspect, and return without changing the active worktree (%s)", async (locale) => {
  const fixture = fixtures[locale === "en" ? "timeline_host_en" : "timeline_host"]!;
  const h = mountPanel({ locale, initialStorage: fixture.storage!, requests: fixture.requests! });
  const lo = { locale };
  const press = (label: string) => h.press(findNodes(h.Panel(), n => n.type === "Button" && collectText(n) === label)[0]!);
  try {
    h.setup(); await h.flush();
    const before = h.requestsSent.length;
    press(m.timeline_filter_attention({ count: 1 }, lo));
    const filtered = h.render("attention");
    expect(collectText(filtered)).toContain("krill");
    expect(collectText(filtered)).not.toContain("ratfish");
    h.press(findNodes(filtered, n => n.type === "ListItem" && collectText(n).includes("krill"))[0]!);
    expect(collectText(h.Panel())).toContain(m.timeline_return_host({}, lo));
    press(m.timeline_return_host({}, lo));
    expect(collectText(h.Panel())).not.toContain("ratfish");
    press(m.timeline_filter_all({ count: 3 }, lo));
    expect(collectText(h.Panel())).toContain("ratfish");
    expect(h.requestsSent).toHaveLength(before);
  } finally { h.dispose(); }
});

it("protects a dirty draft on manual host switch and never saves to the new host", async () => {
  const fixture = fixtures["settings_policy_dirty"]!;
  const base = fixture.requests!["v1.snapshot"] as V1PanelSnapshot;
  const h = mountPanel({ initialStorage: fixture.storage!, requests: { ...fixture.requests,
    "v1.snapshot": (p: { hostId?: string }) => ({ ...base, hostId: p.hostId ?? "local" }),
  } });
  const select = () => findNodes(h.Panel(), n => n.type === "Select" && n.props["label"] === "主机")[0]!;
  try {
    h.setup(); await h.flush();
    const target = (select().props["options"] as { value: string }[]).find(o => o.value !== "local")!.value;
    h.change(select(), target); await h.flush();
    expect(select().props["value"]).toBe("local");
    const confirm = () => findNodes(h.render("draft guard"), n => n.type === "Button" && collectText(n) === "放弃并切换");
    expect(confirm()).toHaveLength(1);
    h.press(findNodes(h.Panel(), n => n.type === "Button" && collectText(n) === "取消")[0]!);
    expect(confirm()).toHaveLength(0);
    expect(select().props["value"]).toBe("local");
    h.change(select(), target);
    h.press(confirm()[0]!); await h.flush();
    expect(select().props["value"]).toBe(target);
    expect(h.requestsSent.some(r => r.method === "v1.config.save")).toBe(false);
  } finally { h.dispose(); }
});
