import { describe, expect, it } from "vitest";
import { m } from "../../src/apps/plugin/i18n/index.js";
import type { PolicySummaryView } from "../../src/apps/plugin/views/policy.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { assertDesignSystemInvariants } from "./helpers/orca-layout-validator.js";
import { collectText, findNodes, flushMicrotasks as flush, mountPanel as mountSharedPanel, type VNode } from "./helpers/panel-harness.js";

const BASE_POLICY: PolicySummaryView = {
  source: "global",
  path: "/home/dev/.config/owlgate/policy.yaml",
  layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null },
  hashes: { global: "g-1", repo: null },
  crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
  oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "high" }],
  reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
  rules: [{ index: 0, when: "default", then: "review", title: "其余代码改动（兜底）", actionLabel: "标准审查", actionTone: "success" }],
};

function makeSnap(overrides: Partial<V1PanelSnapshot> = {}): V1PanelSnapshot {
  return {
    hostId: "local",
    hosts: [
      { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false, platform: "linux" },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false, platform: "linux" },
    ],
    repos: [{ path: "/repo", name: "owlgate", hasOverride: false }],
    repoRoot: "/repo",
    pluginVersion: "4.7.0",
    cliVersion: "4.7.0",
    cliMissing: false,
    cliUpdateAvailable: false,
    cliAutoUpdate: { enabled: true, status: "idle" },
    localCliPath: "/home/dev/.local/bin/owlgate",
    presence: "online",
    paused: false,
    pipelines: [],
    policy: BASE_POLICY,
    globalPolicy: BASE_POLICY,
    lastSuccessAt: "2026-12-15T19:00:00.000Z",
    refreshedAt: "2026-12-15T19:00:00.000Z",
    ...overrides,
  };
}

function mountSystemTab(
  snap: V1PanelSnapshot,
  opts: {
    readonly locale?: "zh-CN" | "en";
    readonly requests?: Record<string, (payload?: unknown) => unknown>;
  } = {},
) {
  const locale = opts.locale ?? "zh-CN";
  const h = mountSharedPanel({
    locale,
    initialStorage: {
      activeHost: snap.hostId,
      panelTab: "settings",
      settingsTab: "system",
      followWorkspace: false,
      "panel.locale": locale,
    },
    requests: {
      "v1.workspaceHost": () => ({ hostId: snap.hostId, workspaceId: "ws-1", repoRoot: snap.repoRoot, worktreePath: snap.repoRoot }),
      "v1.snapshot": () => snap,
      "v1.models.list": () => ({ ok: true, hostId: snap.hostId, models: [], warnings: [] }),
      "v1.guidance.status": () => ({ ok: true, hostId: snap.hostId, status: { enabled: true, agents: [] } }),
      "diagnostics.list": () => ({ entries: [], reportText: "" }),
      ...(opts.requests ?? {}),
    },
  });
  return h;
}

function findCollapsible(tree: unknown, title: string): VNode {
  const col = findNodes(tree, (n) => n.type === "Collapsible" && n.props["title"] === title)[0];
  if (!col) throw new Error(`Expected Collapsible with title "${title}"`);
  return col;
}

