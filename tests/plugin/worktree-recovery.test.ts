import { afterEach, expect, it, vi } from "vitest";
import { formatDiagnosticReport } from "../../src/apps/plugin/diagnostics.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/v1-panel-service.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel } from "./helpers/panel-harness.js";

afterEach(() => { vi.useRealTimers(); });

function fixture() {
  const base = loadPanelCheckScenarios()["timeline_worktree"]!.requests!["v1.snapshot"] as V1PanelSnapshot;
  const remote = (root: string, age = 0): V1PanelSnapshot => {
    const at = new Date(Date.now() - age).toISOString();
    return {
      ...base, hostId: "env:Gcp", repoRoot: root, refreshedAt: at, lastSuccessAt: at, timelineSyncedAt: at,
      cliMissing: false, cliUpdateAvailable: false, dataStale: false, hostError: null,
      hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
    };
  };
  return { base, remote };
}

it("switches to an old cache silently, never claims offline, and copies fresh diagnostics on timeout", async () => {
  vi.useFakeTimers();
  const { base, remote } = fixture();
  const path = "/private/repo-A";
  let reads = 0, copied = "";
  const h = mountPanel({ requests: {
    "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "start" }),
    "v1.snapshot": (p: { hostId: string; cachedOnly?: boolean }) => {
      if (p.hostId === "local") return base;
      if (p.cachedOnly) return { ...remote(path, 120000), persistPruned: true };
      if (++reads === 1) throw new Error("request timeout");
      if (reads === 2) return { ...remote(path), dataStale: true, hostError: "relay_disconnected",
        hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: false, stale: true }] };
      return remote(path);
    },
    "diagnostics.list": () => ({ hostId: "env:Gcp", reportText: "=== OwlGate Diagnostics ===\nlatest", entries: [] }),
    "diagnostics.copy": (p: { text: string }) => { copied = p.text; return { ok: true }; },
  } });
  try {
    h.setup(); await h.flush();
    h.emitEvent("v1.workspaceHost.changed", { workspaceId: "a", hostId: "env:Gcp", repoRoot: path, worktreePath: path });
    await h.flush();
    expect(reads).toBe(0);
    const text = () => collectText(h.Panel());
    expect(text()).toContain("同步中");
    expect(text()).not.toMatch(/已离线|重试|数据已过期|超过 1 分钟/);
    expect(findNodes(h.Panel(), n => n.type === "Callout")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(610);
    expect(text()).toContain("同步失败");
    expect(text()).not.toContain("已离线");
    const button = (label: string) => findNodes(h.Panel(), n => n.type === "Button" && collectText(n) === label)[0]!;
    h.press(button("复制诊断日志")); await h.flush();
    expect(copied).toContain("latest");
    expect(copied).toContain("via=workspace");
    expect(copied).toContain("pruned=true");
    expect(copied).toContain("reason=timeout");
    expect(copied).not.toContain(path);
    h.press(button("重试")); await h.flush();
    expect(reads).toBe(2);
    expect(text()).toContain("已离线");
    expect(text()).toContain("relay_disconnected");
    expect(text()).not.toContain("request timeout");
    h.press(button("重试")); await h.flush();
    expect(reads).toBe(3);
    expect(text()).not.toMatch(/同步失败|已离线|重试|同步中/);
  } finally { h.dispose(); }
});

it("coalesces a burst of worktree switches and ignores a late result for the previous checkout", async () => {
  vi.useFakeTimers();
  const { base, remote } = fixture();
  const requests: string[] = [];
  let release!: (snap: V1PanelSnapshot) => void;
  const h = mountPanel({ requests: {
    "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "start" }),
    "v1.snapshot": (p: { hostId: string; cachedOnly?: boolean; repoRoot?: string }) => {
      if (p.hostId === "local") return base;
      if (p.cachedOnly) return remote(p.repoRoot!, 90000);
      requests.push(p.repoRoot!);
      if (requests.length === 1) return new Promise<V1PanelSnapshot>(r => { release = r; });
      return remote(p.repoRoot!);
    },
  } });
  const change = (path: string) => h.emitEvent("v1.workspaceHost.changed", {
    workspaceId: path, hostId: "env:Gcp", repoRoot: path, worktreePath: path,
  });
  try {
    h.setup(); await h.flush();
    change("/A"); await h.flush(); await vi.advanceTimersByTimeAsync(650);
    change("/B"); change("/A"); change("/C"); await h.flush();
    await vi.advanceTimersByTimeAsync(650);
    expect(requests).toEqual(["/A", "/C"]);
    release(remote("/A")); await h.flush();
    expect((h.pluginStore.get("panel.snapshot") as V1PanelSnapshot).repoRoot).toBe("/C");
    expect(collectText(h.Panel())).not.toContain("已离线");
  } finally { h.dispose(); }
});

