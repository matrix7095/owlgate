import { describe, expect, it } from "vitest";
import { collectText, findNodes, hostOptions, hostSelect, loadPanelCheckScenarios, mountPanel, pickHostRow, shownHost, type MountedPanel, type VNode } from "./helpers/panel-harness.js";

function mount(name = "host_menu_en", storage: Record<string, unknown> = {}) {
  const sc = loadPanelCheckScenarios()[name]!;
  return mountPanel({ locale: "en", requests: sc.requests!, initialStorage: { ...sc.storage, ...storage } });
}
const labels = (h: MountedPanel) => hostOptions(h.Panel()).map((o) => o.label);

describe("host select", () => {
  it("is a native Select that pops over the panel instead of an inline menu", async () => {
    const h = mount();
    try {
      h.setup(); await h.flush();
      expect(hostSelect(h.Panel()).props).toMatchObject({ labelHidden: true, value: "@follow" });
      expect(findNodes(h.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("Follow active workspace"))).toHaveLength(0);
    } finally { h.dispose(); }
  });

  it("shows only the host name when closed and explains follow vs pinned in group headers", async () => {
    const h = mount();
    try {
      h.setup(); await h.flush();
      expect(labels(h)).toEqual([
        "Follow · switches with the Orca workspace", "MBP14",
        "Pinned · stays when you switch workspaces", "MBP14 · This device · Current", "Gcp", "BuildPC", "WinNas · Offline",
      ]);
      expect(hostOptions(h.Panel()).filter((o) => o.disabled).map((o) => o.value)).toEqual(["@hdr-follow", "@hdr-pin"]);
      expect(shownHost(h.Panel())).toBe("MBP14");
      const before = h.requestsSent.length;
      h.change(hostSelect(h.Panel()), "@hdr-pin"); await h.flush();
      expect(hostSelect(h.Panel()).props["value"]).toBe("@follow");
      expect(h.requestsSent).toHaveLength(before);
    } finally { h.dispose(); }
  });

  it("pins a picked host, pins the current host without reloading, and returns to following", async () => {
    const h = mount();
    try {
      h.setup(); await h.flush();
      const before = h.requestsSent.filter((r) => r.method === "v1.snapshot").length;
      pickHostRow(h, "MBP14"); await h.flush();
      expect(h.requestsSent.filter((r) => r.method === "v1.snapshot")).toHaveLength(before);
      expect(hostSelect(h.Panel()).props["value"]).toBe("local");
      expect(shownHost(h.Panel())).toBe("MBP14");
      expect(labels(h)[1]).toBe("Follow active workspace");
      const lookups = h.requestsSent.filter((r) => r.method === "v1.workspaceHost").length;
      pickHostRow(h, "follow"); await h.flush();
      expect(h.requestsSent.filter((r) => r.method === "v1.workspaceHost")).toHaveLength(lookups + 1);
      pickHostRow(h, "Gcp"); await h.flush();
      expect(shownHost(h.Panel())).toBe("Gcp");
      expect(labels(h)[1]).toBe("Follow active workspace");
      expect(labels(h)).toContain("MBP14 · This device");
    } finally { h.dispose(); }
  });

  it("marks this device and the current host in Chinese, and moves Current after pinning a remote host", async () => {
    const sc = loadPanelCheckScenarios()["host_menu"]!;
    const h = mountPanel({ locale: "zh-CN", requests: sc.requests!, initialStorage: sc.storage! });
    try {
      h.setup(); await h.flush();
      expect(labels(h).slice(0, 4)).toEqual(["自动跟随 · 随 Orca 左栏的工作区切换主机", "MBP14", "固定主机 · 切换工作区时不变", "MBP14 · 本机 · 当前"]);
      pickHostRow(h, "Gcp"); await h.flush();
      expect(labels(h).slice(1, 5)).toEqual(["跟随当前活动工作区", "固定主机 · 切换工作区时不变", "MBP14 · 本机", "Gcp"]);
      expect(shownHost(h.Panel())).toBe("Gcp");
    } finally { h.dispose(); }
  });

  it("keeps following until an unsaved draft is discarded", async () => {
    const h = mount("settings_policy_dirty_en");
    try {
      h.setup(); await h.flush();
      pickHostRow(h, "Gcp"); await h.flush();
      expect(hostSelect(h.Panel()).props["value"]).toBe("@follow");
      h.press(findNodes(h.render(), (n) => n.type === "Button" && n.props["tone"] === "warning" && n.props["variant"] === "outline")[0]!);
      await h.flush();
      expect(shownHost(h.Panel())).toBe("Gcp");
    } finally { h.dispose(); }
  });

  it("leaves the current host's problem to the header chip", async () => {
    const sc = loadPanelCheckScenarios()["host_menu_en"]!;
    const failing = mountPanel({ locale: "en", initialStorage: sc.storage!, requests: { ...sc.requests,
      "v1.snapshot": (p: { cachedOnly?: boolean }) => { if (p.cachedOnly) return null; throw new Error("timeout"); },
    } });
    try {
      failing.setup(); await failing.flush();
      expect(hostOptions(failing.Panel()).find((o) => o.value === "local")!.label).toBe("Local · Current");
    } finally { failing.dispose(); }
  });
});

describe("review drawer layout", () => {
  it.each(["summary", "preview", "list", "detail"])("caps its height and scrolls only the body (%s)", async (view) => {
    const sc = loadPanelCheckScenarios()["review_drawer_en"]!;
    const base = (sc.requests!["reviewDiagnostics.list"] as Record<string, unknown>[])[0]!;
    const h = mountPanel({ locale: "en", initialStorage: sc.storage!, requests: { ...sc.requests,
      "reviewDiagnostics.list": Array.from({ length: 7 }, (_, i) => ({ ...base, caseId: `c${i}` })),
      "reviewDiagnostics.trace": { reason: "partial", events: [{ kind: "result", call: 1, atMs: 150 }] },
    } });
    const drawer = () => findNodes(h.render(), (n) => n.type === "Box" && n.props["border"] === true && collectText(n).startsWith("Review diagnostics"))[0]!;
    const press = async (label: RegExp) => { h.press(findNodes(drawer(), (n) => n.type === "Button" && label.test(collectText(n)))[0]!); await h.flush(); };
    const actions: Record<string, readonly string[]> = {
      summary: ["Copy machine summary", "Preview copy", "Browse rounds (7)"],
      preview: ["Copy machine summary", "Back", "Browse rounds (7)"],
      list: ["Back", "Next"],
      detail: ["Back", "Copy trace", "Select a tool status line"],
    };
    try {
      h.setup(); await h.flush();
      if (view === "preview") await press(/^Preview copy$/);
      if (view === "list" || view === "detail") await press(/^Browse rounds/);
      if (view === "detail") await press(/^Round /);
      expect(drawer().props).toMatchObject({ shrink: false, maxHeight: 280 });
      expect(drawer().props["scroll"]).toBeUndefined();
      const [body, ...rest] = findNodes(drawer(), (n) => n.type === "Box" && n.props["scroll"] === "y");
      expect(rest).toHaveLength(0);
      expect(body!.props).toMatchObject({ grow: true, minHeight: 0 });
      const labels = (root: VNode) => findNodes(root, (n) => n.type === "Button").map(collectText);
      expect(labels(body!)).toHaveLength(view === "list" ? 5 : 0);
      const row = findNodes(drawer(), (n) => n.type === "Row" && n.props["wrap"] === true)[0]!;
      expect(labels(row)).toEqual(actions[view]);
    } finally { h.dispose(); }
  });
});
