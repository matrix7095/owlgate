import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { discoverOrcaCliHostsAsync, parseOrcaHostListJson } from "../../src/apps/plugin/orca-env/hosts.js";
import type { CliHostsRes } from "../../src/apps/plugin/orca-env/types.js";
import { pruneSnapshotForPersistence } from "../../src/apps/plugin/snapshot-persist.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/v1-panel-service.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
import { collectText, findNodes, hostOptions, loadPanelCheckScenarios, mountPanel } from "./helpers/panel-harness.js";

const scenarios = loadPanelCheckScenarios();
const snapshot = (key: string) => scenarios[key]!.requests!["v1.snapshot"] as V1PanelSnapshot;

describe("Orca CLI host discovery", () => {
  it("keeps the local host usable, exposes only the reason, and drops it on recovery", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-discovery-"));
    try {
      let result: CliHostsRes = await discoverOrcaCliHostsAsync(join(dir, "missing-orca"), { force: true });
      expect(result).toEqual({ hosts: [], error: "orca_cli_missing" });
      const handlers = new Map<string, (req: unknown) => unknown>();
      createPluginWorker({ v1DbPath: join(dir, "db.sqlite"), discoverHosts: async () => result })({
        log: () => {}, hooks: { on: () => {} }, host: { call: async () => null },
        storage: { get: async () => null, set: async () => {} },
        panels: { handle: (name, fn) => { handlers.set(name, fn as (req: unknown) => unknown); }, post: () => {} },
      });
      const read = (opts: object) => handlers.get("v1.snapshot")!({ hostId: "local", ...opts }) as Promise<V1PanelSnapshot>;
      const failed = await read({ force: true });
      expect(failed.hostDiscoveryIssue).toBe("orca_cli_missing");
      expect(failed.hosts.map((h) => h.hostId)).toEqual(["local"]);
      expect(failed.hostError).toBeFalsy();
      expect(pruneSnapshotForPersistence(failed)).not.toHaveProperty("hostDiscoveryIssue");
      expect((await read({ cachedOnly: true })).hostDiscoveryIssue).toBe("orca_cli_missing");
      expect((await read({ maxAgeMs: 45_000 })).hostDiscoveryIssue).toBe("orca_cli_missing");
      const report = await handlers.get("diagnostics.list")!({ hostId: "local" }) as { reportText: string };
      expect(report.reportText).toContain("hosts.discover orca_cli_missing");
      expect(report.reportText).not.toContain(dir);
      result = { hosts: [{ hostId: "env:Build", label: "Build", kind: "environment", envName: "Build" }] };
      const recovered = await read({ force: true });
      expect(recovered.hosts.map((h) => h.hostId)).toEqual(["local", "env:Build"]);
      expect(recovered).not.toHaveProperty("hostDiscoveryIssue");
      expect(await read({ cachedOnly: true })).not.toHaveProperty("hostDiscoveryIssue");
      expect(await read({ maxAgeMs: 45_000 })).not.toHaveProperty("hostDiscoveryIssue");
    } finally {
      await deactivate();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not treat an invalid response as a healthy host list", () => {
    for (const output of ['{"ok":false,"result":{"hosts":[]}}', '{"result":{}}']) {
      expect(() => parseOrcaHostListJson(output)).toThrow("Invalid Orca host list");
    }
    expect(parseOrcaHostListJson('{"result":{"hosts":[{"kind":"local"}]}}')).toHaveLength(1);
  });

  it.each([
    ["zh-CN", "timeline", "通用 → Orca CLI", "重试"],
    ["en", "settings", "General → Orca CLI", "Retry"],
  ])("shows setup on %s and refreshes the selector on retry", async (locale, tab, path, retry) => {
    const key = locale === "en" ? "orca_cli_missing_en" : "orca_cli_missing";
    const scenario = scenarios[key]!;
    let ready = false;
    const h = mountPanel({
      locale, initialStorage: { ...scenario.storage, panelTab: tab, settingsTab: "system" },
      requests: { ...scenario.requests, "v1.snapshot": (req: { force?: boolean }) => {
        if (req.force) ready = true;
        return snapshot(ready ? "timeline_worktree" : key);
      } },
    });
    try {
      h.setup();
      await h.flush();
      const tree = h.render();
      expect(collectText(tree)).toContain(path);
      expect(collectText(tree)).toContain(locale === "en" ? "Register" : "「注册」");
      expect(hostOptions(tree).some((o) => o.label.includes("Gcp"))).toBe(false);
      h.press(findNodes(tree, (n) => n.type === "Button" && collectText(n).includes(retry))[0]!);
      await h.flush();
      expect(ready).toBe(true);
      expect(collectText(h.render())).not.toContain(path);
      expect(hostOptions(h.render()).some((o) => o.label.includes("Gcp"))).toBe(true);
    } finally { h.dispose(); }
  });

  it("avoids install prompts on healthy local-only setups or other failures and keeps OwlGate install priority", async () => {
    const local = { ...snapshot("timeline_worktree"), hosts: snapshot("orca_cli_missing").hosts };
    for (const [snap, expected] of [
      [local, ""],
      [{ ...local, hostDiscoveryIssue: "host_list_failed" }, "无法读取远程主机列表"],
      [{ ...snapshot("cli_missing"), hostDiscoveryIssue: "orca_cli_missing" }, "尚未安装 owlgate CLI"],
    ] as const) {
      const base = scenarios[snap.cliMissing ? "cli_missing" : "timeline_worktree"]!;
      const h = mountPanel({ locale: "zh-CN", initialStorage: { ...base.storage }, requests: { ...base.requests, "v1.snapshot": snap } });
      try {
        h.setup();
        await h.flush();
        const text = collectText(h.render());
        if (expected) expect(text).toContain(expected);
        else expect(text).not.toContain("无法读取远程主机列表");
        expect(text).not.toContain("通用 → Orca CLI");
      } finally { h.dispose(); }
    }
  });
});
