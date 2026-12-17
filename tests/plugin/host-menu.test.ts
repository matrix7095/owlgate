import { describe, expect, it } from "vitest";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, pickHostRow, type MountedPanel, type VNode } from "./helpers/panel-harness.js";

function mount(name = "host_menu_en", storage: Record<string, unknown> = {}) {
  const sc = loadPanelCheckScenarios()[name]!;
  return mountPanel({ locale: "en", requests: sc.requests!, initialStorage: { ...sc.storage, ...storage } });
}
const rows = (h: MountedPanel) => findNodes(h.render(), (n) => n.type === "ListItem" && /^[●○] /.test(collectText(n)) && !/ago|just now/.test(collectText(n)));
const row = (h: MountedPanel, name: string) => rows(h).find((n) => collectText(n).includes(name))!;
const trigger = (h: MountedPanel) => findNodes(h.render(), (n) => n.type === "Button" && String(n.props["tooltip"]).startsWith("Host · "))[0]!;
const has = (root: VNode, type: string) => findNodes(root, (n) => n.type === type).length > 0;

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
  it("never shrinks and keeps its actions outside the scroll area", async () => {
    const h = mount("review_drawer_en");
    try {
      h.setup(); await h.flush();
      const drawer = () => findNodes(h.render(), (n) => n.type === "Box" && n.props["border"] === true && collectText(n).startsWith("Review diagnostics"))[0]!;
      const check = (label: RegExp) => {
        expect(drawer().props["shrink"]).toBe(false);
        const scroll = findNodes(drawer(), (n) => n.type === "Box" && n.props["scroll"] === "y")[0]!;
        expect(has(drawer(), "Button")).toBe(true);
        expect(findNodes(scroll, (n) => n.type === "Button" && label.test(collectText(n)))).toHaveLength(0);
        return findNodes(drawer(), (n) => n.type === "Button" && label.test(collectText(n)))[0]!;
      };
      check(/^Copy machine summary$/);
      h.press(check(/^Browse rounds/));
      check(/^Back$/);
    } finally { h.dispose(); }
  });
});
