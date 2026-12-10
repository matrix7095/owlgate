import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("Orca plugin manifest v2 validation (v1)", () => {
  it("declares manifestVersion 2, non-reserved id, trusted-worker, 3-tab panel, agent.tool.before hook, and v1 capabilities", () => {
    const manifest = JSON.parse(
      readFileSync(join(process.cwd(), "orca-plugin.json"), "utf8"),
    ) as {
      manifestVersion: number;
      id: string;
      publisher?: string;
      name?: string;
      pluginApi: number;
      execution: string;
      main: string;
      engines: { orca: string };
      capabilities: Array<{ kind: string }>;
      contributes: {
        panels: Array<{ id: string; title?: string; ui: string }>;
        hooks: Array<{ event: string; onError: string }>;
        events: Array<{ on: string }>;
        commands: Array<{ id: string; action?: string }>;
        keybindings: Array<{ command: string; key: string }>;
        statusBarItems: Array<{ id: string; command?: string }>;
      };
    };

    expect(manifest.manifestVersion).toBe(2);
    expect(manifest.id).toBe("owlgate");
    expect(manifest.name).toBe("OwlGate");
    expect(manifest.id.toLowerCase().startsWith("orca-")).toBe(false);
    expect(manifest.publisher).toBeUndefined();
    expect(manifest.contributes.panels[0]?.id).toBe("owlgate");
    expect(manifest.contributes.panels[0]?.title).toBe("OwlGate");
    expect(manifest.pluginApi).toBe(1);
    expect(manifest.execution).toBe("trusted-worker");
    expect(manifest.main).toBe("bin/owlgate-worker.bundle.mjs");
    expect(manifest.engines.orca).toBe(">=1.4.292");
    expect(manifest.contributes.hooks).toContainEqual({
      event: "agent.tool.before",
      onError: "pass",
    });
    expect(manifest.contributes.events).toEqual([
      { on: "agent.status.changed" },
      { on: "workspace.changed" },
      { on: "workspace.created" },
      { on: "workspace.removed" },
    ]);
    expect(manifest.contributes.statusBarItems).toEqual([
      expect.objectContaining({ id: "owlgate", command: "owlgate.toggle" }),
    ]);
    expect(manifest.contributes.commands).toEqual([
      expect.objectContaining({ id: "owlgate.toggle", action: "sidebar.right.toggle" }),
    ]);
    expect(manifest.contributes.keybindings).toEqual([
      { command: "owlgate.toggle", key: "Mod+Alt+G" },
    ]);
    expect(manifest.capabilities.map((c) => c.kind)).toEqual([
      "workspace:read",
      "workspace:write",
      "agent:read",
      "agent:launch",
      "terminal:send",
      "terminal:read",
      "history:read",
      "storage:own",
      "notifications:show",
    ]);
  });
});
