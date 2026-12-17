import { describe, expect, it } from "vitest";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, pickHostRow, type MountedPanel, type VNode } from "./helpers/panel-harness.js";

function mount(name = "host_menu_en", storage: Record<string, unknown> = {}) {
  const sc = loadPanelCheckScenarios()[name]!;
  return mountPanel({ locale: "en", requests: sc.requests!, initialStorage: { ...sc.storage, ...storage } });
}
const rows = (h: MountedPanel) => findNodes(h.render(), (n) => n.type === "ListItem" && /^[●○] /.test(collectText(n)) && !/ago|just now/.test(collectText(n)));
const row = (h: MountedPanel, name: string) => rows(h).find((n) => collectText(n).includes(name))!;
const trigger = (h: MountedPanel) => findNodes(h.render(), (n) => n.type === "Button" && String(n.props["tooltip"]).startsWith("Host · "))[0]!;

describe("host menu", () => {
  it("shows follow, machine name, current host and only confirmed health", async () => {
    const h = mount();
    try {
      h.setup(); await h.flush();
      expect(rows(h).map(collectText)).toEqual([
        "○ Follow active workspace ✓", "● MBP14 This device Current", "● Gcp", "● BuildPC", "● WinNas Offline",
      ]);
      const tone = (name: string) => findNodes(row(h, name), (n) => collectText(n) === "●" && n.type === "Text")[0]!.props["tone"];
      expect([tone("MBP14"), tone("Gcp"), tone("WinNas")]).toEqual(["success", "neutral", "warning"]);
      h.press(trigger(h));
      expect(rows(h)).toHaveLength(0);
    } finally { h.dispose(); }
  });

  it("pins a picked host, pins the current host without reloading, and returns to following", async () => {
    const h = mount("host_menu_en", { "panel.checkSeed": null });
    try {
      h.setup(); await h.flush();
      const before = h.requestsSent.filter((r) => r.method === "v1.snapshot").length;
      pickHostRow(h, "MBP14"); await h.flush();
      expect(h.requestsSent.filter((r) => r.method === "v1.snapshot")).toHaveLength(before);
      h.press(trigger(h));
      expect(row(h, "MBP14").props["current"]).toBe(true);
      expect(row(h, "Follow").props["current"]).toBe(false);
      h.press(trigger(h));
      const lookups = h.requestsSent.filter((r) => r.method === "v1.workspaceHost").length;
      pickHostRow(h, "follow"); await h.flush();
      expect(h.requestsSent.filter((r) => r.method === "v1.workspaceHost")).toHaveLength(lookups + 1);
      pickHostRow(h, "Gcp"); await h.flush();
      expect(String(trigger(h).props["tooltip"])).toBe("Host · Gcp");
    } finally { h.dispose(); }
  });

  it("keeps following until an unsaved draft is discarded", async () => {
    const h = mount("settings_policy_dirty_en");
    try {
      h.setup(); await h.flush();
      pickHostRow(h, "Gcp"); await h.flush();
      expect(String(trigger(h).props["tooltip"])).toContain("Follow active workspace");
      h.press(findNodes(h.render(), (n) => n.type === "Button" && n.props["tone"] === "warning" && n.props["variant"] === "outline")[0]!);
      await h.flush();
      expect(String(trigger(h).props["tooltip"])).toBe("Host · Gcp");
    } finally { h.dispose(); }
  });

  it("explains a failed current host in words and keeps the machine name in the tooltip", async () => {
    const h = mount("host_menu_en", { "panel.checkSeed": null });
    try {
      h.setup(); await h.flush();
      expect(trigger(h).props["tooltip"]).toBe("Host · Local (MBP14) · Follow active workspace");
    } finally { h.dispose(); }
    const sc = loadPanelCheckScenarios()["host_menu_en"]!;
    const failing = mountPanel({ locale: "en", initialStorage: { ...sc.storage, "panel.checkSeed": null }, requests: { ...sc.requests,
      "v1.snapshot": (p: { cachedOnly?: boolean }) => { if (p.cachedOnly) return null; throw new Error("timeout"); },
    } });
    try {
      failing.setup(); await failing.flush();
      failing.press(trigger(failing));
      expect(collectText(row(failing, "Local"))).toContain("Sync failed");
    } finally { failing.dispose(); }
  });

  it("keeps long host lists in a bounded scroll area", async () => {
    const h = mount();
    try {
      h.setup(); await h.flush();
      const area = findNodes(h.render(), (n) => n.type === "Box" && n.props["scroll"] === "y" && collectText(n).startsWith("Host ●"))[0]!;
      expect(area.props["maxHeight"]).toBeLessThanOrEqual(240);
    } finally { h.dispose(); }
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
