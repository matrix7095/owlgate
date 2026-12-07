import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("Orca plugin manifest v2 validation (4.6)", () => {
  it("declares manifestVersion 2, non-reserved id/publisher, trusted-worker, .owlgate customEditor, and exact capabilities", () => {
    const manifest = JSON.parse(
      readFileSync(join(process.cwd(), "orca-plugin.json"), "utf8"),
    ) as {
      manifestVersion: number;
      id: string;
      publisher?: string;
      name?: string;
      pluginApi: number;
      execution: string;
      engines: { orca: string };
      capabilities: Array<{ kind: string }>;
      contributes: {
        panels: Array<{ id: string; title?: string; ui: string }>;
        hooks: Array<{ event: string; onError: string }>;
        customEditors: Array<{ id: string; title?: string; extensions: string[]; frame: string }>;
        commands: Array<{ id: string; action?: string }>;
        keybindings: Array<{ command: string; key: string }>;
        statusBarItems: Array<{ id: string; command?: string }>;
        settings: Array<{ key: string; type: string; default: unknown }>;
      };
    };

    expect(manifest.manifestVersion).toBe(2);
    // Orca reserves ids starting with "orca-" for its official catalog.
    expect(manifest.id).toBe("owlgate");
    expect(manifest.name).toBe("OwlGate");
    expect(manifest.id.toLowerCase().startsWith("orca-")).toBe(false);
    // Deprecated: Orca names the publisher after the repository owner.
    expect(manifest.publisher).toBeUndefined();
    expect(manifest.contributes.panels[0]?.id).toBe("owlgate");
    expect(manifest.contributes.panels[0]?.title).toBe("OwlGate");
    expect(manifest.contributes.customEditors[0]?.id).toBe("owlgate-verdict");
    expect(manifest.contributes.customEditors[0]?.title).toBe("OwlGate Verdict");
    expect(manifest.pluginApi).toBe(1);
    expect(manifest.execution).toBe("trusted-worker");
    expect(manifest.engines.orca).toBe(">=1.4.290");
    expect(manifest.contributes.hooks).toContainEqual({
      event: "agent.tool.before",
      onError: "pass",
    });
    expect(manifest.contributes.customEditors[0]?.extensions).toEqual([".owlgate"]);
    expect(manifest.contributes.customEditors[0]?.frame).toBe("isolated");
    // The worker updates the status bar item by this id; the item and the shortcut both run the toggle command.
    expect(manifest.contributes.statusBarItems).toEqual([expect.objectContaining({ id: "owlgate", command: "owlgate.toggle" })]);
    expect(manifest.contributes.commands).toEqual([expect.objectContaining({ id: "owlgate.toggle", action: "sidebar.right.toggle" })]);
    expect(manifest.contributes.keybindings).toEqual([{ command: "owlgate.toggle", key: "Mod+Alt+G" }]);
    expect(manifest.contributes.settings).toEqual([expect.objectContaining({ key: "notifyNeedsYou", type: "boolean", default: true })]);
    expect(manifest.capabilities.map((c) => c.kind)).toEqual([
      "workspace:read",
      "workspace:write",
      "terminal:send",
      "terminal:read",
      "agent:read",
      "agent:launch",
      "history:read",
      "storage:own",
      "settings:own",
      "notifications:show",
    ]);
  });
});
