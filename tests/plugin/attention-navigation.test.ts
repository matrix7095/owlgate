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

it.each(["zh-CN", "en"] as const)("keeps the full local host name outside the narrow selector (%s)", async (locale) => {
  const fixture = fixtures[locale === "en" ? "timeline_host_en" : "timeline_host"]!;
  const base = fixture.requests!["v1.snapshot"] as V1PanelSnapshot;
  const hosts = base.hosts.map(h => h.hostId === "local" ? { ...h, label: "本地 (BuildPC)" } : h);
  const h = mountPanel({ locale, initialStorage: fixture.storage!, requests: { ...fixture.requests, "v1.snapshot": { ...base, hosts } } });
  try {
    h.setup(); await h.flush();
    const panel = h.render("host label");
    const opts = findNodes(panel, n => n.type === "Select")[0]!.props["options"] as { value: string; label: string }[];
    const label = locale === "en" ? "Local" : "本地";
    expect(opts.find(o => o.value === "local")?.label).toBe(label);
    expect(opts.find(o => o.value === "env:Gcp")?.label).toBe("Gcp");
    expect(collectText(panel)).toContain(label + " (BuildPC)");
  } finally { h.dispose(); }
});

it("unlocks jumps on host changes and keeps a reused step locked when the earlier request settles", async () => {
  const fixture = fixtures["timeline_worktree"]!;
  const base = fixture.requests!["v1.snapshot"] as V1PanelSnapshot;
  const pending: ((value: unknown) => void)[] = [];
  const h = mountPanel({ initialStorage: fixture.storage!, requests: { ...fixture.requests,
    "v1.snapshot": (p: { hostId?: string }) => ({ ...base, hostId: p.hostId ?? "local" }),
    "v1.jump": () => new Promise(resolve => pending.push(resolve)),
  } });
  const button = () => findNodes(h.Panel(), n => n.type === "Button" && collectText(n) === "打开终端")[0];
  try {
    h.setup(); await h.flush();
    h.press(button()!);
    expect(pending).toHaveLength(1);
    for (const target of ["env:Gcp", "local"]) {
      h.change(findNodes(h.Panel(), n => n.type === "Select" && n.props["label"] === "主机")[0]!, target);
      await h.flush();
      expect(button()?.props["disabled"]).toBe(false);
    }
    h.press(button()!);
    expect(pending).toHaveLength(2);
    pending[0]!({ ok: false, mode: "error", message: "old-host-message" });
    await h.flush();
    expect(collectText(h.Panel())).not.toContain("old-host-message");
    expect(button()).toBeUndefined();
    pending[1]!({ ok: true, message: "new-host-message" });
    await h.flush();
    expect(collectText(h.Panel())).toContain("new-host-message");
    expect(button()?.props["disabled"]).toBe(false);
  } finally { h.dispose(); }
});