describe("Settings Host & System compact Version Collapsible", () => {
  it("renders Version as a collapsed Collapsible when healthy and moves localCliPath into Environment", async () => {
    const copied: string[] = [];
    const snap = makeSnap();
    const h = mountSystemTab(snap, {
      requests: {
        "diagnostics.copy": (p) => { copied.push(String((p as { text?: string })?.text ?? "")); return { ok: true }; },
      },
    });
    try {
      h.setup();
      await flush();
      const tree = h.render("version:healthy");
      assertDesignSystemInvariants(tree, "version:healthy", { locale: "zh-CN" });

      const verCol = findCollapsible(tree, "版本");
      expect(verCol.props["defaultOpen"]).toBe(false);
      expect(verCol.props["description"]).toBe("插件 v4.7.0 · CLI v4.7.0 · 最新");
      const verText = collectText(verCol);
      expect(verText).not.toContain("~/.local/bin/owlgate");
      expect(verText).not.toContain(m.system_cli_auto_update_hint({}, { locale: "zh-CN" }));

      const envCol = findCollapsible(tree, "环境详情");
      expect(collectText(envCol)).toContain("CLI 路径");
      expect(collectText(envCol)).toContain("~/.local/bin/owlgate");
      const copyCliPathBtn = findNodes(envCol, (n) => n.type === "IconButton" && n.props["label"] === "复制 CLI 路径")[0]!;
      h.press(copyCliPathBtn);
      await flush();
      expect(copied).toEqual(["/home/dev/.local/bin/owlgate"]);
    } finally {
      h.dispose();
    }
  });

  it("shows neutral 更新中 badge, spinner, and hides manual command + duplicate upgrade button while auto-updating", async () => {
    const snap = makeSnap({
      hostId: "env:Gcp",
      localCliPath: null,
      cliVersion: "4.5.3",
      cliUpdateAvailable: true,
      cliAutoUpdate: { enabled: true, status: "syncing" },
    });
    const h = mountSystemTab(snap);
    try {
      h.setup();
      await flush();
      const tree = h.render("version:syncing");
      assertDesignSystemInvariants(tree, "version:syncing", { locale: "zh-CN" });

      const verCol = findCollapsible(tree, "版本");
      expect(verCol.props["defaultOpen"]).toBe(false);
      expect(verCol.props["description"]).toBe("插件 v4.7.0 · CLI v4.5.3 → v4.7.0 · 更新中");

      const verText = collectText(verCol);
      expect(verText).toContain("正在自动更新 CLI…");
      expect(verText).not.toContain("版本过旧");
      expect(verText).not.toContain("npm install -g");
      expect(findNodes(verCol, (n) => n.type === "Spinner")).toHaveLength(1);
      expect(findNodes(verCol, (n) => n.type === "Button" && (collectText(n).includes("升级至") || collectText(n).includes("升级中")))).toHaveLength(0);
      expect(findNodes(verCol, (n) => n.type === "Button" && collectText(n) === "检查更新")).toHaveLength(1);
    } finally {
      h.dispose();
    }
  });

  it("hides manual upgrade command while auto-update is deferred_busy", async () => {
    const snap = makeSnap({
      cliVersion: "4.5.3",
      cliUpdateAvailable: true,
      cliAutoUpdate: { enabled: true, status: "deferred_busy" },
    });
    const h = mountSystemTab(snap);
    try {
      h.setup();
      await flush();
      const tree = h.render("version:deferred");
      const verCol = findCollapsible(tree, "版本");
      expect(verCol.props["defaultOpen"]).toBe(false);
      const verText = collectText(verCol);
      expect(verText).toContain(m.system_cli_auto_update_deferred({}, { locale: "zh-CN" }));
      expect(verText).not.toContain("npm install -g");
    } finally {
      h.dispose();
    }
  });

  it("auto-opens Version only when manual intervention is required (cliMissing, tripped, skipped_unmanaged, approvalCommand)", async () => {
    const cases: readonly { readonly name: string; readonly snap: V1PanelSnapshot; readonly expectText: string }[] = [
      {
        name: "cliMissing",
        snap: makeSnap({ cliVersion: null, cliMissing: true, cliUpdateAvailable: false }),
        expectText: "安装 CLI",
      },
      {
        name: "tripped",
        snap: makeSnap({
          cliVersion: "4.5.3",
          cliUpdateAvailable: true,
          cliAutoUpdate: { enabled: true, status: "tripped", detail: "EACCES" },
        }),
        expectText: "npm install -g owlgate@4.7.0",
      },
      {
        name: "skipped_unmanaged",
        snap: makeSnap({
          cliVersion: "4.5.3",
          cliUpdateAvailable: true,
          cliAutoUpdate: { enabled: true, status: "skipped_unmanaged" },
        }),
        expectText: "npm install -g owlgate@4.7.0",
      },
      {
        name: "approvalCommand",
        snap: makeSnap({
          pluginUpdate: {
            latestVersion: "4.8.0",
            updateAvailable: true,
            command: "orca plugin update owlgate",
            approvalCommand: "orca plugin approve owlgate",
          },
        }),
        expectText: "orca plugin approve owlgate",
      },
    ];

    for (const c of cases) {
      const h = mountSystemTab(c.snap);
      try {
        h.setup();
        await flush();
        const tree = h.render(`version:attn:${c.name}`);
        assertDesignSystemInvariants(tree, `version:attn:${c.name}`, { locale: "zh-CN" });
        const verCol = findCollapsible(tree, "版本");
        expect(verCol.props["defaultOpen"], c.name).toBe(true);
        expect(collectText(verCol), c.name).toContain(c.expectText);
      } finally {
        h.dispose();
      }
    }
  });

  it("keeps the Upgrade button visible as disabled 升级中… after a manual Upgrade click (no feedback gap)", async () => {
    const installResolvers: Array<(v: unknown) => void> = [];
    const snap = makeSnap({
      cliVersion: "4.5.3",
      cliUpdateAvailable: true,
      cliAutoUpdate: { enabled: false, status: "idle" },
    });
    const h = mountSystemTab(snap, {
      requests: {
        "v1.installCli": () => new Promise((r) => { installResolvers.push(r); }),
      },
    });
    try {
      h.setup();
      await flush();
      const beforeTree = h.render("version:manual:before");
      const beforeCol = findCollapsible(beforeTree, "版本");
      expect(beforeCol.props["defaultOpen"]).toBe(false);
      expect(collectText(beforeCol)).toContain("npm install -g owlgate@4.7.0");
      const upgradeBtn = findNodes(beforeCol, (n) => n.type === "Button" && collectText(n) === "升级至 v4.7.0")[0]!;

      h.press(upgradeBtn);
      await flush();

      const pendingTree = h.render("version:manual:pending");
      assertDesignSystemInvariants(pendingTree, "version:manual:pending", { locale: "zh-CN" });
      const pendingCol = findCollapsible(pendingTree, "版本");
      expect(pendingCol.props["description"]).toBe("插件 v4.7.0 · CLI v4.5.3 → v4.7.0 · 更新中");
      expect(collectText(pendingCol)).not.toContain("npm install -g");
      const upgradingBtn = findNodes(pendingCol, (n) => n.type === "Button" && collectText(n) === "升级中…")[0];
      expect(upgradingBtn).toBeDefined();
      expect(upgradingBtn!.props["disabled"]).toBe(true);

      installResolvers[0]?.({ ok: true, message: "upgraded", snapshot: makeSnap() });
      await flush();
    } finally {
      h.dispose();
    }
  });

  it("toggles inline auto-update info tip, updates cliAutoUpdate switch, and passes English R-22 purity", async () => {
    const toggleCalls: unknown[] = [];
    const snap = makeSnap();
    const hZh = mountSystemTab(snap, {
      locale: "zh-CN",
      requests: {
        "v1.cliAutoUpdate.set": (payload) => {
          toggleCalls.push(payload);
          return { ok: true, message: "已关闭自动更新 CLI", snapshot: makeSnap({ cliAutoUpdate: { enabled: false, status: "idle" } }) };
        },
      },
    });
    try {
      hZh.setup();
      await flush();
      let tree = hZh.render("version:tip:closed");
      let verCol = findCollapsible(tree, "版本");
      const hintZh = m.system_cli_auto_update_hint({}, { locale: "zh-CN" });
      expect(collectText(verCol)).not.toContain(hintZh);

      const infoBtn = findNodes(verCol, (n) => n.type === "IconButton" && n.props["label"] === "自动更新 CLI 说明")[0]!;
      expect(infoBtn.props["tooltip"]).toBe(hintZh);
      hZh.press(infoBtn);
      tree = hZh.render("version:tip:open");
      verCol = findCollapsible(tree, "版本");
      expect(collectText(verCol)).toContain(hintZh);

      const sw = findNodes(verCol, (n) => n.type === "Switch")[0]!;
      expect(sw.props["checked"]).toBe(true);
      hZh.change(sw, false);
      await flush();
      expect(toggleCalls).toEqual([{ hostId: "local", repoRoot: "/repo", enabled: false, locale: "zh-CN" }]);
    } finally {
      hZh.dispose();
    }

    const hEn = mountSystemTab(
      makeSnap({ cliVersion: "4.5.3", cliUpdateAvailable: true, cliAutoUpdate: { enabled: true, status: "syncing" } }),
      { locale: "en" },
    );
    try {
      hEn.setup();
      await flush();
      const treeEn = hEn.render("version:en:syncing");
      assertDesignSystemInvariants(treeEn, "version:en:syncing", { locale: "en" });
      const verColEn = findCollapsible(treeEn, "Version");
      expect(verColEn.props["description"]).toBe("Plugin v4.7.0 · CLI v4.5.3 → v4.7.0 · Updating");
      const envColEn = findCollapsible(treeEn, "Environment");
      expect(collectText(envColEn)).toContain("CLI path");
    } finally {
      hEn.dispose();
    }
  });
});