it("keeps only scoped timings and safe categories in the shared support report", () => {
  const report = formatDiagnosticReport({
    generatedAt: "now", pluginVersion: "4.4.0", platform: "linux", nodeVersion: "24", cliVersion: "4.4.0",
    activeHostId: "env:Mini", retryMs: 1900, entries: [
      { at: "t1", hostId: "env:Gcp", source: "worker", event: "other", level: "info", detail: "spawns=88" },
      { at: "t2", hostId: "env:Mini", source: "worker", event: "remote.exec", level: "info", durationMs: 502,
        detail: "cmd=status forward transport=forward queueMs=16 spawns=0 /home/private/project token=abc C:\\Users\\secret terminal body" },
      { at: "t3", hostId: "env:Mini", source: "worker", event: "remote.transport", level: "warn", detail: "fallback=scope code=404" },
    ],
  });
  expect(report).toContain("retryMs=1900");
  expect(report).toContain("medianMs=502");
  expect(report).toContain("queueMs=16");
  expect(report).toContain("fallback=scope");
  expect(report).not.toMatch(/Gcp|88|private|token=|abc|secret|terminal body/);
});

it("coalesces change notifications, ignores other hosts and catches up when visible again", async () => {
  vi.useFakeTimers();
  const { remote } = fixture();
  const visible = { value: true };
  let reads = 0;
  const h = mountPanel({
    initialStorage: { activeHost: "env:Gcp", followWorkspace: false },
    requests: { "v1.snapshot": (p: { cachedOnly?: boolean }) => {
      if (p.cachedOnly) return null;
      reads++;
      return remote("/app");
    } },
  });
  const subscriptions: Array<{ dispose(): void }> = [];
  try {
    h.setup({ visible, subscriptions }); await h.flush(); h.Panel();
    const change = () => h.emitEvent("v1.status.changed", { hostId: "env:Gcp" });
    expect(reads).toBe(1);
    h.emitEvent("v1.status.changed", { hostId: "env:Mini" });
    await vi.advanceTimersByTimeAsync(1100);
    expect(reads).toBe(1);
    change(); change(); change();
    await vi.advanceTimersByTimeAsync(180);
    expect(reads).toBe(2);
    visible.value = false; h.Panel(); change();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reads).toBe(2);
    visible.value = true; h.Panel();
    await vi.advanceTimersByTimeAsync(110);
    expect(reads).toBe(3);
    change();
    subscriptions.forEach(s => s.dispose());
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reads).toBe(3);
  } finally { h.dispose(); }
});

it("renders the requested timeline before discovery without persisting a partial response", async () => {
  const { remote } = fixture();
  const root = "/private/checkout";
  const snap = remote(root);
  const display = { ...snap, pipelines: [{ ...snap.pipelines[0]!, worktreePath: root, branch: "fast-preview" }] };
  const live = Promise.withResolvers<V1PanelSnapshot>();
  let id: number | undefined;
  const h = mountPanel({
    initialStorage: { activeHost: "env:Gcp", followWorkspace: true },
    requests: {
      "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "one", repoRoot: root, worktreePath: root }),
      "v1.snapshot": (p: { cachedOnly?: boolean; previewId?: number }) => {
        if (p.cachedOnly) return null;
        id = p.previewId;
        return live.promise;
      },
    },
  });
  try {
    h.setup(); await h.flush();
    expect(id).toBeDefined();
    h.emitEvent("v1.snapshot.preview", { id: id! - 1, preview: display });
    expect(collectText(h.Panel())).not.toContain("fast-preview");
    h.emitEvent("v1.snapshot.preview", { id, preview: { ...display, hostId: "env:Mini" } });
    expect(collectText(h.Panel())).not.toContain("fast-preview");
    h.emitEvent("v1.snapshot.preview", { id, preview: { ...display, policyPlaceholder: true, dataStale: true } });
    expect(collectText(h.Panel())).toContain("fast-preview");
    expect(h.pluginStore.get("panel.snapshot") ?? null).toBeNull();
    live.resolve(snap); await h.flush();
    expect(collectText(h.Panel())).not.toContain("fast-preview");
    expect((h.pluginStore.get("panel.snapshot") as V1PanelSnapshot).repoRoot).toBe(root);
  } finally { h.dispose(); }
});
