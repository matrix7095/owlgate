import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaWorkerApi } from "orca/worker";
import { describe, expect, it, vi } from "vitest";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { promotePolicyKeys, unsetPolicyKeys } from "../../src/adapters/fs/policy-writer.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { handleV1Report, handleV1Status } from "../../src/apps/cli/commands/status-report-cmd.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { resolveEffectivePrimaryRoot, readRegisteredLinkedWorktreePaths, runGit } from "../../src/adapters/git/index.js";
import { buildProjectQualityReportViews } from "../../src/usecases/status/project-reports.js";
import { canonicalProjectPathKey } from "../../src/adapters/fs/project-path.js";
import { buildPairedEnvCommand } from "../../src/apps/plugin/hosts/scripts/index.js";
import { extractMarkedCliJson } from "../../src/apps/plugin/hosts/frames.js";
import { formatModelCatalogWarning } from "../../src/apps/plugin/hosts/models.js";
import { jumpPairedEnvViaCli } from "../../src/apps/plugin/hosts/jump.js";
import { describeCase } from "../../src/apps/plugin/hosts/local/cases.js";
import { listSessions } from "../../src/apps/plugin/hosts/local/sessions.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import { formatPolicyRule } from "../../src/apps/plugin/policy-format.js";
import { m } from "../../src/apps/plugin/i18n/index.js";
import { buildPairedEnvSnapshot } from "../helpers/paired-host.js";
import { buildV1PanelSnapshot, jumpToV1Session } from "../helpers/local-host.js";
import { buildWorktreePipelines } from "../helpers/pipelines.js";
import { type PipelineGroupState, type PipelineStepView, type StepVerdict, type WorktreePipelineView } from "../../src/kernel/pipeline/types.js";
import { type PolicySummaryView } from "../../src/apps/plugin/views/policy.js";
import { type V1ActionResult, type V1JumpResult } from "../../src/apps/plugin/views/replies.js";
import { type V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { normalizeWorktreePath } from "../../src/apps/plugin/worktree-path.js";
import { createPluginWorker } from "../../src/apps/plugin/worker.js";
import { extractOracleSummary, extractReviewerSummary } from "../../src/kernel/case-summary.js";
import { buildPanel, flushMicrotasks } from "./helpers/panel-harness.js";

function rowsToPipelines(
  reviewers: ReadonlyArray<Record<string, unknown>>,
  oracles: ReadonlyArray<Record<string, unknown>> = [],
): readonly WorktreePipelineView[] {
  const statusToVerdict = (s: string, kind: string): StepVerdict => {
    const low = s.toLowerCase();
    if (low === "running") return "running";
    if (low === "pass") return "pass";
    if (low === "block") return "block";
    if (low === "approve") return "approve";
    if (low === "revise") return "revise";
    if (low === "decided") return kind === "arbitrate" ? "ruled" : "decided";
    if (low === "skipped") return "skipped";
    if (low === "human") return "human";
    if (low === "tampered") return "tampered";
    return "error";
  };
  const byWt = new Map<string, { worktreePath: string; repo: string; branch: string | null; updatedAt: string; steps: PipelineStepView[]; open: number }>();
  const ensure = (wt: string, repo: string, branch: string | null, upd: string) => {
    const norm = normalizeWorktreePath(wt);
    if (!norm) return null;
    let b = byWt.get(norm);
    if (!b) { b = { worktreePath: wt, repo, branch, updatedAt: upd, steps: [], open: 0 }; byWt.set(norm, b); }
    else { if (upd > b.updatedAt) { b.updatedAt = upd; if (branch) b.branch = branch; } if (!b.branch && branch) b.branch = branch; }
    return b;
  };
  const latestBr = new Map<string, { branch: string; upd: string }>();
  for (const r of reviewers) {
    const norm = normalizeWorktreePath(String(r["worktreePath"] ?? ""));
    const br = String(r["branch"] ?? "");
    const upd = String(r["updatedAt"] ?? "");
    if (!norm || !br || br === "(detached)") continue;
    const cur = latestBr.get(norm);
    if (!cur || upd > cur.upd) latestBr.set(norm, { branch: br, upd });
  }
  for (const r of reviewers) {
    const wt = String(r["worktreePath"] ?? "");
    const norm = normalizeWorktreePath(wt);
    const br = String(r["branch"] ?? "");
    const active = latestBr.get(norm)?.branch;
    if (active && br && br !== "(detached)" && br !== active) continue;
    const b = ensure(wt, String(r["repo"] ?? ""), br && br !== "(detached)" ? br : null, String(r["updatedAt"] ?? ""));
    if (!b) continue;
    const round = Math.max(1, Number(r["round"] ?? 1));
    const running = Boolean(r["running"]);
    const verdict = running ? "running" : statusToVerdict(String(r["status"] ?? ""), "review");
    const ml = String(r["modelLabel"] ?? "");
    const slash = ml.indexOf("/");
    b.steps.push({
      key: `${String(r["caseId"])}#${round}`, caseId: String(r["caseId"]), role: "reviewer", kind: "review", label: `审查 R${round}`, round,
      agent: (r["agent"] as string | null) ?? (slash > 0 ? ml.slice(0, slash) : null),
      model: slash > 0 ? ml.slice(slash + 1) : (ml && ml !== "—" ? ml : null), effort: null, family: null,
      startedAt: String(r["startedAt"] ?? ""), endedAt: running ? null : String(r["endedAt"] ?? r["updatedAt"] ?? ""),
      durationMs: typeof r["durationMs"] === "number" ? r["durationMs"] : null,
      tokens: typeof r["totalTokens"] === "number" ? r["totalTokens"] : null,
      verdict, conclusion: String(r["status"] ?? "").toUpperCase(),
      summary: (r["summary"] as string | null) ?? (r["reason"] as string | null) ?? null,
      trigger: { kind: "manual", ruleIndex: null, reason: String(r["reason"] ?? ""), headSha: (r["lastReviewedSha"] as string | null) ?? null },
      raised: [], resolved: [], sessionId: (r["sessionId"] as string | null) ?? null, terminalHandle: (r["terminalHandle"] as string | null) ?? null, sessionAlive: running,
    });
    if (verdict === "block" && typeof r["openFindings"] === "number") b.open += r["openFindings"];
  }
  for (const o of oracles) {
    const b = ensure(String(o["worktreePath"] ?? ""), String(o["repo"] ?? ""), null, String(o["updatedAt"] ?? ""));
    if (!b) continue;
    const kind = (o["kind"] as "plan" | "decide" | "arbitrate") ?? "plan";
    const round = Math.max(1, Number(o["round"] ?? 1));
    const running = Boolean(o["running"]);
    const verdict = running ? "running" : statusToVerdict(String(o["status"] ?? ""), kind);
    const ml = String(o["modelLabel"] ?? "");
    const slash = ml.indexOf("/");
    const conc = String(o["conclusion"] ?? "");
    const optM = /^DECIDE\s+(.+)$/i.exec(conc.trim());
    b.steps.push({
      key: `${String(o["caseId"])}#${round}`, caseId: String(o["caseId"]), role: "oracle", kind,
      label: kind === "plan" ? "方案" : kind === "decide" ? "决策" : "仲裁", round,
      agent: (o["agent"] as string | null) ?? (slash > 0 ? ml.slice(0, slash) : null),
      model: slash > 0 ? ml.slice(slash + 1) : (ml && ml !== "—" ? ml : null), effort: null, family: null,
      startedAt: String(o["startedAt"] ?? ""), endedAt: running ? null : String(o["endedAt"] ?? o["updatedAt"] ?? ""),
      durationMs: typeof o["durationMs"] === "number" ? o["durationMs"] : null,
      tokens: typeof o["totalTokens"] === "number" ? o["totalTokens"] : null,
      verdict, conclusion: optM ? optM[1]!.trim() : conc,
      summary: (o["summary"] as string | null) ?? (o["title"] as string | null) ?? null,
      trigger: { kind: "manual", ruleIndex: null, reason: String(o["title"] ?? ""), headSha: null },
      raised: [], resolved: [], sessionId: (o["sessionId"] as string | null) ?? null, terminalHandle: (o["terminalHandle"] as string | null) ?? null, sessionAlive: running,
    });
  }
  return Array.from(byWt.values()).map((b) => {
    b.steps.sort(
      (a, c) =>
        Date.parse(c.endedAt ?? c.startedAt) - Date.parse(a.endedAt ?? a.startedAt) ||
        Date.parse(c.startedAt) - Date.parse(a.startedAt) ||
        (a.role === "oracle" ? -1 : 1),
    );
    const top = b.steps[0];
    const state: PipelineGroupState = !top ? "idle" : top.verdict === "running" ? "running" : (top.verdict === "human" || top.verdict === "error" || top.verdict === "tampered") ? "human" : (top.verdict === "block" || top.verdict === "revise") ? "blocked" : "pass";
    const dur = b.steps.reduce((s, x) => s + (x.durationMs ?? 0), 0);
    const tok = b.steps.reduce((s, x) => s + (x.tokens ?? 0), 0);
    return {
      worktreePath: b.worktreePath, repo: b.repo, branch: b.branch, updatedAt: b.updatedAt, state,
      totals: { durationMs: dur > 0 ? dur : null, tokens: tok > 0 ? tok : null, findings: b.open, resolved: 0, open: b.open },
      steps: b.steps, findings: [],
    };
  });
}

interface RenderedNode {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
  readonly children: readonly unknown[];
}

function collectText(node: unknown): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  if (typeof node === "object") {
    const n = node as RenderedNode;
    const parts: string[] = [];
    for (const key of ["label", "title", "description"]) {
      if (typeof n.props?.[key] === "string") parts.push(n.props[key] as string);
    }
    if (n.props?.["trailing"]) parts.push(collectText(n.props["trailing"]));
    if (Array.isArray(n.children)) parts.push(n.children.map(collectText).join(" "));
    return parts.filter(Boolean).join(" ");
  }
  return "";
}

function findNodes(node: unknown, predicate: (n: RenderedNode) => boolean): RenderedNode[] {
  const out: RenderedNode[] = [];
  const walk = (cur: unknown): void => {
    if (!cur || typeof cur !== "object") return;
    if (Array.isArray(cur)) {
      for (const item of cur) walk(item);
      return;
    }
    const n = cur as RenderedNode;
    if (predicate(n)) out.push(n);
    if (n.props?.["trailing"]) walk(n.props["trailing"]);
    if (Array.isArray(n.children)) {
      for (const c of n.children) walk(c);
    }
  };
  walk(node);
  return out;
}

let cachedPanelBundleFactory: ((
  req: (id: string) => unknown,
  mod: { exports: Record<string, unknown> },
  exportsObj: Record<string, unknown>,
  h: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => unknown,
  Fragment: symbol,
) => void) | null = null;
const panelBundleCode = await buildPanel({ external: ["orca"], jsxFactory: "h", jsxFragment: "Fragment", target: "es2022" });
function getPanelBundleFactory() {
  if (cachedPanelBundleFactory) return cachedPanelBundleFactory;
  cachedPanelBundleFactory = new Function("require", "module", "exports", "h", "Fragment", panelBundleCode) as NonNullable<typeof cachedPanelBundleFactory>;
  return cachedPanelBundleFactory;
}

function selectMainTab(tree: unknown, value: "timeline" | "reviewer" | "oracle" | "settings"): void {
  const backBtn = findNodes(tree, (n) => n.type === "Button" && collectText(n).includes("← 时间线"))[0];
  const gearBtn = findNodes(tree, (n) => n.type === "IconButton" && n.props["label"] === "设置")[0];
  if (value === "settings") {
    if (!backBtn && gearBtn) (gearBtn.props["onPress"] as () => void)();
    return;
  }
  if (backBtn) (backBtn.props["onPress"] as () => void)();
}

function shownHost(tree: unknown): string | undefined {
  const select = findNodes(tree, (n) => n.type === "Select" && n.props["label"] === "主机")[0]!;
  return (select.props["options"] as { value: string; label: string }[]).find((option) => option.value === select.props["value"])?.label;
}

function pickHostOption(panel: () => unknown, match: (o: { value: string; label: string }) => boolean): void {
  const sel = findNodes(panel(), (n) => n.type === "Select" && n.props["label"] === "主机")[0]!;
  const option = (sel.props["options"] as { value: string; label: string }[]).find(match);
  if (!option) throw new Error(`host option not found in: ${JSON.stringify(sel.props["options"])}`);
  (sel.props["onChange"] as (v: string) => void)(option.value);
}
const pickFollow = (panel: () => unknown): void => pickHostOption(panel, (o) => o.value === "@follow");
const pickHost = (panel: () => unknown, hostId: string): void => pickHostOption(panel, (o) => o.value === hostId);
/** For follow-event tests that need another host on screen first: picking a host pins it, so resume following without a sync. */
const pickHostThenFollow = (h: { readonly Panel: () => unknown; readonly atoms: Map<string, { value: unknown }> }, hostId: string): void => {
  pickHost(h.Panel, hostId);
  h.atoms.get("followWorkspace")!.value = true;
};
const followRowChecked = (panel: () => unknown): boolean =>
  findNodes(panel(), (n) => n.type === "Select" && n.props["label"] === "主机")[0]!.props["value"] === "@follow";

function selectSettingsScope(tree: unknown, target: "__global__" | "repo"): void {
  if (target === "repo") {
    const switchBtn = findNodes(tree, (n) => n.type === "Button" && collectText(n).startsWith("切换到 "))[0];
    if (switchBtn) {
      (switchBtn.props["onPress"] as () => void)();
      return;
    }
  }
  const btn = findNodes(
    tree,
    (n) =>
      n.type === "Button" &&
      (target === "__global__" ? collectText(n) === "全局默认" : collectText(n).startsWith("本仓库")),
  )[0]!;
  (btn.props["onPress"] as () => void)();
}

function selectTimelineScope(tree: unknown, scope: "worktree" | "project" | "host"): void {
  pickTab(tree, scope);
}
/** The tabs of the timeline or of the settings: only one of them is on the panel. */
function pickTab(tree: unknown, value: string): void {
  (findNodes(tree, (n) => n.type === "Tabs")[0]!.props["onChange"] as (v: string) => void)(value);
}

function loadV1PanelHarness(
  requests: Record<string, (payload?: unknown) => unknown>,
  opts: {
    readonly colorScheme?: "dark" | "light";
    readonly saveAsAvailable?: boolean;
    readonly initialStorage?: Readonly<Record<string, unknown>>;
    readonly pluginStore?: Map<string, unknown>;
    readonly storageStore?: Map<string, unknown>;
  } = {},
) {
  const panelFactory = getPanelBundleFactory();
  const atoms = new Map<string, { value: unknown; persist?: string }>();
  const pluginStore = opts.pluginStore ?? new Map<string, unknown>();
  const storageStore = opts.storageStore ?? new Map<string, unknown>();
  if (opts.initialStorage) {
    for (const [k, v] of Object.entries(opts.initialStorage)) {
      if (!storageStore.has(k)) storageStore.set(k, v);
    }
  }
  const eventListeners = new Map<string, Set<(payload: unknown) => void>>();
  const fakeOrca = {
    atom: <T,>(kOrInit: unknown, init?: T, atomOpts?: { readonly persist?: string }) => {
      const persist = typeof kOrInit === "string" ? atomOpts?.persist : undefined;
      let initialVal: unknown = init === undefined ? kOrInit : init;
      if (typeof kOrInit === "string") {
        if (persist === "plugin" && pluginStore.has(kOrInit)) {
          initialVal = structuredClone(pluginStore.get(kOrInit));
        } else if (persist !== "plugin" && storageStore.has(kOrInit)) {
          initialVal = structuredClone(storageStore.get(kOrInit));
        }
      }
      const a: { value: unknown; key?: string; persist?: string } = {
        value: initialVal,
        ...(typeof kOrInit === "string" ? { key: kOrInit } : {}),
        ...(persist ? { persist } : {}),
      };
      if (typeof kOrInit === "string") atoms.set(kOrInit, a);
      return a;
    },
    read: <T,>(a: { value: T }) => a.value,
    set: <T,>(a: { value: T; key?: string; persist?: string }, v: T) => {
      a.value = v;
      if (a.key) {
        if (a.persist === "plugin") pluginStore.set(a.key, structuredClone(v));
        else if (a.persist === "storage") storageStore.set(a.key, structuredClone(v));
      }
    },
    env: { locale: "zh-CN", theme: { colorScheme: opts.colorScheme ?? "dark" }, client: "desktop" },
    files: opts.saveAsAvailable
      ? { saveAs: async () => ({ status: "saved" }) }
      : undefined,
    plugin: {
      request: async (method: string, payload?: unknown, reqOpts?: { readonly timeoutMs?: number }) => {
        if (reqOpts?.timeoutMs !== undefined && reqOpts.timeoutMs > 120_000) {
          throw new Error(`Orca plugin.request timeoutMs ${reqOpts.timeoutMs} exceeds 120000 limit`);
        }
        const fn = requests[method];
        return fn ? fn(payload) : null;
      },
      on: (event: string, listener: (payload: unknown) => void) => {
        let set = eventListeners.get(event);
        if (!set) {
          set = new Set();
          eventListeners.set(event, set);
        }
        set.add(listener);
        return { dispose() { set!.delete(listener); } };
      },
    },
    Badge: "Badge",
    Box: "Box",
    Button: "Button",
    Callout: "Callout",
    Card: "Card",
    Code: "Code",
    CodeView: "CodeView",
    Collapsible: "Collapsible",
    EmptyState: "EmptyState",
    Field: "Field",
    Heading: "Heading",
    IconButton: "IconButton",
    Image: "Image",
    Input: "Input",
    KeyValue: "KeyValue",
    List: "List",
    ListItem: "ListItem",
    RelativeTime: "RelativeTime",
    Row: "Row",
    Select: "Select",
    Separator: "Separator",
    Skeleton: "Skeleton",
    Spinner: "Spinner",
    Stack: "Stack",
    Switch: "Switch",
    Tab: "Tab",
    Tabs: "Tabs",
    Text: "Text",
    Toolbar: "Toolbar",
  };

  const mod = { exports: {} as Record<string, unknown> };
  panelFactory(
    (id: string) => {
      if (id === "orca") return fakeOrca;
      throw new Error(`Unexpected runtime import in panel.tsx: ${id}`);
    },
    mod,
    mod.exports,
    (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => {
      if (typeof type === "function") {
        return (type as (p: Record<string, unknown>) => unknown)({
          ...(props ?? {}),
          children: children.flat(),
        });
      }
      return {
        type,
        props: props ?? {},
        children: children.flat(),
      };
    },
    Symbol.for("Fragment"),
  );
  const Panel = mod.exports["default"] as () => RenderedNode;
  const setup = mod.exports["setup"] as (ctx: { subscriptions: unknown[] }) => void;
  const emit = (event: string, payload: unknown): void => {
    for (const fn of eventListeners.get(event) ?? []) fn(payload);
  };
  return { Panel, setup, emit, atoms, exports: mod.exports };
}

function makeFakeOrcaApi(hostCall: (method: string, params?: Record<string, unknown>) => Promise<unknown>): OrcaWorkerApi {
  return {
    log: () => {},
    host: { call: hostCall },
    panels: { handle: () => {}, post: () => {} },
    hooks: { on: () => {} },
    storage: { get: async () => null, set: async () => {} },
  };
}

describe("Phase 6: V1 Panel service (SQLite + agent.listSessions totalTokens + 3 jump paths)", () => {
  it.each([
    { history: "truncated", stored: "review-A", expected: "review-A", tokens: null, resume: [] },
    { history: "exact", stored: "review-A", expected: "review-A", tokens: 1234, resume: ["review-A"] },
    { history: "empty", stored: "review-A", expected: "review-A", tokens: null, resume: [] },
    { history: "truncated", stored: null, expected: "unrelated-B", tokens: 7000, resume: ["unrelated-B"] },
  ])("uses time only without a local session ID ($history, stored=$stored)", async ({ history, stored, expected, tokens, resume }) => {
    const caseId = "rev-local", worktreePath = "/wt/repo", agent = "codex", workspaceId = "ws1";
    const startedAt = "2026-12-24T12:00:00Z", endedAt = "2026-12-24T12:04:00Z";
    const nearby = { agent, workspaceId, running: false, sessionId: "unrelated-B", createdAt: Date.parse(startedAt) + 45_000, totalTokens: 7000 };
    const sessions = history === "empty" ? [] : history === "exact"
      ? [nearby, { ...nearby, sessionId: "review-A", createdAt: Date.parse(startedAt), totalTokens: 1234 }]
      : [nearby, ...Array.from({ length: 199 }, (_, i) => ({ ...nearby, workspaceId: "other", sessionId: `other-${i}` }))];
    const resumed: unknown[] = [];
    const orca = makeFakeOrcaApi(async (method, params) => {
      if (method === "agent.listSessions") return { sessions, truncated: history === "truncated" };
      if (method === "workspace.list") return { workspaces: [{ id: workspaceId, path: worktreePath }] };
      if (method === "agent.resume") resumed.push(params?.["sessionId"]);
      return null;
    });
    const homeDir = mkdtempSync(join(tmpdir(), "owlgate-local-session-"));
    try {
      const input = describeCase({
        c: { caseId, role: "reviewer", kind: "review", status: "pass", repo: "example/project", branch: "main", worktreePath, round: 1,
          baseSha: null, lastReviewedSha: null, planPath: null, planHash: null, createdAt: startedAt, updatedAt: endedAt },
        rounds: [{ caseId, round: 1, agent, startedAt, endedAt, sessionId: stored, result: '{"verdict":"PASS"}', trigger: "manual", reason: "review",
          headSha: null, ruleIndex: null, model: null, family: null, effort: null, orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null }],
        findings: [],
      }, { homeDir, sessions: await listSessions(orca.host), paths: new Map([[workspaceId, worktreePath]]), primaryOf: () => worktreePath });
      const pipeline = buildWorktreePipelines([input])[0]!, step = pipeline.steps[0]!;
      expect.soft(step.sessionId).toBe(expected);
      expect.soft(pipeline.totals.tokens).toBe(tokens);
      for (const sessionId of new Set([step.sessionId, stored])) {
        const jump = await jumpToV1Session(orca, { worktreePath, agent, startedAt, sessionId, running: step.sessionAlive, allowResume: true });
        expect.soft(jump.mode).toBe(resume.length ? "resumed" : "workspace_fallback");
        expect.soft(resumed.splice(0)).toEqual(resume);
      }
    } finally {
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  it.each(["local", "env:Gcp"])("opens only the requested live terminal on %s, even after a stale focus", async (hostId) => {
    const calls: string[] = [];
    let targetExists = true;
    const orca = makeFakeOrcaApi(async (method, params) => {
      calls.push(method === "terminal.focus" ? String(params?.["terminalId"]) : method);
      if (method === "terminal.focus" && params?.["terminalId"] === "old") {
        if (hostId === "local") throw new Error("terminal gone");
        return { focused: false };
      }
      if (method === "agent.listSessions") return {
        sessions: [{ sessionId: "wanted", agent: "codex", running: false, workspaceId: "ws" }],
      };
      if (method === "terminal.list") return { terminals: [
        { id: "other", agentIdentity: "codex", sessionId: "different", title: "wanted", workspaceId: "ws" },
        ...(targetExists ? [{ id: "live", agentIdentity: "codex", sessionId: "wanted", workspaceId: "ws" }] : []),
      ] };
      return { focused: true };
    });
    const open = () => jumpToV1Session(orca, {
      agent: "codex", sessionId: "wanted", terminalHandle: "old", worktreePath: "/repo", running: true, allowResume: false,
    }, { hostId, workspaceIdHint: "ws" });
    expect((await open()).mode).toBe("focused");
    expect(calls).toContain("old");
    expect(calls).toContain("live");
    targetExists = false;
    expect((await open()).mode).toBe("workspace_focused");
    expect(calls).toContain("workspace.open");
    expect(calls).not.toContain("agent.resume");
    expect(calls).not.toContain("other");
  });

  it("enriches Reviewer and Oracle rows with totalTokens from agent.listSessions (exact + S5 fallback)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-phase6-svc-"));
    const dbPath = join(dir, "owlgate.v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      store.upsertCase({
        caseId: "rev-1",
        role: "reviewer",
        kind: "review",
        repo: "matrix7095/owlgate",
        branch: "feat/panel",
        worktreePath: "/wt/repo",
        status: "pass",
        round: 2,
        baseSha: "aaa",
        lastReviewedSha: "bbb",
        planPath: null,
        planHash: null,
        createdAt: "2026-12-07T09:00:00Z",
        updatedAt: "2026-12-07T09:05:00Z",
      });
      store.upsertRound({
        caseId: "rev-1",
        round: 2,
        headSha: "bbb",
        trigger: "manual",
        ruleIndex: 2,
        reason: "命中规则 #2；无可用跨家族模型，已用同家族 claude-opus-5-5",
        agent: "claude",
        model: "claude-opus-5-5",
        effort: "high",
        family: "claude",
        orcaRunId: "run_1",
        orcaTaskId: "task_1",
        orcaDispatchId: "ctx_1",
        terminalHandle: "term_rev_1",
        sessionId: "sess-exact-1",
        result: '{"verdict":"PASS"}',
        startedAt: "2026-12-07T09:01:00Z",
        endedAt: "2026-12-07T09:05:00Z",
      });
      store.upsertCase({
        caseId: "arb-1",
        role: "oracle",
        kind: "arbitrate",
        repo: "matrix7095/owlgate",
        branch: "feat/panel",
        worktreePath: "/wt/repo",
        status: "decided",
        round: 1,
        baseSha: "aaa",
        lastReviewedSha: "bbb",
        planPath: "rev-1",
        planHash: null,
        createdAt: "2026-12-07T09:06:00Z",
        updatedAt: "2026-12-07T09:08:00Z",
      });
      store.upsertRound({
        caseId: "arb-1",
        round: 1,
        headSha: "bbb",
        trigger: "auto_arbitrate",
        ruleIndex: null,
        reason: "Oracle arbitration",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "xhigh",
        family: "openai",
        orcaRunId: "run_2",
        orcaTaskId: "task_2",
        orcaDispatchId: "ctx_2",
        terminalHandle: "term_ora_1",
        sessionId: null,
        result: '{"kind":"arbitrate","result":"RULED"}',
        startedAt: "2026-12-07T09:06:00Z",
        endedAt: "2026-12-07T09:08:00Z",
      });
    } finally {
      store.close();
    }

    const orca = makeFakeOrcaApi(async (method) => {
      if (method === "agent.listSessions") {
        return {
          sessions: [
            {
              sessionId: "sess-exact-1",
              agent: "claude",
              workspaceId: "ws::/wt/repo",
              totalTokens: 32_500,
              running: false,
            },
            {
              sessionId: "sess-fallback-2",
              agent: "codex",
              workspaceId: "ws::/wt/repo",
              totalTokens: 14_800,
              running: true,
              createdAt: Date.parse("2026-12-07T09:06:05Z"),
              updatedAt: Date.parse("2026-12-07T09:07:00Z"),
            },
            {
              sessionId: "sess-wrong-time",
              agent: "codex",
              workspaceId: "ws::/wt/repo",
              totalTokens: 99_999,
              running: false,
              createdAt: null,
              updatedAt: Date.parse("2026-12-07T12:00:00Z"),
            },
          ],
        };
      }
      return null;
    });

    const snap = await buildV1PanelSnapshot(orca, { repoRoot: process.cwd(), v1DbPath: dbPath });
    expect(snap.pipelines).toHaveLength(1);
    const revStep = snap.pipelines[0]!.steps.find((s) => s.role === "reviewer");
    expect(snap.pipelines[0]!.branch).toBe("feat/panel");
    expect(revStep).toEqual(
      expect.objectContaining({
        verdict: "pass",
        round: 2,
        sessionId: "sess-exact-1",
      }),
    );
    const oraStep = snap.pipelines[0]!.steps.find((s) => s.role === "oracle");
    expect(oraStep).toEqual(
      expect.objectContaining({
        kind: "arbitrate",
        verdict: "ruled",
        sessionAlive: true,
        sessionId: "sess-fallback-2",
      }),
    );
    expect(snap.pipelines[0]!.totals.tokens).toBe(32_500 + 14_800);

    rmSync(dir, { recursive: true, force: true });
  });

  it("executes all 3 jump paths with strict Orca 1.4.292 Host API params: running -> terminal.focus; ended -> agent.resume({workspaceId,agent,sessionId}) + terminal.focus; missing -> workspace.open({workspaceId}) + notice", async () => {
    const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const orca = makeFakeOrcaApi(async (method, params) => {
      calls.push({ method, ...(params ? { params } : {}) });
      if (method === "agent.listSessions") {
        return {
          sessions: [
            { sessionId: "sess-live", agent: "codex", running: true, terminalId: "term-live-9" },
            { sessionId: "sess-done", agent: "claude", running: false, workspaceId: "ws-1" },
            { sessionId: "sess-done-no-ws", agent: "codex", running: false },
          ],
        };
      }
      if (method === "workspace.list") {
        return {
          workspaces: [
            { id: "ws-1", path: "/repo" },
            { id: "ws-wt-2", path: "/repo/wt" },
          ],
        };
      }
      if (method === "agent.resume") {
        return { terminalId: "term-resumed-7" };
      }
      return { ok: true };
    });

    const rLive = await jumpToV1Session(orca, {
      sessionId: "sess-live",
      terminalHandle: "term-live-9",
      worktreePath: "/repo",
    });
    expect(rLive).toEqual({ ok: true, mode: "focused" });
    expect(calls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "term-live-9")).toBe(true);

    calls.length = 0;
    const rDone = await jumpToV1Session(orca, {
      sessionId: "sess-done",
      worktreePath: "/repo",
    });
    expect(rDone).toEqual({ ok: true, mode: "resumed" });
    expect(calls.map((c) => c.method)).toEqual(["agent.listSessions", "agent.resume", "terminal.focus"]);
    expect(calls[1]?.params).toEqual({
      workspaceId: "ws-1",
      agent: "claude",
      sessionId: "sess-done",
    });
    expect(calls[2]?.params).toEqual({ terminalId: "term-resumed-7" });

    calls.length = 0;
    const rDoneNoWs = await jumpToV1Session(orca, {
      sessionId: "sess-done-no-ws",
      worktreePath: "/repo/wt",
    });
    expect(rDoneNoWs).toEqual({ ok: true, mode: "resumed" });
    expect(calls.map((c) => c.method)).toEqual([
      "agent.listSessions",
      "workspace.list",
      "agent.resume",
      "terminal.focus",
    ]);
    expect(calls[2]?.params).toEqual({
      workspaceId: "ws-wt-2",
      agent: "codex",
      sessionId: "sess-done-no-ws",
    });

    calls.length = 0;
    const rMiss = await jumpToV1Session(orca, {
      sessionId: "sess-gone",
      worktreePath: "/repo/wt",
    });
    expect(rMiss).toEqual({
      ok: false,
      mode: "workspace_fallback",
      message: m.worker_session_missing({}, { locale: "en" }),
    });
    const openCall = calls.find((c) => c.method === "workspace.open");
    expect(openCall?.params).toEqual({ workspaceId: "ws-wt-2" });
    expect(
      calls.some(
        (c) => c.method === "notifications.show" && c.params?.["body"] === m.worker_session_missing({}, { locale: "en" }),
      ),
    ).toBe(true);
  });

  it("matches fallback sessions by opaque Orca 1.4.294 workspaceId via workspace.list map", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-opaque-ws-"));
    const dbPath = join(dir, "owlgate.v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      store.upsertCase({
        caseId: "rev-opaque-1",
        role: "reviewer",
        kind: "review",
        repo: "matrix7095/owlgate",
        branch: "feat/opaque",
        worktreePath: "/wt/target-repo",
        status: "pass",
        round: 1,
        baseSha: "111",
        lastReviewedSha: "222",
        planPath: null,
        planHash: null,
        createdAt: "2026-12-07T10:00:00Z",
        updatedAt: "2026-12-07T10:03:00Z",
      });
      store.upsertRound({
        caseId: "rev-opaque-1",
        round: 1,
        headSha: "222",
        trigger: "manual",
        ruleIndex: 0,
        reason: "default",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        orcaRunId: "run_opaque",
        orcaTaskId: "task_opaque",
        orcaDispatchId: "ctx_opaque",
        terminalHandle: null,
        sessionId: null,
        result: '{"verdict":"PASS"}',
        startedAt: "2026-12-07T10:00:10Z",
        endedAt: "2026-12-07T10:03:00Z",
      });
    } finally {
      store.close();
    }

    let workspaceListCalls = 0;
    const orca = makeFakeOrcaApi(async (method) => {
      if (method === "workspace.list") {
        workspaceListCalls += 1;
        return {
          workspaces: [
            { id: "identity:wt2:local:11111111-aaaa-bbbb-cccc-000000000001", path: "/wt/other-repo" },
            { id: "identity:wt2:local:22222222-aaaa-bbbb-cccc-000000000002", path: "/wt/target-repo" },
          ],
        };
      }
      if (method === "agent.listSessions") {
        return {
          sessions: [
            {
              sessionId: "sess-wrong-ws",
              agent: "codex",
              workspaceId: "identity:wt2:local:11111111-aaaa-bbbb-cccc-000000000001",
              totalTokens: 99_000,
              running: false,
              createdAt: Date.parse("2026-12-07T10:00:10Z"),
            },
            {
              sessionId: "sess-opaque-hit",
              agent: "codex",
              workspaceId: "identity:wt2:local:22222222-aaaa-bbbb-cccc-000000000002",
              totalTokens: 45_678,
              running: false,
              createdAt: Date.parse("2026-12-07T10:00:15Z"),
            },
          ],
        };
      }
      return null;
    });

    const snap = await buildV1PanelSnapshot(orca, { repoRoot: process.cwd(), v1DbPath: dbPath });
    expect(workspaceListCalls).toBe(1);
    expect(snap.pipelines).toHaveLength(1);
    expect(snap.pipelines[0]!.steps[0]).toEqual(
      expect.objectContaining({
        caseId: "rev-opaque-1",
        sessionId: "sess-opaque-hit",
      }),
    );
    expect(snap.pipelines[0]!.totals.tokens).toBe(45_678);

    rmSync(dir, { recursive: true, force: true });
  });

  it("handles v1.jump edge cases: running without terminalHandle (terminal.list or workspace.open) and disabled agent.resume error", async () => {
    const callsA: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const orcaA = makeFakeOrcaApi(async (method, params) => {
      callsA.push({ method, ...(params ? { params } : {}) });
      if (method === "agent.listSessions") {
        return {
          sessions: [
            {
              sessionId: "sess-run-no-handle",
              agent: "codex",
              workspaceId: "identity:wt2:local:run-1",
              running: true,
            },
          ],
        };
      }
      if (method === "terminal.list") {
        return {
          terminals: [
            {
              handle: "term_live_resolved",
              workspaceId: "identity:wt2:local:run-1",
              agentIdentity: "codex",
            },
          ],
        };
      }
      return { ok: true };
    });

    const resA = await jumpToV1Session(orcaA, {
      sessionId: "sess-run-no-handle",
      terminalHandle: null,
      worktreePath: "/wt/run",
      agent: "codex",
    });
    expect(resA).toEqual({ ok: true, mode: "focused" });
    expect(
      callsA.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "term_live_resolved"),
    ).toBe(true);

    const callsB: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const orcaB = makeFakeOrcaApi(async (method, params) => {
      callsB.push({ method, ...(params ? { params } : {}) });
      if (method === "agent.listSessions") {
        return {
          sessions: [
            {
              sessionId: "sess-run-open-ws",
              agent: "claude",
              workspaceId: "identity:wt2:local:run-2",
              running: true,
            },
          ],
        };
      }
      if (method === "terminal.list") {
        throw new Error("method_not_found");
      }
      return { ok: true };
    });

    const resB = await jumpToV1Session(orcaB, {
      sessionId: "sess-run-open-ws",
      terminalHandle: null,
      worktreePath: "/wt/run-2",
      agent: "claude",
    });
    expect(resB.ok).toBe(true);
    expect(resB.mode).toBe("workspace_focused");
    expect(resB.message).not.toBe(m.worker_session_missing({}, { locale: "en" }));
    expect(
      callsB.some((c) => c.method === "workspace.open" && c.params?.["workspaceId"] === "identity:wt2:local:run-2"),
    ).toBe(true);

    const callsC: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const orcaC = makeFakeOrcaApi(async (method, params) => {
      callsC.push({ method, ...(params ? { params } : {}) });
      if (method === "agent.listSessions") {
        return {
          sessions: [
            {
              sessionId: "sess-disabled-agent",
              agent: "opencode2",
              workspaceId: "identity:wt2:local:ws-3",
              running: false,
            },
          ],
        };
      }
      if (method === "agent.resume") {
        throw new Error("action_failed: Selected agent is disabled");
      }
      return { ok: true };
    });

    const resC = await jumpToV1Session(orcaC, {
      sessionId: "sess-disabled-agent",
      worktreePath: "/wt/ws-3",
      agent: "opencode2",
    });
    expect(resC.ok).toBe(false);
    expect(resC.mode).toBe("error");
    expect(resC.message).toContain("Selected agent is disabled");
    expect(callsC.some((c) => c.method === "notifications.show")).toBe(true);
  });
});

describe("Phase 6+: V1 2-tab main + bottom-right Settings (Models / Policy / System) panel rendering", () => {
  it("formats policy rules in plain Chinese and deduplicates model catalog warnings", () => {
    expect(formatPolicyRule({ when: { risk: "L2" }, then: { action: "human" } }, "zh-CN")).toEqual({
      title: "高风险改动（L2 红线）",
      actionLabel: "人工确认",
      actionTone: "warning",
    });
    expect(
      formatPolicyRule({
        when: { paths: ["docs/**", "**/*.md", ".changeset/**"], only: true },
        then: { action: "skip" },
      }, "zh-CN"),
    ).toEqual({
      title: "仅改动文档或变更记录",
      subtitle: "docs/** · **/*.md · .changeset/**",
      actionLabel: "跳过审查",
      actionTone: "neutral",
    });
    expect(
      formatPolicyRule({
        when: { paths: ["src/kernel/**", "schemas/**"] },
        then: { action: "review", effort: "xhigh" },
      }, "zh-CN"),
    ).toEqual({
      title: "涉及关键路径",
      subtitle: "src/kernel/** · schemas/**",
      actionLabel: "深度审查 · xhigh",
      actionTone: "accent",
    });
    expect(
      formatPolicyRule({
        when: { lines_changed: ">800" },
        then: { action: "review", effort: "xhigh" },
      }, "zh-CN"),
    ).toEqual({
      title: "单次改动超过 800 行",
      actionLabel: "深度审查 · xhigh",
      actionTone: "accent",
    });
    expect(formatPolicyRule({ default: true, then: { action: "review" } }, "zh-CN")).toEqual({
      title: "其余代码改动（兜底）",
      actionLabel: "标准审查",
      actionTone: "success",
    });

    expect(
      formatModelCatalogWarning(
        "claude",
        "claude: The provider did not return a model listing. (model_catalog_unavailable)",
      ),
    ).toBe("claude: The provider did not return a model listing. (model_catalog_unavailable)");
    expect(formatModelCatalogWarning("claude", "Claude: claude: failed")).toBe("claude: failed");
  });

  it("renders 2-tab main view with PNG brand icons, bottom-right Settings (Models/Policy/System), dry-run, diagnostics copy/export, and host switching", async () => {
    const basePolicy = {
      source: "default" as const,
      path: "/repo/policy/default.yaml",
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      review: {
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [
        {
          index: 0,
          when: "risk=L2",
          then: "human",
          title: "高风险改动（L2 红线）",
          actionLabel: "人工确认",
          actionTone: "warning" as const,
        },
        {
          index: 1,
          when: 'paths=["docs/**","**/*.md"] (only)',
          then: "skip",
          title: "仅改动文档或变更记录",
          subtitle: "docs/** · **/*.md",
          actionLabel: "跳过审查",
          actionTone: "neutral" as const,
        },
        {
          index: 2,
          when: "default",
          then: "review",
          title: "其余代码改动（兜底）",
          actionLabel: "标准审查",
          actionTone: "success" as const,
        },
      ],
    };

    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
    ];

    let currentSnap: V1PanelSnapshot = {
      hostId: "local",
      hosts,
      repos: [{ path: "/repo", name: "owlgate / main" }],
      repoRoot: "/repo",
      pluginVersion: "1.1.0",
      cliVersion: "1.1.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      localCliPath: "/home/dev/.local/bin/owlgate",
      connection: "本机 CLI",
      presence: "online",
      paused: false,
      pipelines: [],
      policy: basePolicy,
      refreshedAt: "2026-12-08T02:30:00Z",
    };

    const savedPayloads: unknown[] = [];
    const presenceCalls: unknown[] = [];
    const pauseCalls: unknown[] = [];
    const installCalls: unknown[] = [];
    const checkUpdateCalls: unknown[] = [];
    const diagCopyCalls: unknown[] = [];
    const diagExportCalls: unknown[] = [];
    const diagClearCalls: unknown[] = [];
    const snapshotRequests: unknown[] = [];

    const { Panel, setup, exports: panelExports } = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: "/repo" }),
      "v1.snapshot": (payload) => {
        snapshotRequests.push(payload);
        const req = (payload ?? {}) as { hostId?: string };
        if (req.hostId === "env:Gcp") {
          return {
            ...currentSnap,
            hostId: "env:Gcp",
            repoRoot: "/remote/owlgate",
            repos: [{ path: "/remote/owlgate", name: "owlgate / main" }],
            cliVersion: "1.0.1",
            cliUpdateAvailable: true,
            localCliPath: null,
            connection: "配对环境 Gcp",
            presence: "resting",
          };
        }
        return currentSnap;
      },
      "v1.models.list": (payload) => ({
        ok: true,
        hostId: ((payload as { hostId?: string })?.hostId) ?? "local",
        warnings: ["claude: claude: The provider did not return a model listing. (model_catalog_unavailable)"],
        error: "claude: claude: The provider did not return a model listing. (model_catalog_unavailable)",
        models: [
          {
            id: "claude/claude-opus-5-5",
            agent: "claude",
            model: "claude-opus-5-5",
            family: "claude",
            label: "Claude Opus 5.5",
            efforts: ["low", "medium", "high", "xhigh"],
          },
          {
            id: "codex/gpt-6.2-astra",
            agent: "codex",
            model: "gpt-6.2-astra",
            family: "openai",
            label: "GPT-6.2 Astra",
            efforts: ["low", "medium", "high", "xhigh"],
          },
          {
            id: "antigravity/gemini-3.5-pro",
            agent: "antigravity",
            model: "gemini-3.5-pro",
            family: "gemini",
            label: "Gemini 3.5 Pro",
            efforts: ["low", "medium", "high"],
          },
        ],
      }),
      "v1.config.save": (payload) => {
        savedPayloads.push(payload);
        return { ok: true, message: "配置已保存", snapshot: currentSnap };
      },
      "v1.presence.set": (payload) => {
        presenceCalls.push(payload);
        const mode = (payload as { mode: "online" | "resting" }).mode;
        currentSnap = { ...currentSnap, presence: mode };
        return { ok: true, message: "已切换托管模式", snapshot: currentSnap };
      },
      "v2.delegation.grantLease": (payload) => {
        presenceCalls.push(payload);
        currentSnap = { ...currentSnap, presence: "resting" };
        return { ok: true, message: "已开始托管", snapshot: currentSnap };
      },
      "v1.delegation.revokeLease": (payload) => {
        presenceCalls.push(payload);
        currentSnap = { ...currentSnap, presence: "online" };
        return { ok: true, message: "已结束托管", snapshot: currentSnap };
      },
      "v1.pause.set": (payload) => {
        pauseCalls.push(payload);
        const paused = (payload as { paused: boolean }).paused;
        currentSnap = { ...currentSnap, paused };
        return { ok: true, message: "已切换暂停状态", snapshot: currentSnap };
      },
      "v1.installCli": (payload) => {
        installCalls.push(payload);
        return { ok: true, message: "CLI 已更新", snapshot: currentSnap };
      },
      "v1.checkUpdate": (payload) => {
        checkUpdateCalls.push(payload);
        return { ok: true, message: "当前已是最新版本（v1.1.0）", snapshot: currentSnap };
      },
      "diagnostics.list": () => ({
        entries: [
          {
            at: "2026-12-08T02:29:00Z",
            level: "warn",
            source: "worker",
            event: "v1.models.list",
            hostId: "local",
            detail: "claude: The provider did not return a model listing. (model_catalog_unavailable)",
          },
        ],
        reportText:
          "=== OwlGate Diagnostics ===\nclaude: The provider did not return a model listing. (model_catalog_unavailable)\n",
      }),
      "diagnostics.copy": (payload) => {
        diagCopyCalls.push(payload);
        return { ok: true };
      },
      "diagnostics.export": (payload) => {
        diagExportCalls.push(payload);
        return { ok: true, path: "/home/dev/.local/state/owlgate/logs/owlgate-diag.log" };
      },
      "diagnostics.clear": (payload) => {
        diagClearCalls.push(payload);
        return { ok: true };
      },
      "v1.jump": () => ({ ok: false, mode: "workspace_fallback", message: m.worker_session_missing({}, { locale: "en" }) }),
      "v1.policyTest": () => ({
        ok: true,
        action: "review",
        ruleIndex: 2,
        reason: "命中兜底审查规则",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        crossFamily: true,
      }),
    });

    const modelIconPath = panelExports["modelIconPath"] as (a: string, m: string, dark: boolean) => string | null;
    for (const [agent, model] of [
      ["claude", "claude-opus-5-5"],
      ["other", "opus-4"],
      ["codex", "gpt-6.2-astra"],
      ["other", "o3-mini"],
      ["antigravity", "gemini-3.5-pro"],
      ["other", "gemini-2.5-pro"],
      ["opencode", "deepseek-r1"],
      ["opencode", "qwen-3"],
      ["opencode", "grok-3"],
      ["opencode", "custom-model"],
      ["pi", "magpie/codex/gpt-6.2-astra"],
      ["pi", "custom-model"],
      ["pi", ""],
    ] as const) {
      for (const isDark of [true, false]) {
        const iconPath = modelIconPath(agent, model, isDark);
        expect(iconPath, `${agent}/${model} dark=${String(isDark)}`).toMatch(/^assets\/icons\/[a-z0-9-]+\.png$/);
        const abs = join(process.cwd(), iconPath!);
        expect(existsSync(abs), iconPath!).toBe(true);
        expect(readFileSync(abs).length, `non-empty ${iconPath!}`).toBeGreaterThan(0);
      }
    }
    expect(modelIconPath("unknown", "mystery-model", true)).toBeNull();
    expect(modelIconPath("unknown", "mystery-model", false)).toBeNull();

    setup({ subscriptions: [] });
    await flushMicrotasks();
    const emptyTree = Panel();
    expect(findNodes(emptyTree, (n) => n.type === "Tab").map((tab) => tab.props["label"])).toEqual(["worktree", "项目", "主机"]);
    const emptyText = collectText(emptyTree);
    expect(emptyText).toContain("还没有审查记录");
    expect(emptyText).toContain("无记录");
    expect(emptyText).toContain("正常");
    expect(
      findNodes(
        emptyTree,
        (n) => n.type === "IconButton" && n.props["icon"] === "settings" && n.props["label"] === "设置",
      ),
    ).toHaveLength(1);

    currentSnap = {
      ...currentSnap,
      pipelines: rowsToPipelines([
        {
          caseId: "rev-9",
          repo: "matrix7095/owlgate",
          branch: "feat/ui",
          worktreePath: "/repo",
          status: "pass",
          verdictLabel: "PASS",
          round: 2,
          arbitrated: true,
          sameFamily: false,
          userSkipped: false,
          modelLabel: "codex/gpt-6.2-astra",
          agent: "codex",
          totalTokens: 18_400,
          running: false,
          sessionId: "sess-1",
          terminalHandle: "term-1",
          startedAt: "2026-12-07T09:02:00Z",
          updatedAt: "2026-12-07T09:07:00Z",
        },
        {
          caseId: "rev-skip",
          repo: "matrix7095/owlgate",
          branch: "fix/docs-skip",
          worktreePath: "/repo-skip",
          status: "skipped",
          verdictLabel: "用户跳过",
          round: 2,
          arbitrated: false,
          sameFamily: false,
          userSkipped: true,
          modelLabel: "—",
          agent: null,
          totalTokens: null,
          running: false,
          sessionId: null,
          terminalHandle: null,
          startedAt: "2026-12-07T09:06:00Z",
          updatedAt: "2026-12-07T09:06:00Z",
        },
      ], [
        {
          caseId: "plan-9",
          title: "v1-oracle-reviewer.md",
          kind: "plan",
          kindLabel: "方案",
          conclusion: "APPROVE",
          status: "approve",
          worktreePath: "/repo",
          modelLabel: "claude/claude-opus-5-5",
          agent: "claude",
          totalTokens: 25_600,
          running: false,
          sessionId: "sess-2",
          terminalHandle: "term-2",
          startedAt: "2026-12-07T09:00:00Z",
          updatedAt: "2026-12-07T09:05:00Z",
        },
      ]),
    };

    const refreshBtn = findNodes(
      emptyTree,
      (n) => n.type === "IconButton" && n.props["label"] === "刷新",
    )[0];
    await (refreshBtn!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    const populatedTree = Panel();
    expect(populatedTree.type).toBe("Box");
    expect(populatedTree.props["height"]).toBe("100%");
    expect(populatedTree.props["minHeight"]).toBe(0);
    const scrollBodies = findNodes(
      populatedTree,
      (n) => n.type === "Box" && n.props["grow"] === true && n.props["scroll"] === "y" && n.props["minHeight"] === 0,
    );
    expect(scrollBodies.length).toBeGreaterThanOrEqual(1);
    const popText = collectText(populatedTree);
    expect(popText).toContain("feat/ui");
    expect(popText).toContain("审查 R2");
    expect(popText).toContain("放行");
    expect(popText).toContain("方案");
    expect(popText).toContain("批准");
    expect(popText).toContain("18.4K");
    expect(popText).toContain("25.6K");
    expect(popText).not.toContain("流水线 · 最近在上");
    expect(popText).not.toContain("改 ›");

    const revStepItem = findNodes(populatedTree, (n) => n.type === "ListItem" && collectText(n).includes("审查 R2"))[0];
    expect(revStepItem).toBeDefined();
    (revStepItem!.props["onPress"] as () => void)();
    const expandedTree = Panel();
    const jumpStepBtn = findNodes(
      expandedTree,
      (n) => n.type === "Button" && (collectText(n) === "打开终端" || collectText(n).includes("恢复会话")),
    )[0];
    expect(jumpStepBtn).toBeDefined();
    await (jumpStepBtn!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect(collectText(Panel())).toContain(m.worker_session_missing({}, { locale: "en" }));
    const dismissBtn = findNodes(Panel(), (n) => n.type === "Button" && collectText(n).includes("关闭"))[0];
    expect(dismissBtn).toBeDefined();
    (dismissBtn!.props["onPress"] as () => void)();

    selectMainTab(Panel(), "settings");
    await Promise.resolve();
    const settingsTree = Panel();
    expect(findNodes(settingsTree, (n) => n.type === "Tabs" && n.props["label"] === "设置项")).toHaveLength(0);
    const settingsText = collectText(settingsTree);
    expect(settingsText).toContain("← 时间线");
    expect(settingsText).toContain("策略");
    expect(settingsText).toContain("主机与系统");
    expect(settingsText).toContain("全局默认");
    expect(settingsText).toContain("循环与轮换");
    expect(settingsText).toContain("Claude · xhigh");
    expect(settingsText).toContain("Codex · high");
    expect(settingsText).not.toContain("匹配规则");
    expect(settingsText).not.toContain("试跑当前改动");
    expect(findNodes(settingsTree, (n) => n.type === "Switch" && String(n.props["label"] ?? "").includes("启用"))).toHaveLength(0);
    expect(findNodes(settingsTree, (n) => n.type === "Switch" && String(n.props["label"] ?? "").includes("未过审禁止推送"))).toHaveLength(0);
    expect(findNodes(settingsTree, (n) => n.type === "Callout")).toHaveLength(0);
    expect(settingsText).not.toContain("模型目录读取提示");
    expect(settingsText).not.toContain("claude: claude:");

    const oracleCandItem = findNodes(
      settingsTree,
      (n) => n.type === "ListItem" && collectText(n).includes("Claude Opus 5.5"),
    )[0];
    expect(oracleCandItem).toBeDefined();
    (oracleCandItem!.props["onPress"] as () => void)();
    const pickerTree = Panel();
    const pickerImages = findNodes(pickerTree, (n) => n.type === "Image");
    expect(pickerImages.length).toBeGreaterThan(2);
    const highEffortBtn = findNodes(
      pickerTree,
      (n) => n.type === "Button" && collectText(n) === "high",
    )[0];
    expect(highEffortBtn).toBeDefined();
    (highEffortBtn!.props["onPress"] as () => void)();

    const revCrossSel = findNodes(
      Panel(),
      (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略",
    )[0]!;
    expect(revCrossSel).toBeDefined();
    (revCrossSel.props["onChange"] as (v: string) => void)("require_cross");

    const saveBtn = findNodes(Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0];
    expect(saveBtn).toBeDefined();
    await (saveBtn!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect(savedPayloads).toHaveLength(1);
    expect(savedPayloads[0]).toEqual(
      expect.objectContaining({
        hostId: "local",
        scope: "global",
        patch: expect.objectContaining({
          cross_family: expect.objectContaining({ reviewer: "require_cross" }),
        }),
      }),
    );
    const sentPatch = (savedPayloads[0] as { patch: Record<string, unknown> }).patch;
    expect((sentPatch["review"] as Record<string, unknown>)?.["max_rounds"]).toBeUndefined();
    expect((sentPatch["roles"] as Record<string, unknown>)?.["reviewer"]).toBeUndefined();

    const pauseBtn = findNodes(Panel(), (n) => n.type === "IconButton" && n.props["label"] === "暂停审查")[0];
    await (pauseBtn!.props["onPress"] as () => Promise<void>)();
    expect(pauseCalls[0]).toEqual(expect.objectContaining({ hostId: "local", paused: true }));

    pickTab(Panel(), "system");
    await Promise.resolve();
    await Promise.resolve();
    const sysTree = Panel();
    const sysText = collectText(sysTree);
    expect(sysText).toContain("连接");
    expect(sysText).toContain("本机");
    expect(sysText).not.toContain("跟随 Orca 自动切主机");
    expect(sysText).not.toContain("运行模式");
    expect(sysText).not.toContain("暂停自动派发");
    expect(sysText).toContain("版本");
    expect(sysText).toContain("检查更新");
    expect(sysText).toContain("重装 CLI");
    expect(sysText).toContain("排查日志");
    expect(sysText).toContain("环境详情");
    expect(sysText).not.toContain("提示词模板");
    expect(findNodes(sysTree, (n) => n.type === "Select" && n.props["label"] === "作用范围")).toHaveLength(0);
    expect(findNodes(sysTree, (n) => n.type === "Select" && n.props["label"] === "休息托管")).toHaveLength(0);

    const presenceBtn = findNodes(sysTree, (n) => n.type === "Button" && collectText(n) === "托管")[0];
    expect(presenceBtn).toBeDefined();
    await (presenceBtn!.props["onPress"] as () => Promise<void>)();
    const grantBtn = findNodes(Panel(), (n) => n.type === "Button" && collectText(n) === "开始托管")[0];
    expect(grantBtn).toBeDefined();
    await (grantBtn!.props["onPress"] as () => Promise<void>)();
    expect(presenceCalls[0]).toEqual(expect.objectContaining({ hostId: "local", scopeType: "repo", forDuration: "4h" }));

    const checkBtn = findNodes(sysTree, (n) => n.type === "Button" && collectText(n).includes("检查更新"))[0]!;
    await (checkBtn.props["onPress"] as () => Promise<void>)();
    expect(checkUpdateCalls).toHaveLength(1);

    const copyBtn = findNodes(sysTree, (n) => n.type === "Button" && collectText(n) === "复制诊断日志")[0]!;
    (copyBtn.props["onPress"] as () => void)();
    await Promise.resolve();
    await Promise.resolve(); await Promise.resolve();
    expect(diagCopyCalls).toHaveLength(1);

    const exportBtn = findNodes(sysTree, (n) => n.type === "Button" && collectText(n) === "导出")[0]!;
    (exportBtn.props["onPress"] as () => void)();
    await Promise.resolve();
    expect(diagExportCalls).toHaveLength(1);

    const clearBtn = findNodes(sysTree, (n) => n.type === "IconButton" && n.props["label"] === "清空日志")[0]!;
    (clearBtn.props["onPress"] as () => void)();
    await Promise.resolve();
    expect(diagClearCalls).toHaveLength(1);

    for (const tree of [populatedTree, pickerTree, sysTree]) {
      for (const item of findNodes(tree, (n) => n.type === "ListItem")) {
        expect(item.props["label"]).toBeUndefined();
        expect(item.props["trailing"]).toBeUndefined();
      }
      for (const stack of findNodes(tree, (n) => n.type === "Stack")) {
        expect(stack.props["padding"]).toBeUndefined();
      }
      for (const btn of findNodes(tree, (n) => n.type === "Button")) {
        expect(["solid", "outline", "ghost", undefined]).toContain(btn.props["variant"]);
        for (const child of btn.children) {
          expect(typeof child === "string" || typeof child === "number" || child == null).toBe(true);
        }
      }
      for (const img of findNodes(tree, (n) => n.type === "Image")) {
        expect(img.props["size"]).toBe("full");
        expect(img.props["fit"]).toBe("contain");
        expect(img.props["width"]).toBeUndefined();
        expect(img.props["height"]).toBeUndefined();
      }
      const iconBoxes = findNodes(
        tree,
        (n) =>
          n.type === "Box" &&
          typeof n.props["width"] === "number" &&
          n.props["width"] === n.props["height"] &&
          n.props["width"] >= 14 &&
          n.props["width"] <= 18 &&
          n.props["shrink"] === false,
      );
      expect(iconBoxes.length).toBe(findNodes(tree, (n) => n.type === "Image").length);
      for (const heading of findNodes(tree, (n) => n.type === "Heading")) {
        expect([1, 2, 3, undefined]).toContain(heading.props["level"]);
      }
    }

    pickHost(Panel, "env:Gcp");
    await flushMicrotasks();
    expect(snapshotRequests.some((r) => (r as { hostId?: string })?.hostId === "env:Gcp")).toBe(true);
    const remoteTree = Panel();
    expect(collectText(remoteTree)).toContain("升级至 v1.1.0");
    const upgradeBtn = findNodes(
      remoteTree,
      (n) => n.type === "Button" && String(n.props["tooltip"] ?? "").includes("升级 CLI 至 v1.1.0"),
    )[0]!;
    expect(upgradeBtn).toBeDefined();
    expect(collectText(upgradeBtn)).toBe("升级");
    await (upgradeBtn.props["onPress"] as () => Promise<void>)();
    expect(installCalls[0]).toEqual(expect.objectContaining({ hostId: "env:Gcp" }));
    expect((installCalls[0] as Record<string, unknown>)["versionTag"]).toBeUndefined();
  });

  it("shows cached snapshot immediately on switchHost without full-page loading, disables writes while stale, keeps old data quiet until a read fails, and defers loadModels until Models tab", async () => {
    const staleIso = new Date(Date.now() - 120_000).toISOString();
    const freshIso = new Date().toISOString();
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
    ];
    const basePolicy = {
      source: "default" as const,
      path: "/repo/policy/default.yaml",
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [{ index: 0, when: "default", then: "review", title: "其余代码改动（兜底）", actionLabel: "标准审查", actionTone: "success" as const }],
    };
    const localSnap: V1PanelSnapshot = {
      hostId: "local", hosts, repos: [{ path: "/repo", name: "owlgate" }], repoRoot: "/repo",
      pluginVersion: "1.1.1", cliVersion: "1.1.1", cliMissing: false, cliUpdateAvailable: false,
      presence: "online", paused: false, pipelines: [], policy: basePolicy, refreshedAt: freshIso,
    };
    const cachedGcpSnap: V1PanelSnapshot = {
      ...localSnap,
      hostId: "env:Gcp",
      cliVersion: "1.0.0",
      cliUpdateAvailable: true,
      refreshedAt: staleIso,
      lastSuccessAt: staleIso,
      pipelines: rowsToPipelines([{
        caseId: "gcp-cached-1", repo: "owlgate", branch: "feat/cached-gcp", worktreePath: "/remote/owlgate",
        status: "pass", verdictLabel: "PASS", round: 1, arbitrated: false, sameFamily: false, userSkipped: false,
        modelLabel: "codex/gpt-6.2-astra", agent: "codex", totalTokens: null, running: false,
        sessionId: null, terminalHandle: null, startedAt: staleIso, updatedAt: staleIso,
      }]),
    };

    let resolveLiveGcp: ((snap: V1PanelSnapshot) => void) | null = null;
    let modelListCalls = 0;
    const { Panel, setup } = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: "/repo" }),
      "v1.models.list": () => {
        modelListCalls += 1;
        return { ok: true, hostId: "env:Gcp", models: [] };
      },
      "v1.snapshot": (payload) => {
        const req = (payload ?? {}) as { hostId?: string; cachedOnly?: boolean };
        if (req.hostId === "env:Gcp" && req.cachedOnly) return cachedGcpSnap;
        if (req.hostId === "env:Gcp") {
          return new Promise<V1PanelSnapshot>((r) => { resolveLiveGcp = r; });
        }
        return localSnap;
      },
    });

    setup({ subscriptions: [] });
    await flushMicrotasks();
    expect(modelListCalls).toBe(0);

    pickHost(Panel, "env:Gcp");
    await flushMicrotasks();
    expect(modelListCalls).toBe(0);

    const midTree = Panel();
    expect(findNodes(midTree, (n) => n.type === "Spinner")).toHaveLength(0);
    const midText = collectText(midTree);
    expect(midText).toContain("feat/cached-gcp");
    expect(midText).not.toContain("连接中…");
    expect(midText).toContain("同步中");
    expect(midText).not.toContain("已离线");
    expect(midText).not.toContain("重试");
    expect(findNodes(midTree, (n) => n.type === "Callout")).toHaveLength(0);
    expect(midText).not.toContain("正常");

    resolveLiveGcp!({ ...cachedGcpSnap, dataStale: true, hostError: "ssh timeout" });
    await Promise.resolve();
    await Promise.resolve();
    const errTree = Panel();
    expect(collectText(errTree)).toContain("feat/cached-gcp");
    expect(collectText(errTree)).toContain("ssh timeout");
    expect(collectText(errTree)).toContain(m.notice_stale_title_prior({ clock: "" }, { locale: "zh-CN" }).trim());
    expect(collectText(errTree)).toContain("同步失败");
    expect(collectText(errTree)).toContain("复制诊断日志");
    expect(findNodes(errTree, (n) => n.type === "Callout" && n.props["tone"] === "warning")).toHaveLength(1);
    expect(findNodes(errTree, (n) => n.type === "Button" && collectText(n) === "重试")[0]?.props["disabled"]).toBe(false);
    const upgradeWhileStale = findNodes(errTree, (n) => n.type === "Button" && String(n.props["tooltip"] ?? "").includes("升级 CLI"))[0]!;
    expect(upgradeWhileStale.props["disabled"]).toBe(true);

    const { Panel: NeverPanel, setup: neverSetup } = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-gcp", repoRoot: null }),
        "v1.snapshot": () => ({ ...cachedGcpSnap, pipelines: [], dataStale: true, lastSuccessAt: null, refreshedAt: freshIso, hostError: "host unreachable" }),
      },
      { initialStorage: { activeHost: "env:Gcp" } },
    );
    neverSetup({ subscriptions: [] });
    await flushMicrotasks();
    const neverText = collectText(NeverPanel());
    expect(neverText).toContain("未更新 · 尚未连接成功");
    expect(neverText).not.toContain("最后成功");

    selectMainTab(errTree, "settings");
    await Promise.resolve();
    expect(modelListCalls).toBe(1);
  });

  it("renders System tab cards (Connection stats/ping/RelativeTime/failure, Version outdated cmd, Policy layers ~, Model catalog) for remote and local hosts", async () => {
    const copied: string[] = [];
    let pingCount = 0;
    const okAt = Date.parse("2026-12-08T05:00:00.000Z");
    const remoteSnap: V1PanelSnapshot = {
      hostId: "env:Gcp",
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false, platform: "darwin" },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false, platform: "linux" },
      ],
      repos: [{ path: "/home/alice/work/owlgate", name: "owlgate" }],
      repoRoot: "/home/alice/work/owlgate",
      pluginVersion: "1.1.3", cliVersion: "1.0.0", cliMissing: false, cliUpdateAvailable: true,
      presence: "online", paused: false, pipelines: [],
      policy: {
        source: "repo", path: "/home/alice/work/owlgate/.owlgate/policy.yaml",
        layers: { global: "/home/alice/.config/owlgate/policy.yaml", repo: "/home/alice/work/owlgate/.owlgate/policy.yaml" },
        crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        oracleCandidates: [], reviewerCandidates: [], rules: [],
      },
      connectionStats: { lastRoundTripMs: 1_800, medianRoundTripMs: 2_100, lastOkAt: okAt, lastError: null, spawnsPerCall: 2, platform: "linux", transport: "orca_subprocess" },
      modelCatalog: { count: 4, fetchedAt: okAt, warningCount: 1 },
      lastSuccessAt: "2026-12-08T05:00:00.000Z", refreshedAt: "2026-12-08T05:00:00.000Z",
    };

    const openSys = async (snap: V1PanelSnapshot, extra: Record<string, (p?: unknown) => unknown> = {}) => {
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: snap.hostId, workspaceId: "ws", repoRoot: snap.repoRoot }),
          "v1.snapshot": () => snap,
          "diagnostics.list": () => ({ entries: [], reportText: "" }),
          ...extra,
        },
        { initialStorage: { activeHost: snap.hostId } },
      );
      h.setup({ subscriptions: [] });
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      selectMainTab(h.Panel(), "settings");
      await Promise.resolve();
      pickTab(h.Panel(), "system");
      await Promise.resolve(); await Promise.resolve();
      return h;
    };

    const hRemote = await openSys(remoteSnap, {
      "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [1, 2, 3, 4].map((i) => ({ id: `codex/m${i}`, agent: "codex", model: `m${i}`, family: "openai", efforts: ["high"] })), warnings: ["codex timeout"] }),
      "v1.ping": () => { pingCount += 1; return { ok: true, durationMs: 900, cliVersion: "1.0.0", connectionStats: { ...remoteSnap.connectionStats!, lastRoundTripMs: 900, medianRoundTripMs: 1_500 } }; },
      "diagnostics.copy": (p) => { copied.push(String((p as { text?: string })?.text ?? "")); return { ok: true }; },
    });
    const tree = hRemote.Panel();
    const txt = collectText(tree);
    for (const expected of ["Gcp (linux)", "最近 1.8 s · 中位 2.1 s", "orca 子进程（2 进程/次）", "版本过旧", "npm install -g owlgate@1.1.3", "~/.config/owlgate/policy.yaml", "~/work/owlgate/.owlgate/policy.yaml", "4 个", "1 条"]) {
      expect(txt).toContain(expected);
    }
    expect(findNodes(tree, (n) => n.type === "RelativeTime" && n.props["at"] === okAt).length).toBeGreaterThanOrEqual(1);
    expect(findNodes(tree, (n) => n.type === "RelativeTime").length).toBeGreaterThanOrEqual(2);

    await (findNodes(tree, (n) => n.type === "Button" && collectText(n).includes("测速"))[0]!.props["onPress"] as () => Promise<void>)();
    expect(pingCount).toBe(1);
    expect(collectText(hRemote.Panel())).toContain("最近 900 ms · 中位 1.5 s");
    (findNodes(tree, (n) => n.type === "IconButton" && n.props["label"] === "复制升级命令")[0]!.props["onPress"] as () => void)();
    (findNodes(tree, (n) => n.type === "IconButton" && n.props["label"] === "复制全局策略路径")[0]!.props["onPress"] as () => void)();
    await Promise.resolve();
    expect(copied[0]).toContain("npm install -g owlgate@1.1.3 && ");
    expect(copied[1]).toBe("/home/alice/.config/owlgate/policy.yaml");

    const failTxt = collectText((await openSys({ ...remoteSnap, dataStale: true, hostError: "ssh reset", connectionStats: { ...remoteSnap.connectionStats!, lastError: "ssh reset" } })).Panel());
    for (const s of ["失败", m.notice_stale_title_prior({ clock: "" }, { locale: "zh-CN" }).trim(), "ssh reset", "最近 1.8 s · 中位 2.1 s"]) expect(failTxt).toContain(s);

    const noDataTxt = collectText((await openSys({ ...remoteSnap, connectionStats: { lastRoundTripMs: null, medianRoundTripMs: null, lastOkAt: null, lastError: null, spawnsPerCall: null, platform: "linux", transport: "orca_subprocess" }, lastSuccessAt: null })).Panel());
    expect(noDataTxt).toContain("—");
    expect(noDataTxt).not.toContain("最近 ");

    const { layers: _omitted, ...baseNoLayers } = remoteSnap.policy;
    const localTree = (await openSys({
      ...remoteSnap, hostId: "local", cliVersion: "1.1.3", cliUpdateAvailable: false,
      policy: { ...baseNoLayers, source: "default", path: "policy/default.yaml" },
      connectionStats: { lastRoundTripMs: null, medianRoundTripMs: null, lastOkAt: null, lastError: null, spawnsPerCall: null, platform: "darwin" },
      modelCatalog: { count: 0, fetchedAt: null, warningCount: 0 }, lastSuccessAt: null,
    })).Panel();
    const localTxt = collectText(localTree);
    for (const s of ["本地 (darwin)", "本机", "无覆盖"]) expect(localTxt).toContain(s);
    expect(localTxt).not.toContain("最近 ");
    expect(localTxt).not.toContain("版本过旧");
    expect(findNodes(localTree, (n) => n.type === "Button" && collectText(n).includes("测速"))).toHaveLength(0);

    const hostApiTxt = collectText((await openSys({ ...remoteSnap, connectionStats: { ...remoteSnap.connectionStats!, transport: "host_api", spawnsPerCall: 0 } })).Panel());
    expect(hostApiTxt).toContain("进程内调用（0 进程/次）");

    const winCopied: string[] = [];
    const hWin = await openSys(
      { ...remoteSnap, connectionStats: { ...remoteSnap.connectionStats!, platform: "win32" } },
      { "diagnostics.copy": (p) => { winCopied.push(String((p as { text?: string })?.text ?? "")); return { ok: true }; } },
    );
    (findNodes(hWin.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "复制升级命令")[0]!.props["onPress"] as () => void)();
    await Promise.resolve();
    expect(winCopied[0]).toContain("npm install -g owlgate@1.1.3;");
    expect(winCopied[0]).toContain("& $g version");
    expect(winCopied[0]).toContain("rem owlgate-plugin-shim");
    expect(winCopied[0]).toContain('set `"PATH=$nd;%PATH%`"');
    expect(winCopied[0]).toContain('call `"$g`" %*');
    expect(winCopied[0]).toContain('$env:LOCALAPPDATA\\owlgate;$env:SystemRoot\\System32');
    expect(winCopied[0]).not.toMatch(/Remove-Item[^}]+owlgate\.cmd/i);
    expect(winCopied[0]).toContain('Move-Item -Force -LiteralPath $b -Destination $bk');
    expect(winCopied[0]).toContain('Move-Item -Force -LiteralPath $bk -Destination $b');
    expect(winCopied[0]).toContain("$global:LASTEXITCODE = 1");
  });

  it("executes System tab upgrade command preserving bundle-dependent shims (F3) and removing stale bundles for independent launchers (F7)", async () => {
    const okAt = Date.parse("2026-12-08T05:00:00.000Z");
    const remoteSnap: V1PanelSnapshot = {
      hostId: "env:Gcp",
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false, platform: "darwin" },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false, platform: "linux" },
      ],
      repos: [{ path: "/home/alice/work/owlgate", name: "owlgate" }],
      repoRoot: "/home/alice/work/owlgate",
      pluginVersion: "1.1.3", cliVersion: "1.0.0", cliMissing: false, cliUpdateAvailable: true,
      presence: "online", paused: false, pipelines: [],
      policy: {
        source: "repo", path: "/home/alice/work/owlgate/.owlgate/policy.yaml",
        layers: { global: "/home/alice/.config/owlgate/policy.yaml", repo: "/home/alice/work/owlgate/.owlgate/policy.yaml" },
        crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        oracleCandidates: [], reviewerCandidates: [], rules: [],
      },
      connectionStats: { lastRoundTripMs: 1_800, medianRoundTripMs: 2_100, lastOkAt: okAt, lastError: null, spawnsPerCall: 2, platform: "linux", transport: "orca_subprocess" },
      modelCatalog: { count: 4, fetchedAt: okAt, warningCount: 1 },
      lastSuccessAt: "2026-12-08T05:00:00.000Z", refreshedAt: "2026-12-08T05:00:00.000Z",
    };
    const grabUpgradeCmd = async (platform: "linux" | "win32"): Promise<string> => {
      const copied: string[] = [];
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: remoteSnap.hostId, workspaceId: "ws", repoRoot: remoteSnap.repoRoot }),
          "v1.snapshot": () => ({ ...remoteSnap, connectionStats: { ...remoteSnap.connectionStats!, platform } }),
          "diagnostics.list": () => ({ entries: [], reportText: "" }),
          "diagnostics.copy": (p) => { copied.push(String((p as { text?: string })?.text ?? "")); return { ok: true }; },
        },
        { initialStorage: { activeHost: remoteSnap.hostId } },
      );
      h.setup({ subscriptions: [] });
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      selectMainTab(h.Panel(), "settings");
      await Promise.resolve();
      pickTab(h.Panel(), "system");
      await Promise.resolve(); await Promise.resolve();
      (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "复制升级命令")[0]!.props["onPress"] as () => void)();
      await Promise.resolve();
      return copied[0] ?? "";
    };

    const runPairedVersionProbe = (env: NodeJS.ProcessEnv): string => {
      const probeCmd = buildPairedEnvCommand(["version"], false);
      const res = spawnSync("/bin/sh", ["-c", probeCmd], { env, encoding: "utf8", timeout: 20_000 });
      expect(res.status, res.stderr).toBe(0);
      const extracted = extractMarkedCliJson(res.stdout.split(/\r?\n/));
      expect(extracted.ok, res.stdout).toBe(true);
      if (!extracted.ok) return "";
      const parsed = JSON.parse(extracted.jsonText) as { ok?: boolean; data?: { version?: string } };
      expect(parsed.ok).toBe(true);
      return parsed.data?.version ?? "";
    };

    if (process.platform !== "win32") {
      const posixUpgradeCmd = await grabUpgradeCmd("linux");
      const f3Dir = mkdtempSync(join(tmpdir(), "owlgate-f3-f7-posix-"));
      try {
        const fakeNpmPrefix = join(f3Dir, "npm-global");
        const fakeNpmBin = join(fakeNpmPrefix, "bin");
        const fakeTools = join(f3Dir, "fake-tools");
        mkdirSync(fakeNpmBin, { recursive: true });
        mkdirSync(fakeTools, { recursive: true });

        const fakeGlobalCli = join(fakeNpmBin, "owlgate");
        writeFileSync(
          fakeGlobalCli,
          `#!/bin/sh\nfor a in "$@"; do if [ "$a" = "--json" ]; then echo '{"ok":true,"data":{"version":"1.1.3"}}'; exit 0; fi; done\necho 1.1.3\n`,
          "utf8",
        );
        chmodSync(fakeGlobalCli, 0o755);
        const fakeNpm = join(fakeTools, "npm");
        writeFileSync(fakeNpm, `#!/bin/sh\nif [ "$1" = "prefix" ]; then echo "${fakeNpmPrefix}"; exit 0; fi\nexit 0\n`, "utf8");
        chmodSync(fakeNpm, 0o755);

        const depHome = join(f3Dir, "home-dep");
        const depBin = join(depHome, ".local", "bin");
        const depShareBin = join(depHome, ".local", "share", "owlgate", "bin");
        mkdirSync(depBin, { recursive: true });
        mkdirSync(depShareBin, { recursive: true });
        writeFileSync(join(depShareBin, "owlgate.bundle.mjs"), `console.log(JSON.stringify({ ok: true, data: { version: "1.11.0" } }));\n`, "utf8");
        writeFileSync(
          join(depShareBin, "owlgate.mjs"),
          `#!/usr/bin/env node\nimport { existsSync } from 'node:fs';\nimport { join } from 'node:path';\nif (!existsSync(join(import.meta.dirname, 'owlgate.bundle.mjs'))) { console.error('Missing bundle'); process.exit(1); }\nconsole.log('1.11.0');\n`,
          "utf8",
        );
        const unmarkedShim = join(depBin, "owlgate");
        writeFileSync(unmarkedShim, `#!/bin/sh\nexec "${process.execPath}" "$HOME/.local/share/owlgate/bin/owlgate.mjs" "$@"\n`, "utf8");
        chmodSync(unmarkedShim, 0o755);

        execFileSync("/bin/sh", ["-c", posixUpgradeCmd], {
          env: { ...process.env, HOME: depHome, PATH: `${fakeTools}:${process.env["PATH"] ?? ""}` },
          encoding: "utf8",
        });
        expect(existsSync(join(depShareBin, "owlgate.bundle.mjs"))).toBe(true);
        expect(execFileSync(unmarkedShim, ["version"], { env: { ...process.env, HOME: depHome }, encoding: "utf8" }).trim()).toBe("1.11.0");

        const linkHome = join(f3Dir, "home-link");
        const linkBin = join(linkHome, ".local", "bin");
        const linkShareBin = join(linkHome, ".local", "share", "owlgate", "bin");
        mkdirSync(linkBin, { recursive: true });
        mkdirSync(linkShareBin, { recursive: true });
        writeFileSync(join(linkShareBin, "owlgate.bundle.mjs"), `console.log(JSON.stringify({ ok: true, data: { version: "1.0.0" } }));\n`, "utf8");
        symlinkSync(fakeGlobalCli, join(linkBin, "owlgate"));

        const linkEnv = { ...process.env, HOME: linkHome, PATH: `${fakeTools}:${process.env["PATH"] ?? ""}` };
        expect(runPairedVersionProbe(linkEnv)).toBe("1.0.0");

        execFileSync("/bin/sh", ["-c", posixUpgradeCmd], { env: linkEnv, encoding: "utf8" });
        expect(existsSync(join(linkShareBin, "owlgate.bundle.mjs"))).toBe(false);
        expect(lstatSync(join(linkBin, "owlgate")).isSymbolicLink()).toBe(true);
        expect(runPairedVersionProbe(linkEnv)).toBe("1.1.3");
      } finally {
        rmSync(f3Dir, { recursive: true, force: true });
      }
    } else {
      const winUpgradeCmd = await grabUpgradeCmd("win32");
      const winProbeCmd = buildPairedEnvCommand(["version"], true);
      const f7WinDir = mkdtempSync(join(tmpdir(), "owlgate-f3-f7-win-"));
      try {
        const fakeNpmPrefix = join(f7WinDir, "npm-global");
        const fakeTools = join(f7WinDir, "fake-tools");
        mkdirSync(fakeNpmPrefix, { recursive: true });
        mkdirSync(fakeTools, { recursive: true });
        const fakeGlobalCmd = join(fakeNpmPrefix, "owlgate.cmd");
        writeFileSync(
          fakeGlobalCmd,
          `@echo off\r\n"${process.execPath}" -e "const j=process.argv.includes('--json');console.log(j?JSON.stringify({ok:true,data:{version:'1.1.3'}}):'1.1.3')" %*\r\n`,
          "utf8",
        );
        writeFileSync(
          join(fakeTools, "npm.cmd"),
          `@echo off\r\nif "%1"=="prefix" (echo ${fakeNpmPrefix}& exit /b 0)\r\nexit /b 0\r\n`,
          "utf8",
        );

        const depAppData = join(f7WinDir, "appdata-dep");
        const depOg = join(depAppData, "owlgate");
        const depBin = join(depOg, "bin");
        mkdirSync(depBin, { recursive: true });
        writeFileSync(join(depBin, "owlgate.bundle.mjs"), `console.log(JSON.stringify({ ok: true, data: { version: "1.11.0" } }));\n`, "utf8");
        writeFileSync(
          join(depBin, "owlgate.mjs"),
          `import { existsSync } from 'node:fs'; import { join } from 'node:path'; if (!existsSync(join(import.meta.dirname, 'owlgate.bundle.mjs'))) { process.exit(1); } console.log('1.11.0');\n`,
          "utf8",
        );
        const depLauncher = join(depOg, "owlgate.cmd");
        writeFileSync(depLauncher, `@echo off\r\n"${process.execPath}" "${join(depBin, "owlgate.mjs")}" %*\r\n`, "utf8");

        const fwdAppData = join(f7WinDir, "appdata-fwd");
        const fwdOg = join(fwdAppData, "owlgate");
        const fwdBin = join(fwdOg, "bin");
        mkdirSync(fwdBin, { recursive: true });
        writeFileSync(join(fwdBin, "owlgate.bundle.mjs"), `console.log(JSON.stringify({ ok: true, data: { version: "1.0.0" } }));\n`, "utf8");
        writeFileSync(join(fwdOg, "owlgate.cmd"), `@echo off\r\ncall "${fakeGlobalCmd}" %*\r\n`, "utf8");

        const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;
        const resetStepState =
          "$env:PATH = $basePath; $LASTEXITCODE = 0; $script:_ogP = $null; $script:_ogN = $null; " +
          "Remove-Variable p,g,n,nd,s,b,i,owned,t,ok,sp,bk -ErrorAction SilentlyContinue";
        const winBatchScript = [
          "$ErrorActionPreference = 'Continue'",
          "$basePath = $env:PATH",
          `$env:LOCALAPPDATA = ${psQuote(depAppData)}`,
          resetStepState,
          winUpgradeCmd,
          "Write-Output '@@SPLIT-BEFORE@@'",
          `$env:LOCALAPPDATA = ${psQuote(fwdAppData)}`,
          resetStepState,
          `& { ${winProbeCmd} }`,
          "Write-Output '@@SPLIT-UPGRADE@@'",
          `$env:LOCALAPPDATA = ${psQuote(fwdAppData)}`,
          resetStepState,
          winUpgradeCmd,
          "Write-Output '@@SPLIT-AFTER@@'",
          `$env:LOCALAPPDATA = ${psQuote(fwdAppData)}`,
          resetStepState,
          `& { ${winProbeCmd} }`,
          "exit 0",
        ].join("\r\n");
        const existingPath = Object.entries(process.env).find(([k]) => k.toLowerCase() === "path")?.[1] ?? "";
        const mergedPath = `${fakeTools};${existingPath}`;
        const cleanEnv: NodeJS.ProcessEnv = {
          ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "path")),
          PATH: mergedPath,
        };
        let psLaunchCount = 0;
        const launchPowerShellOnce = (scriptText: string) => {
          psLaunchCount += 1;
          const encoded = Buffer.from(scriptText, "utf16le").toString("base64");
          return spawnSync(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
            { env: cleanEnv, encoding: "utf8", timeout: 25_000 },
          );
        };
        const winRun = launchPowerShellOnce(winBatchScript);
        expect(psLaunchCount).toBe(1);
        expect(winRun.status, `${winRun.stderr}\n${winRun.stdout}`).toBe(0);
        expect(existsSync(join(depBin, "owlgate.bundle.mjs")), `${winRun.stderr}\n${winRun.stdout}`).toBe(true);
        expect(existsSync(join(fwdBin, "owlgate.bundle.mjs")), `${winRun.stderr}\n${winRun.stdout}`).toBe(false);

        const sections = winRun.stdout.split(/@@SPLIT-(?:BEFORE|UPGRADE|AFTER)@@/);
        const beforeExt = extractMarkedCliJson((sections[1] ?? "").split(/\r?\n/));
        expect(beforeExt.ok, sections[1]).toBe(true);
        if (beforeExt.ok) {
          expect((JSON.parse(beforeExt.jsonText) as { data?: { version?: string } }).data?.version).toBe("1.0.0");
        }
        const afterExt = extractMarkedCliJson((sections[3] ?? "").split(/\r?\n/));
        expect(afterExt.ok, sections[3]).toBe(true);
        if (afterExt.ok) {
          expect((JSON.parse(afterExt.jsonText) as { data?: { version?: string } }).data?.version).toBe("1.1.3");
        }
      } finally {
        rmSync(f7WinDir, { recursive: true, force: true });
      }
    }
  }, 30_000);

  it("supports Settings scope grouping, dirty guard, candidate cards, inheritance actions, and POLICY_CONFLICT reload", async () => {
    const unsetCalls: unknown[] = [];
    const promoteCalls: unknown[] = [];
    const saveCalls: unknown[] = [];
    const globalPol = {
      source: "global" as const, path: "/home/dev/.config/owlgate/policy.yaml", crossFamily: { reviewer: "prefer_cross" as const, oracle: "any" as const },
      fieldSources: { "cross_family.reviewer": "global" as const, "cross_family.oracle": "global" as const, "roles.reviewer": "global" as const, "roles.oracle": "global" as const, "review.max_rounds": "global" as const },
      hashes: { global: "hash-g1", repo: null },
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "claude", model: "missing-model", effort: "high" }, { agent: "codex", model: "gpt-6.2-astra", effort: "high", enabled: false }],
      rules: [{ index: 0, when: "default", then: "review", title: "其余代码改动（兜底）", actionLabel: "标准审查", actionTone: "success" as const }],
    };
    const repoPol = {
      ...globalPol, source: "repo" as const, path: "/repo-ov/.owlgate/policy.yaml",
      crossFamily: { reviewer: "require_cross" as const, oracle: "any" as const },
      fieldSources: { ...globalPol.fieldSources, "cross_family.reviewer": "repo" as const },
      hashes: { global: "hash-g1", repo: "hash-r1" },
    };
    const snap: V1PanelSnapshot = {
      hostId: "local", hosts: [{ hostId: "local", label: "本地", kind: "local", reachable: true, stale: false }],
      repos: [{ path: "/repo-plain", name: "plain", hasOverride: false }, { path: "/repo-ov", name: "overridden", hasOverride: true }],
      repoRoot: "/repo-ov", pluginVersion: "1.1.3", cliVersion: "1.1.3", cliMissing: false, cliUpdateAvailable: false,
      localCliPath: "/bin/owlgate", connection: "本机 CLI", presence: "online", paused: false,
      pipelines: rowsToPipelines([{ caseId: "r1", repo: "x", branch: "main", worktreePath: "/repo-ov", status: "pass", verdictLabel: "PASS", round: 1, arbitrated: false, sameFamily: false, userSkipped: false, modelLabel: "codex/gpt-6.2-astra", agent: "codex", totalTokens: 1000, running: false, sessionId: null, terminalHandle: null, startedAt: "2026-12-08T00:00:00Z", updatedAt: "2026-12-08T00:00:00Z" }]),
      policy: globalPol, refreshedAt: "2026-12-08T00:00:00Z",
    };
    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo-ov" }),
      "v1.snapshot": () => snap,
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [{ id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high"] }] }),
      "v1.config.show": (p) => {
        const req = p as { scope?: string };
        return { ok: true, scope: req.scope ?? "global", policy: req.scope === "repo" ? repoPol : globalPol };
      },
      "v1.config.save": (p) => {
        saveCalls.push(p);
        return { ok: false, conflict: true, error: "文件已被其他地方修改，已重新读取", policy: { ...repoPol, crossFamily: { reviewer: "any" as const, oracle: "any" as const }, hashes: { global: "hash-g1", repo: "hash-r2" } } };
      },
      "v1.config.unset": (p) => {
        unsetCalls.push(p);
        return {
          ok: true,
          message: "已恢复继承全局设置",
          policy: { ...repoPol, fieldSources: { ...repoPol.fieldSources, "cross_family.reviewer": "global" as const } },
        };
      },
      "v1.config.promote": (p) => {
        promoteCalls.push(p);
        return {
          ok: true,
          message: "已设为全局默认并清理仓库覆盖",
          policy: { ...repoPol, fieldSources: { ...repoPol.fieldSources, "cross_family.reviewer": "global" as const } },
        };
      },
    });
    h.setup({ subscriptions: [] });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    selectMainTab(h.Panel(), "settings");
    await Promise.resolve(); await Promise.resolve();

    const tree1 = h.Panel();
    const txt1 = collectText(tree1);
    expect(txt1).toContain("本仓库 overridden");
    expect(txt1).toContain("全局默认");
    expect(txt1).toContain("当前主机未安装");
    expect(txt1).not.toContain("已停用");
    expect(txt1).not.toContain("上次使用：");
    expect(findNodes(tree1, (n) => n.type === "Switch" && String(n.props["label"] ?? "").includes("启用"))).toHaveLength(0);
    const upBtns = findNodes(tree1, (n) => n.type === "IconButton" && n.props["icon"] === "collapse" && String(n.props["label"] ?? "").includes("上移"));
    const downBtns = findNodes(tree1, (n) => n.type === "IconButton" && n.props["icon"] === "expand" && String(n.props["label"] ?? "").includes("下移"));
    const delBtns = findNodes(tree1, (n) => n.type === "IconButton" && n.props["icon"] === "delete" && String(n.props["label"] ?? "").includes("删除"));
    expect(upBtns.length).toBeGreaterThanOrEqual(2);
    expect(downBtns.length).toBeGreaterThanOrEqual(2);
    expect(delBtns.length).toBeGreaterThanOrEqual(2);
    expect(delBtns.every((b) => b.props["tone"] !== "danger")).toBe(true);

    const oracleCrossSel = findNodes(tree1, (n) => n.type === "Select" && n.props["label"] === "Oracle 跨家族策略")[0]!;
    (oracleCrossSel.props["onChange"] as (v: string) => void)("require_cross");
    selectSettingsScope(h.Panel(), "repo");
    expect(collectText(h.Panel())).toContain("放弃修改？");
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "放弃修改")[0]!.props["onPress"] as () => void)();
    await Promise.resolve(); await Promise.resolve();

    const repoTree = h.Panel();
    const repoTxt = collectText(repoTree);
    expect(repoTxt).toContain("仓库覆盖");
    expect(repoTxt).toContain("继承全局");
    await (findNodes(repoTree, (n) => n.type === "Button" && collectText(n).includes("仓库覆盖"))[0]!.props["onPress"] as () => Promise<void>)();
    expect(unsetCalls[0]).toEqual(expect.objectContaining({ scope: "repo", repoRoot: "/repo-ov", expectHash: "hash-r1" }));

    selectSettingsScope(h.Panel(), "__global__");
    await Promise.resolve();
    selectSettingsScope(h.Panel(), "repo");
    await Promise.resolve(); await Promise.resolve();
    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("any");
    await (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect(saveCalls[0]).toEqual(expect.objectContaining({ scope: "repo", repoRoot: "/repo-ov", expectHash: "hash-r1", patch: { cross_family: { reviewer: "any" } } }));
    expect(collectText(h.Panel())).toContain("文件已被其他地方修改，已重新读取");

    const noHashCalls: Record<string, unknown>[] = [];
    let releaseSave!: () => void;
    const { hashes: _dropHashes, ...polWithoutHashes } = globalPol;
    const hRace = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo-ov" }),
      "v1.snapshot": () => ({ ...snap, policy: polWithoutHashes }),
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
      "v1.config.show": (p) => ({ ok: true, scope: (p as { scope?: string }).scope ?? "global", policy: (p as { scope?: string }).scope === "repo" ? { ...repoPol, crossFamily: { reviewer: "any" as const, oracle: "any" as const } } : polWithoutHashes }),
      "v1.config.save": (p) => {
        noHashCalls.push(p as Record<string, unknown>);
        return new Promise((resolve) => {
          releaseSave = () => resolve({ ok: true, message: "ok", policy: { ...polWithoutHashes, crossFamily: { reviewer: "any" as const, oracle: "any" as const } } });
        });
      },
    });
    hRace.setup({ subscriptions: [] });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    selectMainTab(hRace.Panel(), "settings");
    await Promise.resolve(); await Promise.resolve();
    (findNodes(hRace.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("any");
    const saveP = (findNodes(hRace.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect("expectHash" in noHashCalls[0]!).toBe(false);
    selectSettingsScope(hRace.Panel(), "repo");
    await Promise.resolve(); await Promise.resolve();
    (findNodes(hRace.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("require_cross");
    releaseSave();
    await saveP;
    await Promise.resolve(); await Promise.resolve();
    const afterRaceSel = findNodes(hRace.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
    expect(afterRaceSel.props["value"]).toBe("require_cross");

    const hGuard = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo-ov" }),
      "v1.snapshot": () => ({ ...snap, policy: repoPol }),
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [], warnings: ["claude: timeout"], error: "claude: timeout" }),
      "v1.config.show": (p) => (p as { scope?: string }).scope === "repo" ? new Promise(() => {}) : { ok: true, scope: "global", policy: globalPol },
    });
    hGuard.setup({ subscriptions: [] });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    selectMainTab(hGuard.Panel(), "settings");
    await Promise.resolve(); await Promise.resolve();
    expect(collectText(hGuard.Panel())).toContain("模型目录暂不可用");
    (findNodes(hGuard.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("any");
    selectMainTab(hGuard.Panel(), "reviewer");
    selectMainTab(hGuard.Panel(), "settings");
    await Promise.resolve(); await Promise.resolve();
    expect(findNodes(hGuard.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["value"]).toBe("any");
    selectSettingsScope(hGuard.Panel(), "repo");
    (findNodes(hGuard.Panel(), (n) => n.type === "Button" && collectText(n) === "放弃修改")[0]!.props["onPress"] as () => void)();
    expect(findNodes(hGuard.Panel(), (n) => n.type === "Select" && n.props["label"] === "Oracle 跨家族策略")[0]!.props["disabled"]).toBe(true);
    const hF2 = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo-ov" }),
      "v1.snapshot": () => ({ ...snap, policy: repoPol }),
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
      "v1.config.show": (p) => ({ ok: true, scope: (p as { scope?: string }).scope ?? "global", policy: (p as { scope?: string }).scope === "repo" ? repoPol : globalPol }),
    });
    hF2.setup({ subscriptions: [] });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    selectMainTab(hF2.Panel(), "settings");
    await Promise.resolve(); await Promise.resolve();
    selectSettingsScope(hF2.Panel(), "repo");
    await Promise.resolve(); await Promise.resolve();
    (findNodes(hF2.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("any");
    expect(findNodes(hF2.Panel(), (n) => n.type === "Button" && collectText(n) === "清除覆盖")[0]!.props["disabled"]).toBe(true);
    expect(findNodes(hF2.Panel(), (n) => n.type === "Button" && collectText(n).includes("仓库覆盖"))[0]!.props["disabled"]).toBe(true);
    void promoteCalls;
  });

  it("consumes snapshot.globalPolicy on switchHost with zero redundant v1.config.show RPCs, runs snapshot before loadModels, and restores cached models without flashing empty", async () => {
    const callOrder: string[] = [];
    let configShowCalls = 0;
    const globalPolLocal = {
      source: "global" as const, path: "/Users/me/.config/owlgate/policy.yaml", crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      hashes: { global: "h-loc", repo: null },
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    };
    const globalPolGcp = {
      ...globalPolLocal,
      path: "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: "require_cross" as const, oracle: "prefer_cross" as const },
      hashes: { global: "h-gcp", repo: null },
    };
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false, platform: "darwin" },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false, platform: "linux" },
    ];
    const localSnap: V1PanelSnapshot = {
      hostId: "local", hosts, repos: [{ path: "/repo", name: "repo" }], repoRoot: "/repo",
      pluginVersion: "1.7.0", cliVersion: "1.7.0", cliMissing: false, cliUpdateAvailable: false,
      presence: "online", paused: false, pipelines: [],
      policy: globalPolLocal, globalPolicy: globalPolLocal, refreshedAt: "2026-12-08T10:00:00Z",
    };
    const gcpSnap: V1PanelSnapshot = {
      hostId: "env:Gcp", hosts, repos: [{ path: "/home/dev/owlgate", name: "owlgate" }], repoRoot: "/home/dev/owlgate",
      pluginVersion: "1.7.0", cliVersion: "1.7.0", cliMissing: false, cliUpdateAvailable: false,
      presence: "online", paused: false, pipelines: [],
      policy: globalPolGcp, globalPolicy: globalPolGcp,
      connectionStats: { lastRoundTripMs: 420, medianRoundTripMs: 510, lastOkAt: Date.parse("2026-12-08T10:00:00Z"), lastError: null, spawnsPerCall: 0, platform: "linux", transport: "host_api" },
      refreshedAt: "2026-12-08T10:00:00Z",
    };
    const gcpModels = [{ id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high" as const] }];

    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo" }),
      "v1.snapshot": (p) => {
        const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
        if (req.cachedOnly) {
          callOrder.push(`snapshot:cached:${req.hostId}`);
          return req.hostId === "env:Gcp" ? gcpSnap : localSnap;
        }
        callOrder.push(`snapshot:live:${req.hostId}`);
        return req.hostId === "env:Gcp" ? gcpSnap : localSnap;
      },
      "v1.models.list": (p) => {
        const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
        if (req.cachedOnly) {
          callOrder.push(`models:cached:${req.hostId}`);
          return { ok: true, hostId: req.hostId ?? "local", models: req.hostId === "env:Gcp" ? gcpModels : [], cached: req.hostId === "env:Gcp" };
        }
        callOrder.push(`models:live:${req.hostId}`);
        return { ok: true, hostId: req.hostId ?? "local", models: req.hostId === "env:Gcp" ? gcpModels : [] };
      },
      "v1.config.show": () => {
        configShowCalls += 1;
        return { ok: true, scope: "global", policy: globalPolGcp };
      },
    });
    h.setup({ subscriptions: [] });
    await flushMicrotasks();

    selectMainTab(h.Panel(), "settings");
    await Promise.resolve(); await Promise.resolve();
    expect(configShowCalls).toBe(0);

    callOrder.length = 0;
    pickHost(h.Panel, "env:Gcp");
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(configShowCalls).toBe(0);
    expect(callOrder.indexOf("snapshot:live:env:Gcp")).toBeGreaterThanOrEqual(0);
    expect(callOrder.indexOf("models:live:env:Gcp")).toBeGreaterThan(callOrder.indexOf("snapshot:live:env:Gcp"));
    const revCrossSel = findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
    expect(revCrossSel.props["value"]).toBe("require_cross");

    pickTab(h.Panel(), "system");
    await Promise.resolve(); await Promise.resolve();
    expect(collectText(h.Panel())).toContain("进程内调用（0 进程/次）");

    let offlineConfigShowCalls = 0;
    const hOff = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo" }),
      "v1.snapshot": (p) => {
        const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
        if (req.hostId === "env:Gcp" && req.cachedOnly) return gcpSnap;
        if (req.hostId === "env:Gcp") throw new Error("network unreachable");
        return localSnap;
      },
      "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: gcpModels, cached: true }),
      "v1.config.show": () => {
        offlineConfigShowCalls += 1;
        return { ok: false, scope: "global", policy: globalPolGcp, error: "unreachable" };
      },
    });
    hOff.setup({ subscriptions: [] });
    await flushMicrotasks();
    selectMainTab(hOff.Panel(), "settings");
    await Promise.resolve();
    pickHost(hOff.Panel, "env:Gcp");
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(offlineConfigShowCalls).toBe(0);
    const offSel = findNodes(hOff.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
    expect(offSel.props["value"]).toBe("require_cross");

    let resolveInitLive: ((s: V1PanelSnapshot) => void) | null = null;
    const hInit = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-gcp", repoRoot: "/home/dev/owlgate" }),
        "v1.snapshot": (p) => {
          const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
          if (req.cachedOnly) return gcpSnap;
          return new Promise<V1PanelSnapshot>((r) => { resolveInitLive = r; });
        },
      },
      { initialStorage: { followWorkspace: true } },
    );
    hInit.setup({ subscriptions: [] });
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(findNodes(hInit.Panel(), (n) => n.type === "Spinner")).toHaveLength(0);
    expect(collectText(hInit.Panel())).not.toContain("连接中…");
    expect(collectText(hInit.Panel())).toContain("同步中");
    resolveInitLive!(gcpSnap);
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    expect(collectText(hInit.Panel())).toContain("正常");
  });

  it("targets roles.<role> and cross_family.<role> independently for restore/promote on local and paired hosts (F1 regression)", async () => {
    for (const hostId of ["local", "env:Gcp"] as const) {
      const unsetPayloads: Array<{ readonly keys: readonly string[]; readonly hostId: string }> = [];
      const promotePayloads: Array<{ readonly keys: readonly string[]; readonly hostId: string }> = [];
      const bothOverriddenPol = {
        source: "repo" as const,
        path: "/repo-ov/.owlgate/policy.yaml",
        crossFamily: { reviewer: "require_cross" as const, oracle: "require_cross" as const },
        fieldSources: {
          "roles.reviewer": "repo" as const,
          "cross_family.reviewer": "repo" as const,
          "roles.oracle": "repo" as const,
          "cross_family.oracle": "repo" as const,
        },
        hashes: { global: "hash-g1", repo: "hash-r1" },
        review: {
          arbitrate_after: 3,
          max_rounds: 6,
          rotate_after_rounds: 3,
          rotate_after_tokens: 400_000,
          timeout_minutes: 30,
        },
        oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
        reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        rules: [],
      };
      const snap: V1PanelSnapshot = {
        hostId,
        hosts: [
          { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
          { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
        ],
        repos: [{ path: "/repo-ov", name: "overridden", hasOverride: true }],
        repoRoot: "/repo-ov",
        pluginVersion: "1.7.0",
        cliVersion: "1.7.0",
        cliMissing: false,
        cliUpdateAvailable: false,
        presence: "online",
        paused: false,
        pipelines: [],
        policy: bothOverriddenPol,
        refreshedAt: "2026-12-08T00:00:00Z",
      };
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId, workspaceId: "ws", repoRoot: "/repo-ov" }),
          "v1.snapshot": () => snap,
          "v1.models.list": () => ({ ok: true, hostId, models: [] }),
          "v1.config.show": () => ({ ok: true, scope: "repo", policy: bothOverriddenPol }),
          "v1.config.unset": (p) => {
            const req = p as { hostId: string; keys: readonly string[] };
            unsetPayloads.push({ hostId: req.hostId, keys: req.keys });
            return { ok: true, message: "已恢复继承全局设置", policy: bothOverriddenPol };
          },
          "v1.config.promote": (p) => {
            const req = p as { hostId: string; keys: readonly string[] };
            promotePayloads.push({ hostId: req.hostId, keys: req.keys });
            return { ok: true, message: "已设为全局默认并清理仓库覆盖", policy: bothOverriddenPol };
          },
        },
        { initialStorage: { activeHost: hostId } },
      );
      h.setup({ subscriptions: [] });
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      selectMainTab(h.Panel(), "settings");
      await Promise.resolve(); await Promise.resolve();
      selectSettingsScope(h.Panel(), "repo");
      await Promise.resolve(); await Promise.resolve();

      const tree = h.Panel();
      const restoreBtns = findNodes(tree, (n) => n.type === "Button" && collectText(n).includes("仓库覆盖"));
      expect(restoreBtns).toHaveLength(2);
      for (const btn of restoreBtns) await (btn.props["onPress"] as () => Promise<void>)();

      expect(unsetPayloads).toEqual([
        { hostId, keys: ["roles.reviewer", "cross_family.reviewer"] },
        { hostId, keys: ["roles.oracle", "cross_family.oracle"] },
      ]);
      void promotePayloads;
    }

    const base = mkdtempSync(join(tmpdir(), "owlgate-f1-disk-"));
    try {
      const globalPath = join(base, "global-policy.yaml");
      const repoRoot = join(base, "repo");
      mkdirSync(join(repoRoot, ".owlgate"), { recursive: true });
      const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPath };
      writeFileSync(
        globalPath,
        [
          "version: 1",
          "cross_family:",
          "  reviewer: any",
          "roles:",
          "  reviewer:",
          "    - agent: claude",
          "      model: claude-opus-5-5",
          "      effort: high",
          "",
        ].join("\n"),
        "utf8",
      );
      const repoYaml = [
        "version: 1",
        "cross_family:",
        "  reviewer: require_cross",
        "roles:",
        "  reviewer:",
        "    - agent: codex",
        "      model: gpt-6.2-astra",
        "      effort: high",
        "",
      ].join("\n");
      const repoPolicyPath = join(repoRoot, ".owlgate", "policy.yaml");
      writeFileSync(repoPolicyPath, repoYaml, "utf8");

      const unsetRes = unsetPolicyKeys({ repoRoot, scope: "repo", keys: ["roles.reviewer"], env });
      expect(unsetRes.ok).toBe(true);
      const afterUnset = loadPolicy(repoRoot, { env });
      expect(afterUnset.ok).toBe(true);
      if (afterUnset.ok) {
        expect(afterUnset.policy.cross_family?.reviewer).toBe("require_cross");
        expect(afterUnset.fieldSources["cross_family.reviewer"]).toBe("repo");
        expect(afterUnset.fieldSources["roles.reviewer"]).toBe("global");
      }

      writeFileSync(repoPolicyPath, repoYaml, "utf8");
      const promoteRes = promotePolicyKeys({ repoRoot, keys: ["roles.reviewer"], env });
      expect(promoteRes.ok).toBe(true);
      const globalRaw = readFileSync(globalPath, "utf8");
      expect(globalRaw).toContain("gpt-6.2-astra");
      expect(globalRaw).toContain("reviewer: any");
      expect(globalRaw).not.toContain("require_cross");
      const afterPromote = loadPolicy(repoRoot, { env });
      expect(afterPromote.ok).toBe(true);
      if (afterPromote.ok) {
        expect(afterPromote.policy.cross_family?.reviewer).toBe("require_cross");
        expect(afterPromote.fieldSources["cross_family.reviewer"]).toBe("repo");
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("keeps dirty draft baseline and expectHash pinned across pushed snapshots, refreshes, and scoped reloads on local and paired hosts while clean drafts accept H2 (F1 regression)", async () => {
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false, platform: "darwin" },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false, platform: "linux" },
    ];
    const makeGlobalPol = (
      hash: string,
      maxRounds: number,
      reviewerFamily: "prefer_cross" | "require_cross" | "any" = "prefer_cross",
    ) => ({
      source: "global" as const,
      path: "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: reviewerFamily, oracle: "prefer_cross" as const },
      hashes: { global: hash, repo: null },
      review: {
        arbitrate_after: 3,
        max_rounds: maxRounds,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    });
    const makeSnap = (
      hostId: string,
      pol: ReturnType<typeof makeGlobalPol>,
      opts: { readonly includeGlobalPolicy?: boolean } = {},
    ): V1PanelSnapshot => ({
      hostId,
      hosts,
      repos: [{ path: "/repo", name: "repo" }],
      repoRoot: "/repo",
      pluginVersion: "1.7.1",
      cliVersion: "1.7.1",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [],
      policy: pol,
      ...(opts.includeGlobalPolicy === false ? {} : { globalPolicy: pol }),
      refreshedAt: "2026-12-08T10:00:00Z",
    });

    type UpdateMode = "push" | "refresh" | "scopedReload";
    for (const hostId of ["local", "env:Gcp"] as const) {
      for (const mode of ["push", "refresh", "scopedReload"] as readonly UpdateMode[]) {
        const polH1 = makeGlobalPol("H1", 6);
        const polH2 = makeGlobalPol("H2", 8);
        let serverPol = polH1;
        const includeGlobalPolicy = mode !== "scopedReload";
        const savedPayloads: Array<{ expectHash?: string; patch?: Record<string, unknown> }> = [];

        const h = loadV1PanelHarness(
          {
            "v1.workspaceHost": () => ({ hostId, workspaceId: "ws-1", repoRoot: "/repo" }),
            "v1.snapshot": (p) => {
              const req = (p ?? {}) as { cachedOnly?: boolean };
              if (req.cachedOnly) return null;
              return makeSnap(hostId, serverPol, { includeGlobalPolicy });
            },
            "v1.models.list": () => ({ ok: true, hostId, models: [] }),
            "v1.config.show": () => ({ ok: true, scope: "global", policy: serverPol }),
            "v1.config.save": (p) => {
              const req = p as { expectHash?: string; patch?: Record<string, unknown> };
              savedPayloads.push(req);
              if (req.expectHash !== serverPol.hashes.global) {
                return {
                  ok: false,
                  conflict: true,
                  error: "POLICY_CONFLICT",
                  policy: serverPol,
                  snapshot: makeSnap(hostId, serverPol, { includeGlobalPolicy }),
                };
              }
              return {
                ok: true,
                policy: serverPol,
                snapshot: makeSnap(hostId, serverPol, { includeGlobalPolicy }),
              };
            },
          },
          { initialStorage: { activeHost: hostId } },
        );
        h.setup({ subscriptions: [] });
        for (let i = 0; i < 6; i += 1) await Promise.resolve();

        selectMainTab(h.Panel(), "settings");
        for (let i = 0; i < 6; i += 1) await Promise.resolve();

        (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("require_cross");

        serverPol = polH2;
        if (mode === "push") {
          h.emit("v1.snapshot.updated", makeSnap(hostId, polH2, { includeGlobalPolicy }));
        } else if (mode === "refresh") {
          (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "refresh")[0]!.props["onPress"] as () => void)();
        } else {
          (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "refresh")[0]!.props["onPress"] as () => void)();
        }
        for (let i = 0; i < 8; i += 1) await Promise.resolve();

        (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
        for (let i = 0; i < 8; i += 1) await Promise.resolve();

        expect(savedPayloads).toHaveLength(1);
        expect(savedPayloads[0]?.expectHash).toBe("H1");
        expect(savedPayloads[0]?.patch).toEqual({ cross_family: { reviewer: "require_cross" } });
        const maxRoundsInput = findNodes(h.Panel(), (n) => n.type === "Input" && String(n.props["label"]).includes("轮数上限"))[0]!;
        expect(maxRoundsInput.props["value"]).toBe("8");
        expect(collectText(h.Panel())).toContain("POLICY_CONFLICT");

        const polH3 = makeGlobalPol("H3", 10);
        serverPol = polH3;
        if (mode === "push") {
          h.emit("v1.snapshot.updated", makeSnap(hostId, polH3, { includeGlobalPolicy }));
        } else {
          (findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["icon"] === "refresh")[0]!.props["onPress"] as () => void)();
        }
        for (let i = 0; i < 8; i += 1) await Promise.resolve();

        const cleanMaxRounds = findNodes(h.Panel(), (n) => n.type === "Input" && String(n.props["label"]).includes("轮数上限"))[0]!;
        expect(cleanMaxRounds.props["value"]).toBe("10");

        (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("require_cross");
        (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
        for (let i = 0; i < 8; i += 1) await Promise.resolve();

        expect(savedPayloads).toHaveLength(2);
        expect(savedPayloads[1]?.expectHash).toBe("H3");
        expect(savedPayloads[1]?.patch).toEqual({ cross_family: { reviewer: "require_cross" } });
      }
    }

    const polH1 = makeGlobalPol("H1", 6);
    const polH2 = makeGlobalPol("H2", 8);
    const hDiscard = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo" }),
      "v1.snapshot": (p) => ((p as { cachedOnly?: boolean } | undefined)?.cachedOnly ? null : makeSnap("local", polH1)),
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
    });
    hDiscard.setup({ subscriptions: [] });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    selectMainTab(hDiscard.Panel(), "settings");
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    (findNodes(hDiscard.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("require_cross");
    hDiscard.emit("v1.snapshot.updated", makeSnap("local", polH2));
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    (findNodes(hDiscard.Panel(), (n) => n.type === "Button" && collectText(n) === m.common_undo({}, { locale: "zh-CN" }))[0]!.props["onPress"] as () => void)();
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    const afterDiscardInput = findNodes(hDiscard.Panel(), (n) => n.type === "Input" && String(n.props["label"]).includes("轮数上限"))[0]!;
    expect(afterDiscardInput.props["value"]).toBe("8");
  });

  it("preserves explicit paired repoRoot /B on panel startup, after worker restart, and on workspace-driven host switch without leaking /A policy from cache (F1 regression)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-panel-repo-cache-"));
    try {
      const sharedStorage = new Map<string, unknown>();
      const pairedHosts = [
        { hostId: "local", label: "本地", kind: "local" as const, platform: "darwin" },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, envName: "Gcp", envId: "env-gcp", runtimeId: "rt-gcp", platform: "linux" },
      ];
      const makeRemotePolicy = (repoRoot: string, maxRounds: number) => ({
        ok: true,
        source: "repo",
        path: `${repoRoot}/.owlgate/policy.yaml`,
        hashes: { global: "h-global", repo: `h-${repoRoot}` },
        policy: {
          version: 1,
          review: { arbitrate_after: 3, max_rounds: maxRounds, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
          roles: { oracle: [], reviewer: [] },
          rules: [{ default: null, then: { action: "review" } }],
        },
      });
      const globalPolPayload = {
        ok: true,
        scope: "global",
        path: "/home/dev/.config/owlgate/policy.yaml",
        exists: true,
        hash: "h-global",
        hashes: { global: "h-global", repo: null },
        layer: {},
      };

      const startWorker = (opts: {
        readonly activeWorkspaceId: string;
        readonly activeRepoRoot: string;
        readonly liveGate?: () => Promise<void>;
      }) => {
        const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
        const liveRepoRequests: Array<string | null> = [];
        const presenceRequests: Array<Record<string, unknown>> = [];
        createPluginWorker({
          v1DbPath: join(tmpDir, "v1.sqlite"),
          discoverHosts: async () => ({ hosts: pairedHosts }),
          remoteOps: {
            listRepos: async () => [
              { path: "/A", name: "A" },
              { path: "/B", name: "B" },
            ],
            runRemote: async (_env, args) => {
              if (args[0] === "presence") {
                presenceRequests.push({ args: [...args] });
                return { ok: true, output: { schema_version: 1, ok: true, command: "presence", protocol_version: 1, data: { mode: "resting" } } };
              }
              if (opts.liveGate) await opts.liveGate();
              const rrIdx = args.indexOf("--repo-root");
              const reqRepo = rrIdx >= 0 ? (args[rrIdx + 1] ?? null) : null;
              liveRepoRequests.push(reqRepo);
              const targetRepo = reqRepo ?? "/A";
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: "1.7.1",
                    presence: "online",
                    paused: false,
                    delegation: { presence: "online", route: "default_online" },
                    pipelines: [],
                    policy: makeRemotePolicy(targetRepo, targetRepo === "/B" ? 9 : 4),
                    globalPolicy: globalPolPayload,
                  },
                },
              };
            },
          },
        })({
          log: () => {},
          host: {
            call: async (method) => {
              if (method === "workspace.list") {
                return {
                  workspaces: [
                    { id: "ws-local", path: "/local-repo", hostId: "local" },
                    { id: "ws-a", path: "/A", hostId: "runtime:rt-gcp" },
                    { id: "ws-b", path: "/B", hostId: "runtime:rt-gcp" },
                  ],
                };
              }
              if (method === "workspace.readContext") {
                return { workspaceId: opts.activeWorkspaceId };
              }
              return null;
            },
          },
          panels: {
            handle: (m, fn) => {
              handlers.set(m, fn as (req?: unknown) => Promise<unknown>);
            },
            post: () => {},
          },
          hooks: { on: () => {} },
          storage: {
            get: async (k) => sharedStorage.get(k) ?? null,
            set: async (k, v) => { sharedStorage.set(k, v); },
          },
        });
        return { handlers, liveRepoRequests, presenceRequests };
      };

      const flushMicrotasks = async (n = 40) => {
        for (let i = 0; i < n; i += 1) await Promise.resolve();
      };

      const worker1 = startWorker({ activeWorkspaceId: "ws-a", activeRepoRoot: "/A" });
      await worker1.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/A" });
      await flushMicrotasks();
      worker1.liveRepoRequests.length = 0;

      let releaseFirstLive: (() => void) | null = null;
      const liveFirstSnapRequests: Array<{ hostId?: string; repoRoot?: string | null; cachedOnly?: boolean }> = [];
      const firstOpenPresencePayloads: Array<Record<string, unknown>> = [];
      const hFirstOpen = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-b", repoRoot: "/B" }),
          "v1.snapshot": async (p) => {
            const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; cachedOnly?: boolean };
            liveFirstSnapRequests.push(req);
            if (req.cachedOnly) {
              return (await worker1.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", cachedOnly: true })) as V1PanelSnapshot | null;
            }
            await new Promise<void>((r) => { releaseFirstLive = r; });
            return worker1.handlers.get("v1.snapshot")!(req);
          },
          "v2.delegation.grantLease": async (p) => {
            firstOpenPresencePayloads.push((p ?? {}) as Record<string, unknown>);
            return { ok: true, snapshot: await worker1.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/B" }) };
          },
          "v1.presence.set": async (p) => {
            firstOpenPresencePayloads.push((p ?? {}) as Record<string, unknown>);
            return { ok: true, snapshot: await worker1.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/B" }) };
          },
        },
        { initialStorage: { followWorkspace: true } },
      );
      hFirstOpen.setup({ subscriptions: [] });
      await flushMicrotasks();
      expect(findNodes(hFirstOpen.Panel(), (n) => n.type === "Spinner")).toHaveLength(0);
      expect(liveFirstSnapRequests.find((r) => !r.cachedOnly)?.repoRoot).toBe("/B");
      releaseFirstLive!();
      await flushMicrotasks();
      expect(worker1.liveRepoRequests[0]).toBe("/B");
      (findNodes(hFirstOpen.Panel(), (n) => n.type === "Button" && collectText(n) === "托管")[0]!.props["onPress"] as () => void)();
      (findNodes(hFirstOpen.Panel(), (n) => n.type === "Button" && collectText(n) === "开始托管")[0]!.props["onPress"] as () => void)();
      await flushMicrotasks();
      expect(firstOpenPresencePayloads[0]?.["repoRoot"]).toBe("/B");

      const wSeed = startWorker({ activeWorkspaceId: "ws-a", activeRepoRoot: "/A" });
      await wSeed.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/A" });
      await flushMicrotasks();

      let releaseRestartLive: (() => void) | null = null;
      const workerRestart = startWorker({
        activeWorkspaceId: "ws-b",
        activeRepoRoot: "/B",
        liveGate: () => new Promise<void>((r) => { releaseRestartLive = r; }),
      });
      const restartSnapCalls: Array<{ hostId?: string; repoRoot?: string | null; cachedOnly?: boolean }> = [];
      const hRestart = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => workerRestart.handlers.get("v1.workspaceHost")!(),
          "v1.snapshot": (p) => {
            const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; cachedOnly?: boolean };
            restartSnapCalls.push(req);
            return workerRestart.handlers.get("v1.snapshot")!(req);
          },
        },
        { initialStorage: { followWorkspace: true } },
      );
      hRestart.setup({ subscriptions: [] });
      await flushMicrotasks();
      expect(findNodes(hRestart.Panel(), (n) => n.type === "Spinner")).toHaveLength(0);
      expect(restartSnapCalls.find((r) => r.cachedOnly)?.repoRoot).toBe("/B");
      expect(restartSnapCalls.find((r) => !r.cachedOnly)?.repoRoot).toBe("/B");
      releaseRestartLive!();
      await flushMicrotasks();
      expect(workerRestart.liveRepoRequests).toEqual(["/B"]);

      let releaseHitLive: (() => void) | null = null;
      const workerHit = startWorker({
        activeWorkspaceId: "ws-b",
        activeRepoRoot: "/B",
        liveGate: () => new Promise<void>((r) => { releaseHitLive = r; }),
      });
      const hHit = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => workerHit.handlers.get("v1.workspaceHost")!(),
          "v1.snapshot": (p) => workerHit.handlers.get("v1.snapshot")!(p),
        },
        { initialStorage: { followWorkspace: true } },
      );
      hHit.setup({ subscriptions: [] });
      await flushMicrotasks();
      expect(findNodes(hHit.Panel(), (n) => n.type === "Spinner")).toHaveLength(0);
      expect(collectText(hHit.Panel())).not.toContain("连接中…");
      expect(collectText(hHit.Panel())).toContain("同步中");
      expect(releaseHitLive).not.toBeNull();
      releaseHitLive!();
      await flushMicrotasks();
      expect(collectText(hHit.Panel())).toContain("正常");
      expect(workerHit.liveRepoRequests).toEqual(["/B"]);

      workerHit.liveRepoRequests.length = 0;
      const hWarmReopen = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => workerHit.handlers.get("v1.workspaceHost")!(),
          "v1.snapshot": (p) => workerHit.handlers.get("v1.snapshot")!(p),
        },
        { initialStorage: { followWorkspace: true } },
      );
      hWarmReopen.setup({ subscriptions: [] });
      await flushMicrotasks();
      expect(collectText(hWarmReopen.Panel())).toContain("正常");
      expect(workerHit.liveRepoRequests).toEqual([]);

      const wSeedA2 = startWorker({ activeWorkspaceId: "ws-a", activeRepoRoot: "/A" });
      await wSeedA2.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/A" });
      await flushMicrotasks();

      let releaseSwitchLive: (() => void) | null = null;
      const switchWorker = startWorker({
        activeWorkspaceId: "ws-local",
        activeRepoRoot: "/local-repo",
        liveGate: () => new Promise<void>((r) => { releaseSwitchLive = r; }),
      });
      const switchSnapCalls: Array<{ hostId?: string; repoRoot?: string | null; cachedOnly?: boolean }> = [];
      const hSwitch = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-local", repoRoot: "/local-repo" }),
          "v1.snapshot": (p) => {
            const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; cachedOnly?: boolean };
            switchSnapCalls.push(req);
            if (req.hostId === "local") {
              return switchWorker.handlers.get("v1.snapshot")!(req);
            }
            return switchWorker.handlers.get("v1.snapshot")!(req);
          },
        },
        { initialStorage: { followWorkspace: true } },
      );
      hSwitch.setup({ subscriptions: [] });
      await flushMicrotasks();
      switchSnapCalls.length = 0;
      switchWorker.liveRepoRequests.length = 0;

      hSwitch.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "ws-b", repoRoot: "/B" });
      await flushMicrotasks();
      expect(findNodes(hSwitch.Panel(), (n) => n.type === "Spinner")).toHaveLength(0);
      expect(switchSnapCalls.find((r) => r.cachedOnly && r.hostId === "env:Gcp")?.repoRoot).toBe("/B");
      await new Promise((r) => setTimeout(r, 650));
      await flushMicrotasks();
      expect(switchSnapCalls.find((r) => !r.cachedOnly && r.hostId === "env:Gcp")?.repoRoot).toBe("/B");
      releaseSwitchLive!();
      await flushMicrotasks();
      expect(switchWorker.liveRepoRequests).toEqual(["/B"]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("avoids duplicate diagnostics.list on cached System-tab host switches, refreshes cold-hydrated models on Review tab return, and preserves saved draft when post-save snapshot is stale", async () => {
    const basePol = {
      source: "global" as const,
      path: "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      hashes: { global: "h-1", repo: null },
      review: {
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    };
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false, platform: "darwin" },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false, platform: "linux" },
    ];
    const mkSnap = (hostId: string, repoRoot: string, pol = basePol): V1PanelSnapshot => ({
      hostId,
      hosts,
      repos: [{ path: repoRoot, name: "repo" }],
      repoRoot,
      pluginVersion: "1.7.1",
      cliVersion: "1.7.1",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [],
      policy: pol,
      globalPolicy: pol,
      refreshedAt: "2026-12-08T10:00:00Z",
    });
    const diagCalls: string[] = [];
    const liveModelCalls: string[] = [];
    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-loc", repoRoot: "/loc" }),
      "v1.snapshot": (p) => {
        const req = (p ?? {}) as { hostId?: string };
        return req.hostId === "env:Gcp" ? mkSnap("env:Gcp", "/gcp") : mkSnap("local", "/loc");
      },
      "diagnostics.list": (p) => {
        const hostId = String((p as { hostId?: string } | undefined)?.hostId ?? "local");
        diagCalls.push(hostId);
        return { hostId, entries: [{ at: "2026-12-08T10:00:00Z", level: "info", event: "ping", hostId, detail: "ok" }], reportText: `log:${hostId}` };
      },
      "v1.models.list": (p) => {
        const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
        const hostId = req.hostId ?? "local";
        if (req.cachedOnly) {
          return { ok: true, hostId, models: [{ id: "codex/old-model", agent: "codex", model: "old-model", family: "openai", efforts: ["high"] }], cached: true };
        }
        liveModelCalls.push(hostId);
        return { ok: true, hostId, models: [{ id: "codex/fresh-model", agent: "codex", model: "fresh-model", family: "openai", efforts: ["high"] }] };
      },
      "v1.config.save": () => ({
        ok: true,
        message: "保存成功",
        snapshot: { ...mkSnap("env:Gcp", "/gcp", basePol), dataStale: true, hostError: "snapshot timeout", globalPolicy: undefined },
      }),
    });
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    h.setup({ subscriptions: [] });
    await flush();

    selectMainTab(h.Panel(), "settings");
    await flush();
    pickTab(h.Panel(), "system");
    await flush();
    pickHost(h.Panel, "env:Gcp");
    await flush();

    pickHost(h.Panel, "local");
    await flush();
    diagCalls.length = 0;
    pickHost(h.Panel, "env:Gcp");
    await flush();
    expect(diagCalls).toEqual(["env:Gcp"]);

    liveModelCalls.length = 0;
    pickTab(h.Panel(), "review");
    await flush();
    expect(liveModelCalls).toEqual(["env:Gcp"]);

    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("require_cross");
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
    await flush();
    const afterSaveSel = findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
    expect(afterSaveSel.props["value"]).toBe("require_cross");
  });

  it("renders Settings -> System Agent auto-reminder card across all 6 states, triggers actions, handles old remote CLI, and resets cleanly on switchHost", async () => {
    const basePol: V1PanelSnapshot["policy"] = {
      source: "global",
      path: "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [],
      reviewerCandidates: [],
      rules: [],
    };
    const mkSnap = (hostId: string, repoRoot: string): V1PanelSnapshot => ({
      hostId,
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false, platform: "darwin" },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false, platform: "linux" },
      ],
      repos: [{ path: repoRoot, name: "owlgate" }],
      repoRoot,
      pluginVersion: "1.8.0",
      cliVersion: "1.8.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [],
      policy: basePol,
      globalPolicy: basePol,
      lastSuccessAt: "2026-12-08T05:00:00.000Z",
      refreshedAt: "2026-12-08T05:00:00.000Z",
    });

    const actionCalls: Array<{ hostId?: string; action?: string; agent?: string }> = [];
    const localAgents = [
      { id: "claude", name: "Claude", supported: true, state: "active", reason: "已生效", actionHint: null, configPaths: [] },
      { id: "codex", name: "Codex", supported: true, state: "needs_trust", reason: "待确认信任", actionHint: "请在 Codex 会话中运行 /hooks 启用 owlgate 钩子。", configPaths: [] },
      { id: "antigravity", name: "Antigravity", supported: true, state: "partial", reason: "部分生效", actionHint: "点击补齐以安装缺失配置。", configPaths: [] },
      { id: "gemini", name: "Gemini", supported: true, state: "not_installed", reason: "未安装", actionHint: "点击安装启用提醒。", configPaths: [] },
      { id: "qwen", name: "Qwen", supported: true, state: "paused_by_switch", reason: "全局开关已关闭", actionHint: "打开启用开关即可恢复。", configPaths: [] },
      { id: "cursor", name: "Cursor", supported: false, state: "unsupported", reason: "当前版本暂不支持该 Agent 的自动提醒钩子", actionHint: "请通过 owlgate skill 手动执行方案评审与代码审查。", configPaths: [] },
    ];
    let enabled = true;

    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/local" }),
      "v1.snapshot": (p) => {
        const hostId = (p as { hostId?: string } | undefined)?.hostId ?? "local";
        return hostId === "env:Gcp" ? mkSnap("env:Gcp", "/gcp") : mkSnap("local", "/local");
      },
      "v1.models.list": (p) => ({ ok: true, hostId: (p as { hostId?: string })?.hostId ?? "local", models: [] }),
      "diagnostics.list": () => ({ entries: [], reportText: "" }),
      "v1.guidance.status": (p) => {
        const hostId = (p as { hostId?: string })?.hostId ?? "local";
        if (hostId === "env:Gcp") {
          return {
            ok: false,
            hostId,
            error: "远端 Gcp CLI 版本过旧，请先在下方升级 CLI 后使用 Agent 接入。",
          };
        }
        return {
          ok: true,
          hostId,
          status: { enabled, agents: localAgents },
        };
      },
      "v1.guidance.action": (p) => {
        const req = (p ?? {}) as { hostId?: string; action?: string; agent?: string };
        actionCalls.push(req);
        if (req.action === "off") enabled = false;
        if (req.action === "on") enabled = true;
        return {
          ok: true,
          hostId: req.hostId ?? "local",
          message: `已执行 ${req.action}`,
          status: { enabled, agents: localAgents },
        };
      },
    });
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };

    h.setup({ subscriptions: [] });
    await flush();
    selectMainTab(h.Panel(), "settings");
    await flush();
    pickTab(h.Panel(), "system");
    await flush();

    const tree = h.Panel();
    const txt = collectText(tree);
    for (const expected of [
      "Agent 接入",
      "已生效",
      "待确认信任",
      "部分生效",
      "未安装",
      "已关闭",
      "暂不支持",
      "Cursor",
      "请在 Codex 会话中运行 /hooks 启用 owlgate 钩子。",
    ]) {
      expect(txt).toContain(expected);
    }

    const toggle = findNodes(tree, (n) => n.type === "Switch" && String(n.props["label"]) === "启用自动提醒")[0]!;
    await (toggle.props["onChange"] as (v: boolean) => void)(false);
    await flush();
    expect(actionCalls[0]).toEqual(expect.objectContaining({ hostId: "local", action: "off" }));

    const repairBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "补齐")[0]!;
    await (repairBtn.props["onPress"] as () => void)();
    await flush();
    expect(actionCalls).toContainEqual(expect.objectContaining({ hostId: "local", action: "install", agent: "antigravity" }));

    const installAllBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === m.guidance_install_all({}, { locale: "zh-CN" }))[0]!;
    await (installAllBtn.props["onPress"] as () => void)();
    await flush();
    expect(actionCalls).toContainEqual(expect.objectContaining({ hostId: "local", action: "install", locale: "zh-CN" }));

    pickHost(h.Panel, "env:Gcp");
    await flush();
    const gcpTxt = collectText(h.Panel());
    expect(gcpTxt).toContain("远端 Gcp CLI 版本过旧");
    expect(gcpTxt).not.toContain("Cursor");
  });

  it("supports followWorkspace (default off), auto host+worktree filtering, temporary expand+reset, empty worktree CTA, non-locking manual host dropdown, 600ms debounce, 45s freshness TTL, optimistic switches, and conflict overwrite", async () => {
    const basePol: V1PanelSnapshot["policy"] = {
      source: "global",
      path: "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
      hashes: { global: "h-1", repo: null },
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    };
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false, platform: "darwin" },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false, platform: "linux" },
      { hostId: "env:BuildPC", label: "BuildPC", kind: "environment" as const, reachable: true, stale: false, platform: "win32" },
    ];
    const mkRev = (caseId: string, branch: string, worktreePath: string) => ({
      caseId,
      repo: "owlgate",
      branch,
      worktreePath,
      status: "pass" as const,
      verdictLabel: "PASS",
      round: 1,
      arbitrated: false,
      sameFamily: false,
      userSkipped: false,
      modelLabel: "codex/gpt-6.2-astra",
      agent: "codex",
      totalTokens: 1_000,
      durationMs: 5_000,
      running: false,
      sessionId: null,
      terminalHandle: null,
      startedAt: "2026-12-08T10:00:00Z",
      updatedAt: "2026-12-08T10:01:00Z",
    });
    const mkOra = (caseId: string, title: string, worktreePath: string) => ({
      caseId,
      title,
      kind: "plan" as const,
      kindLabel: "方案" as const,
      conclusion: "APPROVE",
      status: "approve" as const,
      worktreePath,
      modelLabel: "claude/claude-opus-5-5",
      agent: "claude",
      totalTokens: 2_000,
      durationMs: 6_000,
      running: false,
      sessionId: null,
      terminalHandle: null,
      startedAt: "2026-12-08T10:00:00Z",
      updatedAt: "2026-12-08T10:01:00Z",
    });
    const localSnap: V1PanelSnapshot = {
      hostId: "local",
      hosts,
      repos: [{ path: "/Users/lin/repo-a", name: "repo-a" }, { path: "/Users/lin/repo-b", name: "repo-b" }],
      repoRoot: "/Users/lin/repo-a",
      pluginVersion: "1.9.0",
      cliVersion: "1.9.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: rowsToPipelines([
        mkRev("loc-1", "feat/local-a", "/Users/lin/repo-a"),
        mkRev("loc-2", "feat/local-b", "/Users/lin/repo-b"),
        mkRev("loc-empty-wt", "feat/no-wt", ""),
      ], [
        mkOra("ora-loc-1", "Plan Local A", "/Users/lin/repo-a"),
        mkOra("ora-loc-2", "Plan Local B", "/Users/lin/repo-b"),
      ]),
      policy: basePol,
      globalPolicy: basePol,
      lastSuccessAt: "2026-12-08T10:00:00Z",
      refreshedAt: "2026-12-08T10:00:00Z",
    };
    const gcpSnap: V1PanelSnapshot = {
      ...localSnap,
      hostId: "env:Gcp",
      repos: [{ path: "/home/dev/wt1", name: "wt1" }, { path: "/home/dev/wt2", name: "wt2" }, { path: "/home/dev/wt-empty", name: "wt-empty" }],
      repoRoot: "/home/dev/wt1",
      pipelines: rowsToPipelines([
        mkRev("gcp-1", "feat/gcp-wt1", "/home/dev/wt1/"),
        mkRev("gcp-2", "feat/gcp-wt2", "/home/dev/wt2"),
        mkRev("gcp-3", "feat/gcp-orphan", ""),
      ], [
        mkOra("ora-gcp-1", "Plan Gcp WT1", "/home/dev/wt1"),
        mkOra("ora-gcp-2", "Plan Gcp WT2", "/home/dev/wt2"),
      ]),
    };
    const winSnap: V1PanelSnapshot = {
      ...localSnap,
      hostId: "env:BuildPC",
      repos: [{ path: "C:\\Work\\OwlGate", name: "OwlGate" }],
      repoRoot: "C:\\Work\\OwlGate",
      pipelines: rowsToPipelines([
        mkRev("win-1", "feat/win-case", "c:/work/owlgate/"),
        mkRev("win-2", "feat/win-other", "D:\\Other\\Repo"),
      ]),
    };

    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };

    let liveSnapCalls: string[] = [];
    let presenceFail = false;
    let resolvePresence: ((r: unknown) => void) | null = null;
    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt1", repoRoot: "/home/dev/wt1", worktreePath: "/home/dev/wt1", displayName: "GCP WT1" }),
      "v1.snapshot": (p) => {
        const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
        const hid = req.hostId ?? "local";
        if (!req.cachedOnly) liveSnapCalls.push(hid);
        if (hid === "env:Gcp") return gcpSnap;
        if (hid === "env:BuildPC") return winSnap;
        return localSnap;
      },
      "v1.config.show": (p) => ({ ok: true, scope: (p as { scope?: string })?.scope ?? "global", policy: basePol }),
      "v2.delegation.grantLease": () => new Promise((r) => { resolvePresence = r; }),
      "v1.presence.set": () => new Promise((r) => { resolvePresence = r; }),
      "diagnostics.list": () => ({ entries: [], reportText: "" }),
      "v1.guidance.status": () => ({ ok: true, hostId: "local", status: { enabled: true, agents: [] } }),
    });
    const normFn = h.exports["normalizeWorktreePath"] as (p: string | null | undefined) => string;
    expect(normFn("  C:\\Users\\Lin\\Repo\\  ")).toBe("c:/users/lin/repo");
    expect(normFn("C:\\")).toBe("c:/");
    expect(normFn("/")).toBe("/");
    expect(normFn("/home/dev/wt1///")).toBe("/home/dev/wt1");
    expect(normFn(null)).toBe("");

    h.setup({ subscriptions: [] });
    await flush();
    expect(h.atoms.get("followWorkspace")?.value).toBe(true);
    expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");

    const restBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "托管")[0]!;
    (restBtn.props["onPress"] as () => void)();
    expect(collectText(h.Panel())).toContain("开始托管");
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "开始托管")[0]!.props["onPress"] as () => void)();
    presenceFail = true;
    resolvePresence!({ ok: false, error: "remote offline" });
    await flush();
    expect(presenceFail).toBe(true);
    expect(collectText(h.Panel())).toContain("正常");
    expect(collectText(h.Panel())).toContain("remote offline");
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "取消")[0]!.props["onPress"] as () => void)();

    vi.useFakeTimers();
    try {
      selectMainTab(h.Panel(), "settings");
      await flush();
      pickTab(h.Panel(), "system");
      await flush();
      expect(followRowChecked(h.Panel)).toBe(true);

      pickHost(h.Panel, "env:Gcp");
      await flush();
      expect(followRowChecked(h.Panel)).toBe(false);
      await flush();
      pickHost(h.Panel, "local");
      await flush();
      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt1", repoRoot: "/home/dev/wt1", worktreePath: "/home/dev/wt1", displayName: "GCP WT1" });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("local");

      liveSnapCalls = [];
      vi.advanceTimersByTime(50_000);
      pickFollow(h.Panel);
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");
      vi.advanceTimersByTime(650);
      await flush();
      expect(liveSnapCalls).toEqual(["env:Gcp"]);

      selectMainTab(h.Panel(), "timeline");
      await flush();
      const wt1Tree = h.Panel();
      const wt1Text = collectText(wt1Tree);
      expect(wt1Text).toContain("wt1");
      expect(wt1Text).toContain("feat/gcp-wt1");
      expect(wt1Text).not.toContain("feat/gcp-wt2");
      expect(wt1Text).not.toContain("feat/gcp-orphan");

      selectTimelineScope(wt1Tree, "host");
      await flush();
      const expandedText = collectText(h.Panel());
      expect(shownHost(h.Panel())).toBe("Gcp");
      expect(expandedText).toContain("wt1");
      expect(expandedText).toContain("wt2");

      selectTimelineScope(h.Panel(), "worktree");
      await flush();

      liveSnapCalls = [];
      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt2", repoRoot: "/home/dev/wt2", worktreePath: "/home/dev/wt2", displayName: "GCP WT2" });
      await flush();
      vi.advanceTimersByTime(700);
      await flush();
      // The timeline is warm, but wt1 cannot answer whether wt2 is delegated.
      expect(liveSnapCalls).toEqual(["env:Gcp"]);
      const wt2Text = collectText(h.Panel());
      expect(wt2Text).toContain("wt2");
      expect(wt2Text).toContain("feat/gcp-wt2");
      expect(wt2Text).not.toContain("feat/gcp-wt1");

      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt-empty", repoRoot: "/home/dev/wt-empty", worktreePath: "/home/dev/wt-empty", displayName: "Empty WT" });
      await flush();
      const emptyWtText = collectText(h.Panel());
      expect(emptyWtText).toContain("还没有审查记录");
      expect(emptyWtText).toContain("无记录");

      pickHostThenFollow(h, "env:BuildPC");
      await flush();
      const winManualText = collectText(h.Panel());
      expect(winManualText).toContain("feat/win-case");

      h.emit("v1.workspaceHost.changed", { hostId: "env:BuildPC", workspaceId: "win::C:\\Work\\OwlGate", repoRoot: "C:\\Work\\OwlGate", worktreePath: "C:\\Work\\OwlGate", displayName: "OwlGate Win" });
      await flush();
      const winFilteredText = collectText(h.Panel());
      expect(winFilteredText).toContain("OwlGate");
      expect(winFilteredText).toContain("feat/win-case");
      expect(winFilteredText).not.toContain("feat/win-other");

      vi.advanceTimersByTime(50_000);
      liveSnapCalls = [];
      const rapidSeq = [
        { hostId: "local", repoRoot: "/Users/lin/repo-a", worktreePath: "/Users/lin/repo-a", displayName: "A" },
        { hostId: "env:Gcp", repoRoot: "/home/dev/wt1", worktreePath: "/home/dev/wt1", displayName: "G1" },
        { hostId: "env:BuildPC", repoRoot: "C:\\Work\\OwlGate", worktreePath: "C:\\Work\\OwlGate", displayName: "W1" },
        { hostId: "local", repoRoot: "/Users/lin/repo-b", worktreePath: "/Users/lin/repo-b", displayName: "B" },
        { hostId: "env:Gcp", repoRoot: "/home/dev/wt2", worktreePath: "/home/dev/wt2", displayName: "G2" },
      ];
      for (const ev of rapidSeq) {
        h.emit("v1.workspaceHost.changed", { workspaceId: `id::${ev.worktreePath}`, ...ev });
        await flush();
        expect(h.atoms.get("activeHost")?.value).toBe(ev.hostId);
        vi.advanceTimersByTime(100);
      }
      expect(liveSnapCalls).toHaveLength(0);
      vi.advanceTimersByTime(650);
      await flush();
      expect(liveSnapCalls).toEqual(["env:Gcp"]);

      h.emit("v1.workspaceHost.changed", { hostId: "local", workspaceId: "loc::/Users/lin/repo-a", repoRoot: "/Users/lin/repo-a", worktreePath: "/Users/lin/repo-a", displayName: "A" });
      await flush();
      vi.advanceTimersByTime(650);
      await flush();
      liveSnapCalls = [];
      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt1", repoRoot: "/home/dev/wt1", worktreePath: "/home/dev/wt1", displayName: "G1" });
      await flush();
      vi.advanceTimersByTime(700);
      await flush();
      expect(liveSnapCalls).toHaveLength(0);

      selectMainTab(h.Panel(), "settings");
      await flush();
      pickTab(h.Panel(), "review");
      await flush();
      selectSettingsScope(h.Panel(), "repo");
      await flush();
      expect(h.atoms.get("settingsScope")?.value).toBe("/home/dev/wt1");
      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt2", repoRoot: "/home/dev/wt2", worktreePath: "/home/dev/wt2", displayName: "G2" });
      await flush();
      expect(h.atoms.get("settingsScope")?.value).toBe("/home/dev/wt2");
      (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("require_cross");
      await flush();
      h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt1", repoRoot: "/home/dev/wt1", worktreePath: "/home/dev/wt1", displayName: "G1" });
      await flush();
      expect(h.atoms.get("settingsScope")?.value).toBe("/home/dev/wt2");
      h.emit("v1.workspaceHost.changed", { hostId: "local", workspaceId: "loc::/Users/lin/repo-a", repoRoot: "/Users/lin/repo-a", worktreePath: "/Users/lin/repo-a", displayName: "A" });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");
      expect(collectText(h.Panel())).toContain("未保存修改");

      const conflictSaves: Array<{ expectHash?: string; patch?: Record<string, unknown> }> = [];
      let keepAliveSnaps = 0;
      const visibleAtom = { value: true };
      const hKeep = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt1", repoRoot: "/home/dev/wt1" }),
          "v1.snapshot": (p) => {
            if (!(p as { cachedOnly?: boolean })?.cachedOnly) keepAliveSnaps += 1;
            return gcpSnap;
          },
          "v1.config.save": (p) => {
            const req = p as { expectHash?: string; patch?: Record<string, unknown> };
            conflictSaves.push(req);
            if (conflictSaves.length === 1) {
              return { ok: false, conflict: true, error: "文件已被其他地方修改，已重新读取", policy: { ...basePol, hashes: { global: "h-2", repo: null } }, snapshot: gcpSnap };
            }
            return { ok: true, message: "配置已覆盖保存", policy: { ...basePol, crossFamily: { reviewer: "require_cross", oracle: "prefer_cross" }, hashes: { global: "h-3", repo: null } }, snapshot: gcpSnap };
          },
        },
        { initialStorage: { activeHost: "env:Gcp" } },
      );
      const keepSubs: Array<{ dispose(): void }> = [];
      (hKeep.setup as (ctx: { visible: unknown; subscriptions: unknown[] }) => void)({ visible: visibleAtom, subscriptions: keepSubs });
      await flush();
      hKeep.Panel();
      const baseKeepSnaps = keepAliveSnaps;
      vi.advanceTimersByTime(61_000);
      await flush();
      expect(keepAliveSnaps).toBe(baseKeepSnaps + 1);
      visibleAtom.value = false;
      hKeep.Panel();
      vi.advanceTimersByTime(125_000);
      await flush();
      expect(keepAliveSnaps).toBe(baseKeepSnaps + 1);
      selectMainTab(hKeep.Panel(), "settings");
      await flush();
      (findNodes(hKeep.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("require_cross");
      (findNodes(hKeep.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush();
      const overwriteBtn = findNodes(hKeep.Panel(), (n) => n.type === "Button" && collectText(n) === "用我的修改覆盖")[0]!;
      expect(overwriteBtn).toBeDefined();
      (overwriteBtn.props["onPress"] as () => void)();
      await flush();
      expect(conflictSaves).toHaveLength(2);
      expect(conflictSaves[1]?.expectHash).toBe("h-2");
      expect(conflictSaves[1]?.patch).toEqual({ cross_family: { reviewer: "require_cross" } });
      for (const s of keepSubs) s.dispose();

      selectMainTab(h.Panel(), "reviewer");
      await flush();
      selectTimelineScope(h.Panel(), "host");
      await flush();
      expect(shownHost(h.Panel())).toBe("Gcp");

      const presenceResolvers: Array<(r: unknown) => void> = [];
      const hDoubleToggle = loadV1PanelHarness({
        "v1.snapshot": () => localSnap,
        "v2.delegation.grantLease": () => new Promise((r) => { presenceResolvers.push(r); }),
        "v1.delegation.revokeLease": () => new Promise((r) => { presenceResolvers.push(r); }),
        "v1.presence.set": () => new Promise((r) => { presenceResolvers.push(r); }),
      });
      hDoubleToggle.setup({ subscriptions: [] });
      await flush();
      (findNodes(hDoubleToggle.Panel(), (n) => n.type === "Button" && collectText(n) === "托管")[0]!.props["onPress"] as () => void)();
      expect(collectText(hDoubleToggle.Panel())).toContain("开始托管");
      (findNodes(hDoubleToggle.Panel(), (n) => n.type === "Button" && collectText(n) === "开始托管")[0]!.props["onPress"] as () => void)();
      presenceResolvers[0]!({ ok: false, error: "err1" });
      await flush();
      expect(collectText(hDoubleToggle.Panel())).toContain("正常");
      expect(collectText(hDoubleToggle.Panel())).toContain("err1");
      expect(collectText(hDoubleToggle.Panel())).not.toContain("托管中");

      const initConfigShowScopes: Array<{ hostId?: string; scope?: string; repoRoot?: string }> = [];
      const hInitSettings = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "gcp::/home/dev/wt2", repoRoot: "/home/dev/wt2", worktreePath: "/home/dev/wt2", displayName: "GCP WT2" }),
          "v1.snapshot": () => gcpSnap,
          "v1.config.show": (p) => {
            initConfigShowScopes.push((p ?? {}) as { hostId?: string; scope?: string; repoRoot?: string });
            return { ok: true, scope: "repo", policy: basePol };
          },
          "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
        },
        {
          initialStorage: {
            activeHost: "local",
            followWorkspace: true,
            panelTab: "settings",
            settingsTab: "review",
            settingsScope: "/Users/lin/repo-a",
          },
        },
      );
      hInitSettings.setup({ subscriptions: [] });
      await flush();
      expect(hInitSettings.atoms.get("activeHost")?.value).toBe("env:Gcp");
      expect(hInitSettings.atoms.get("settingsScope")?.value).toBe("/home/dev/wt2");
      expect(initConfigShowScopes.some((c) => c.repoRoot === "/Users/lin/repo-a")).toBe(false);
      expect(initConfigShowScopes.some((c) => c.hostId === "env:Gcp" && c.repoRoot === "/home/dev/wt2")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("F3: canonicalizes persisted child or primary settingsScope via aliasPaths without duplicate options and shows explicit 策略文件 path", async () => {
    const mkPol = (repoLayer: string) => ({
      source: "repo" as const,
      path: repoLayer,
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: repoLayer },
      hashes: { global: "h-g", repo: "h-r" },
      review: {
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    });
    const hosts = [{ hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false }];
    const snapPrimaryBound: V1PanelSnapshot = {
      hostId: "local",
      hosts,
      repos: [{ path: "/repos/app", name: "app", aliasPaths: ["/worktrees/app/fix"], hasOverride: true }],
      repoRoot: "/worktrees/app/fix",
      pluginVersion: "1.7.2",
      cliVersion: "1.7.2",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [],
      policy: mkPol("/repos/app/.owlgate/policy.yaml"),
      globalPolicy: mkPol("/repos/app/.owlgate/policy.yaml"),
      refreshedAt: "2026-12-08T10:00:00Z",
    };
    const snapChildBound: V1PanelSnapshot = {
      ...snapPrimaryBound,
      repos: [{ path: "/worktrees/app/fix", name: "app", aliasPaths: ["/repos/app"], hasOverride: true }],
      policy: mkPol("/worktrees/app/fix/.owlgate/policy.yaml"),
    };
    let currentSnap = snapPrimaryBound;
    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-fix", repoRoot: "/worktrees/app/fix" }),
      "v1.snapshot": () => currentSnap,
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
      "diagnostics.list": () => ({ entries: [], reportText: "" }),
      "v1.guidance.status": () => ({ ok: true, hostId: "local", status: { enabled: true, agents: [] } }),
    });
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    h.setup({ subscriptions: [] });
    await flush();
    selectMainTab(h.Panel(), "settings");
    await flush();

    expect(collectText(h.Panel())).toContain("本仓库 app");
    selectSettingsScope(h.Panel(), "repo");
    await flush();
    expect(h.atoms.get("settingsScope")?.value).toBe("/repos/app");

    currentSnap = snapChildBound;
    h.emit("v1.snapshot.updated", snapChildBound);
    await flush();
    expect(h.atoms.get("settingsScope")?.value).toBe("/worktrees/app/fix");

    const snapHiddenWin: V1PanelSnapshot = {
      ...snapPrimaryBound,
      repos: [{ path: "/repos/visible", name: "visible" }],
      hiddenRepoPaths: ["C:\\Repos\\Secret", "/worktrees/app/fix"],
      repoRoot: "c:/repos/secret",
    };
    currentSnap = snapHiddenWin;
    h.emit("v1.workspaceHost.changed", { hostId: "local", workspaceId: "ws::" + currentSnap.repoRoot, repoRoot: currentSnap.repoRoot });
    h.emit("v1.snapshot.updated", snapHiddenWin);
    await flush();
    expect(h.atoms.get("settingsScope")?.value).toBe("__global__");

    const snapErrChild: V1PanelSnapshot = {
      ...snapChildBound,
      policy: {
        ...snapChildBound.policy,
        source: "error",
        path: "/worktrees/app/fix/.owlgate/policy.yaml",
        error: "Invalid YAML in /worktrees/app/fix/.owlgate/policy.yaml",
        layers: { repo: "/worktrees/app/fix/.owlgate/policy.yaml" },
      },
    };
    currentSnap = snapErrChild;
    h.emit("v1.workspaceHost.changed", { hostId: "local", workspaceId: "ws::" + currentSnap.repoRoot, repoRoot: currentSnap.repoRoot });
    h.emit("v1.snapshot.updated", snapErrChild);
    await flush();
    selectSettingsScope(h.Panel(), "repo");
    await flush();
    expect(h.atoms.get("settingsScope")?.value).toBe("/worktrees/app/fix");

    selectSettingsScope(h.Panel(), "__global__");
    await flush();
    const snapNestedVisible: V1PanelSnapshot = {
      ...snapPrimaryBound,
      repos: [{ path: "/repos/team/api", name: "api", hasOverride: true }],
      hiddenRepoPaths: ["/repos/team"],
      repoRoot: "/repos/team/api",
      policy: mkPol("/repos/team/api/.owlgate/policy.yaml"),
    };
    currentSnap = snapNestedVisible;
    h.emit("v1.workspaceHost.changed", { hostId: "local", workspaceId: "ws::" + currentSnap.repoRoot, repoRoot: currentSnap.repoRoot });
    h.emit("v1.snapshot.updated", snapNestedVisible);
    await flush();
    selectSettingsScope(h.Panel(), "repo");
    await flush();
    expect(h.atoms.get("settingsScope")?.value).toBe("/repos/team/api");

    const snapUncVisible: V1PanelSnapshot = {
      ...snapPrimaryBound,
      repos: [{ path: "\\\\FS\\Worktrees\\Team\\Fix", name: "Fix" }],
      repoRoot: "\\\\FS\\Worktrees\\Team\\Fix",
      policy: mkPol("\\\\fs\\projects\\team\\.owlgate\\policy.yaml"),
    };
    currentSnap = snapUncVisible;
    h.emit("v1.workspaceHost.changed", { hostId: "local", workspaceId: "ws::" + currentSnap.repoRoot, repoRoot: currentSnap.repoRoot });
    h.emit("v1.snapshot.updated", snapUncVisible);
    await flush();
    selectSettingsScope(h.Panel(), "repo");
    await flush();
    const snapUncHidden: V1PanelSnapshot = {
      ...snapPrimaryBound,
      repos: [],
      hiddenRepoPaths: ["\\\\fs\\projects\\team", "\\\\fs\\worktrees\\team\\fix"],
      repoRoot: "\\\\fs\\worktrees\\team\\fix",
    };
    currentSnap = snapUncHidden;
    h.emit("v1.snapshot.updated", snapUncHidden);
    await flush();
    expect(h.atoms.get("settingsScope")?.value).toBe("__global__");

    const snapApiWithInactiveChild: V1PanelSnapshot = {
      ...snapPrimaryBound,
      repos: [{ path: "/repos/api", name: "api", aliasPaths: ["/worktrees/api/prior"] }],
      hiddenRepoPaths: ["/tmp/notes", "/repos/api/subdir"],
      repoRoot: "/repos/api",
    };
    currentSnap = snapApiWithInactiveChild;
    h.emit("v1.workspaceHost.changed", { hostId: "local", workspaceId: "ws::" + currentSnap.repoRoot, repoRoot: currentSnap.repoRoot });
    h.emit("v1.snapshot.updated", snapApiWithInactiveChild);
    await flush();
    selectSettingsScope(h.Panel(), "repo");
    await flush();
    expect(h.atoms.get("settingsScope")?.value).toBe("/repos/api");
  });

  it("F1 & F2 (rev-a8962f39): clears stale dirty draft on bidirectional scope rebind (push/refresh/action) and follows same-host sibling worktree changes on local and paired hosts", async () => {
    const mkPol = (
      repoLayer: string,
      reviewerFamily: "prefer_cross" | "require_cross" | "any",
      hash: string,
      tokens = 400_000,
    ) => ({
      source: "repo" as const,
      path: repoLayer,
      crossFamily: { reviewer: reviewerFamily, oracle: "prefer_cross" as const },
      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: repoLayer },
      hashes: { global: "h-g", repo: hash },
      review: {
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: tokens,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    });
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
    ];
    const mkSnap = (
      hostId: string,
      repoRoot: string,
      boundPath: string,
      aliasPaths: readonly string[],
      pol: ReturnType<typeof mkPol>,
    ): V1PanelSnapshot => ({
      hostId,
      hosts,
      repos: [{ path: boundPath, name: "app", aliasPaths, hasOverride: true }],
      repoRoot,
      pluginVersion: "1.8.0",
      cliVersion: "1.8.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [],
      policy: pol,
      globalPolicy: mkPol("/home/dev/.config/owlgate/policy.yaml", "prefer_cross", "h-g"),
      refreshedAt: "2026-12-08T10:00:00Z",
    });

    const saveCalls: Array<{ hostId?: string; scope?: string; repoRoot?: string | null; expectHash?: string; patch?: Record<string, unknown> }> = [];
    const snapRequests: Array<{ hostId?: string; repoRoot?: string | null }> = [];
    let currentSnap = mkSnap(
      "local",
      "/worktrees/app/fix",
      "/repos/app",
      ["/worktrees/app/fix", "/worktrees/app/second"],
      mkPol("/repos/app/.owlgate/policy.yaml", "prefer_cross", "h-primary"),
    );
    let pauseReturnSnap: V1PanelSnapshot | null = null;
    const h = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-fix", repoRoot: "/worktrees/app/fix" }),
        "v1.snapshot": (p) => {
          const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null };
          snapRequests.push(req);
          if (req.hostId === "env:Gcp" && req.repoRoot === "/worktrees/app/second") {
            return mkSnap(
              "env:Gcp",
              "/worktrees/app/second",
              "/worktrees/app/second",
              ["/repos/app", "/worktrees/app/fix"],
              mkPol("/worktrees/app/second/.owlgate/policy.yaml", "prefer_cross", "h-gcp-second"),
            );
          }
          if (req.hostId === "local" && req.repoRoot === "/worktrees/app/second") {
            return mkSnap(
              "local",
              "/worktrees/app/second",
              "/worktrees/app/second",
              ["/repos/app", "/worktrees/app/fix"],
              mkPol("/worktrees/app/second/.owlgate/policy.yaml", "require_cross", "h-local-second"),
            );
          }
          return currentSnap;
        },
        "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
        "diagnostics.list": () => ({ entries: [], reportText: "" }),
        "v1.guidance.status": () => ({ ok: true, hostId: "local", status: { enabled: true, agents: [] } }),
        "v1.config.show": (p) => {
          const req = (p ?? {}) as { scope?: string; repoRoot?: string | null };
          return { ok: true, scope: req.scope ?? "repo", policy: currentSnap.policy };
        },
        "v1.config.save": (p) => {
          const req = (p ?? {}) as { hostId?: string; scope?: string; repoRoot?: string | null; expectHash?: string; patch?: Record<string, unknown> };
          saveCalls.push(req);
          return { ok: true, policy: currentSnap.policy, snapshot: currentSnap };
        },
        "v1.pause.set": () => ({ ok: true, snapshot: pauseReturnSnap ?? currentSnap }),
      },
      { initialStorage: { followWorkspace: true } },
    );
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };

    h.setup({ subscriptions: [] });
    await flush();
    selectMainTab(h.Panel(), "settings");
    await flush();

    selectSettingsScope(h.Panel(), "repo");
    await flush();
    const revCrossSel1 = findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
    (revCrossSel1.props["onChange"] as (v: string) => void)("require_cross");
    await flush();
    const tokenInput0 = findNodes(
      h.Panel(),
      (n) => (n.type === "Input" || n.type === "TextInput") && String(n.props["value"]) === "400000",
    )[0]!;
    (tokenInput0.props["onChange"] as (v: string) => void)("515000");
    await flush();

    const snapChildOwned = mkSnap(
      "local",
      "/worktrees/app/fix",
      "/worktrees/app/fix",
      ["/repos/app", "/worktrees/app/second"],
      mkPol("/worktrees/app/fix/.owlgate/policy.yaml", "require_cross", "h-child", 400_000),
    );
    currentSnap = snapChildOwned;
    h.emit("v1.snapshot.updated", snapChildOwned);
    await flush();
    expect(
      findNodes(
        h.Panel(),
        (n) => (n.type === "Input" || n.type === "TextInput") && String(n.props["value"]) === "515000",
      ),
    ).toHaveLength(1);
    selectSettingsScope(h.Panel(), "repo");
    await flush();
    expect(collectText(h.Panel())).toContain("当前范围有未保存的修改");
    const discardBtn1 = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "放弃修改")[0]!;
    await (discardBtn1.props["onPress"] as () => void)();
    await flush();

    const tokenInput1 = findNodes(
      h.Panel(),
      (n) => (n.type === "Input" || n.type === "TextInput") && String(n.props["value"]) === "400000",
    )[0]!;
    (tokenInput1.props["onChange"] as (v: string) => void)("500000");
    await flush();
    const saveBtn1 = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    await (saveBtn1.props["onPress"] as () => void)();
    await flush();
    expect(saveCalls[0]).toEqual(
      expect.objectContaining({
        scope: "repo",
        repoRoot: "/worktrees/app/fix",
        expectHash: "h-child",
        patch: { review: { rotate_after_tokens: 500000 } },
      }),
    );

    const revCrossSel2 = findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
    (revCrossSel2.props["onChange"] as (v: string) => void)("prefer_cross");
    await flush();
    const tokenInputChildDirty = findNodes(
      h.Panel(),
      (n) => (n.type === "Input" || n.type === "TextInput") && String(n.props["value"]) === "400000",
    )[0]!;
    (tokenInputChildDirty.props["onChange"] as (v: string) => void)("525000");
    await flush();

    const snapBackToPrimary = mkSnap(
      "local",
      "/worktrees/app/fix",
      "/repos/app",
      ["/worktrees/app/fix", "/worktrees/app/second"],
      mkPol("/repos/app/.owlgate/policy.yaml", "require_cross", "h-primary-2", 400_000),
    );
    currentSnap = snapBackToPrimary;
    pauseReturnSnap = snapBackToPrimary;
    const pauseBtn = findNodes(h.Panel(), (n) => n.type === "IconButton" && String(n.props["tooltip"] ?? "").includes("暂停"))[0]!;
    await (pauseBtn.props["onPress"] as () => void)();
    await flush();
    expect(
      findNodes(
        h.Panel(),
        (n) => (n.type === "Input" || n.type === "TextInput") && String(n.props["value"]) === "525000",
      ),
    ).toHaveLength(1);
    selectSettingsScope(h.Panel(), "repo");
    await flush();
    const discardBtn2 = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "放弃修改")[0]!;
    await (discardBtn2.props["onPress"] as () => void)();
    await flush();

    const tokenInput2 = findNodes(
      h.Panel(),
      (n) => (n.type === "Input" || n.type === "TextInput") && String(n.props["value"]) === "400000",
    )[0]!;
    (tokenInput2.props["onChange"] as (v: string) => void)("600000");
    await flush();
    const saveBtn2 = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    await (saveBtn2.props["onPress"] as () => void)();
    await flush();
    expect(saveCalls[1]).toEqual(
      expect.objectContaining({
        scope: "repo",
        repoRoot: "/repos/app",
        expectHash: "h-primary-2",
        patch: { review: { rotate_after_tokens: 600000 } },
      }),
    );

    snapRequests.length = 0;
    h.emit("v1.workspaceHost.changed", { hostId: "local", workspaceId: "ws-second", repoRoot: "/worktrees/app/second" });
    await flush();
    expect(snapRequests.some((r) => r.hostId === "local" && r.repoRoot === "/worktrees/app/second")).toBe(true);
    expect(h.atoms.get("settingsScope")?.value).toBe("/worktrees/app/second");

    const tokenInput3 = findNodes(
      h.Panel(),
      (n) => (n.type === "Input" || n.type === "TextInput") && String(n.props["value"]) === "400000",
    )[0]!;
    (tokenInput3.props["onChange"] as (v: string) => void)("450000");
    await flush();
    const saveBtn3 = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    await (saveBtn3.props["onPress"] as () => void)();
    await flush();
    expect(saveCalls[2]).toEqual(
      expect.objectContaining({
        hostId: "local",
        scope: "repo",
        repoRoot: "/worktrees/app/second",
        expectHash: "h-local-second",
      }),
    );

    currentSnap = mkSnap(
      "env:Gcp",
      "/worktrees/app/fix",
      "/worktrees/app/fix",
      ["/repos/app", "/worktrees/app/second"],
      mkPol("/worktrees/app/fix/.owlgate/policy.yaml", "prefer_cross", "h-gcp-fix"),
    );
    h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "ws-gcp-1", repoRoot: "/worktrees/app/fix" });
    await new Promise((r) => setTimeout(r, 650));
    await flush();
    selectSettingsScope(h.Panel(), "repo");
    await flush();
    snapRequests.length = 0;
    h.emit("v1.workspaceHost.changed", { hostId: "env:Gcp", workspaceId: "ws-gcp-2", repoRoot: "/worktrees/app/second" });
    await flush();
    expect(snapRequests.some((r) => r.hostId === "env:Gcp" && r.repoRoot === "/worktrees/app/second")).toBe(true);
    expect(h.atoms.get("settingsScope")?.value).toBe("/worktrees/app/second");
  });

  it("F1 & F2 (rev-a9f7d146): keeps active workspace separate from Settings scope on refresh/save and binds guarded save/unset/promote to baseline effective file", async () => {
    const mkPol = (
      repoLayer: string,
      maxRounds: number,
      repoHash: string,
      globalHash = "h-global",
    ): PolicySummaryView => ({
      source: "repo",
      path: repoLayer,
      crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
      review: {
        arbitrate_after: 3,
        max_rounds: maxRounds,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 15,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: repoLayer },
      fieldSources: { "cross_family.reviewer": "default", "review.max_rounds": "repo" },
      hashes: { global: globalHash, repo: repoHash },
    });

    const aChildPol = mkPol("/branches/a-child/.owlgate/policy.yaml", 6, "h-shared");
    const aPrimaryPol = mkPol("/repos/a-primary/.owlgate/policy.yaml", 6, "h-shared");
    const bPol = mkPol("/repos/b/.owlgate/policy.yaml", 4, "h-b");
    const globalPol: PolicySummaryView = {
      ...aChildPol,
      source: "global",
      path: "/home/dev/.config/owlgate/policy.yaml",
      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null },
      fieldSources: { "cross_family.reviewer": "global" },
      hashes: { global: "h-global", repo: null },
    };

    let aChildExists = true;
    const mkSnap = (hostId: string): V1PanelSnapshot => ({
      hostId,
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
      ],
      repos: [
        aChildExists
          ? { path: "/branches/a-child", name: "proj-a", aliasPaths: ["/repos/a-primary"], hasOverride: true }
          : { path: "/repos/a-primary", name: "proj-a", aliasPaths: ["/branches/a-child"], hasOverride: true },
        { path: "/repos/b", name: "proj-b", hasOverride: true },
      ],
      repoRoot: "/branches/a-child",
      pluginVersion: "1.9.0",
      cliVersion: "1.9.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      localCliPath: hostId === "local" ? "/usr/local/bin/owlgate" : null,
      connection: hostId === "local" ? "本机 CLI" : "配对环境 Gcp",
      presence: "online",
      paused: false,
      pipelines: [],
      policy: aChildExists ? aChildPol : aPrimaryPol,
      globalPolicy: globalPol,
      refreshedAt: "2026-12-08T00:00:00Z",
    });

    const snapReqs: Array<{ hostId?: string; repoRoot?: string | null; force?: boolean }> = [];
    const saveReqs: Array<Record<string, unknown>> = [];
    const unsetReqs: Array<Record<string, unknown>> = [];
    const promoteReqs: Array<Record<string, unknown>> = [];

    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-a-child", repoRoot: "/branches/a-child" }),
      "v1.snapshot": (p) => {
        const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; force?: boolean };
        snapReqs.push(req);
        return mkSnap(req.hostId ?? "local");
      },
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
      "diagnostics.list": () => ({ entries: [], reportText: "" }),
      "v1.guidance.status": () => ({ ok: true, hostId: "local", status: { enabled: true, agents: [] } }),
      "v1.config.show": (p) => {
        const req = (p ?? {}) as { scope?: string; repoRoot?: string | null };
        if (req.scope === "global") return { ok: true, scope: "global", policy: globalPol };
        if (req.repoRoot === "/repos/b") return { ok: true, scope: "repo", policy: bPol };
        return { ok: true, scope: "repo", policy: aChildExists ? aChildPol : aPrimaryPol };
      },
      "v1.config.save": (p) => {
        const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; expectPath?: string };
        saveReqs.push(req);
        const actualPath =
          req.repoRoot === "/repos/b"
            ? "/repos/b/.owlgate/policy.yaml"
            : aChildExists
              ? "/branches/a-child/.owlgate/policy.yaml"
              : "/repos/a-primary/.owlgate/policy.yaml";
        if (req.expectPath && req.expectPath !== actualPath) {
          return {
            ok: false,
            conflict: true,
            conflictKind: "target_path",
            error: "策略目标文件已变更，已重新读取当前有效策略",
            policy: aPrimaryPol,
            snapshot: mkSnap(req.hostId ?? "local"),
          };
        }
        return {
          ok: true,
          policy: req.repoRoot === "/repos/b" ? bPol : aChildExists ? aChildPol : aPrimaryPol,
          snapshot: mkSnap(req.hostId ?? "local"),
        };
      },
      "v1.config.unset": (p) => {
        const req = (p ?? {}) as { hostId?: string; expectPath?: string };
        unsetReqs.push(req);
        if (req.expectPath && !aChildExists && req.expectPath.includes("a-child")) {
          return {
            ok: false,
            conflict: true,
            conflictKind: "target_path",
            error: "策略目标文件已变更，已重新读取当前有效策略",
            policy: aPrimaryPol,
            snapshot: mkSnap(req.hostId ?? "local"),
          };
        }
        return { ok: true, policy: aPrimaryPol, snapshot: mkSnap(req.hostId ?? "local") };
      },
      "v1.config.promote": (p) => {
        const req = (p ?? {}) as { hostId?: string; expectRepoPath?: string };
        promoteReqs.push(req);
        if (req.expectRepoPath && !aChildExists && req.expectRepoPath.includes("a-child")) {
          return {
            ok: false,
            conflict: true,
            conflictKind: "target_path",
            error: "策略目标文件已变更，已重新读取当前有效策略",
            policy: aPrimaryPol,
            snapshot: mkSnap(req.hostId ?? "local"),
          };
        }
        return { ok: true, policy: aPrimaryPol, snapshot: mkSnap(req.hostId ?? "local") };
      },
    });
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };

    h.setup({ subscriptions: [] });
    await flush();
    selectMainTab(h.Panel(), "settings");
    await flush();

    snapReqs.length = 0;
    const refreshBtn = findNodes(h.Panel(), (n) => n.type === "IconButton" && String(n.props["tooltip"] ?? "").includes("刷新"))[0]!;
    await (refreshBtn.props["onPress"] as () => void)();
    await flush();
    expect(snapReqs).toEqual([expect.objectContaining({ hostId: "local", repoRoot: "/branches/a-child", force: true })]);

    selectSettingsScope(h.Panel(), "repo");
    await flush();
    expect(h.atoms.get("settingsScope")?.value).toBe("/branches/a-child");

    const maxRoundsInput = findNodes(
      h.Panel(),
      (n) => (n.type === "Input" || n.type === "TextInput") && String(n.props["value"]) === "6",
    )[0]!;
    (maxRoundsInput.props["onChange"] as (v: string) => void)("9");
    await flush();

    aChildExists = false;
    h.emit("v1.snapshot.updated", mkSnap("local"));
    await flush();

    const saveBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    await (saveBtn.props["onPress"] as () => void)();
    await flush();
    expect(saveReqs[0]).toEqual(
      expect.objectContaining({
        repoRoot: "/branches/a-child",
        expectHash: "h-shared",
        expectPath: "/branches/a-child/.owlgate/policy.yaml",
      }),
    );
    const treeAfterConflict = h.Panel();
    expect(collectText(treeAfterConflict)).toContain("策略目标文件已变更");
    expect(h.atoms.get("settingsScope")?.value).toBe("/repos/a-primary");
    expect(findNodes(treeAfterConflict, (n) => n.type === "Button" && collectText(n) === "保存")).toHaveLength(0);

    aChildExists = true;
    h.emit("v1.snapshot.updated", mkSnap("local"));
    await flush();
    selectSettingsScope(h.Panel(), "repo");
    await flush();
    aChildExists = false;
    const unsetBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n).includes("仓库覆盖"))[0]!;
    await (unsetBtn.props["onPress"] as () => void)();
    await flush();
    expect(unsetReqs[0]).toEqual(
      expect.objectContaining({
        repoRoot: "/branches/a-child",
        expectHash: "h-shared",
        expectPath: "/branches/a-child/.owlgate/policy.yaml",
      }),
    );
    expect(h.atoms.get("settingsScope")?.value).toBe("/repos/a-primary");
    void promoteReqs;
  });

  it("caches background-host v1.snapshot.updated pushes and isolates per-host presence/pause seq & rollback across host switches (Bugs A & B)", async () => {
    const basePol: PolicySummaryView = {
      source: "global",
      path: "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
      hashes: { global: "h-1", repo: null },
      review: {
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    };
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
    ];
    const mkRev = (caseId: string, branch: string) => ({
      caseId,
      repo: "owlgate",
      branch,
      worktreePath: "/repo",
      status: "pass" as const,
      verdictLabel: "PASS",
      round: 1,
      arbitrated: false,
      sameFamily: false,
      userSkipped: false,
      modelLabel: "codex/gpt-6.2-astra",
      agent: "codex",
      totalTokens: 1_000,
      durationMs: 5_000,
      running: false,
      sessionId: null,
      terminalHandle: null,
      startedAt: "2026-12-08T10:00:00Z",
      updatedAt: "2026-12-08T10:01:00Z",
    });
    const localSnap: V1PanelSnapshot = {
      hostId: "local",
      hosts,
      repos: [{ path: "/local/repo", name: "local-repo" }],
      repoRoot: "/local/repo",
      pluginVersion: "1.9.1",
      cliVersion: "1.9.1",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: rowsToPipelines([mkRev("loc-1", "feat/local-initial")]),
      policy: basePol,
      globalPolicy: basePol,
      lastSuccessAt: "2026-12-08T10:00:00Z",
      refreshedAt: "2026-12-08T10:00:00Z",
    };
    const gcpSnap: V1PanelSnapshot = {
      ...localSnap,
      hostId: "env:Gcp",
      repos: [{ path: "/home/dev/repo", name: "gcp-repo" }],
      repoRoot: "/home/dev/repo",
      pipelines: rowsToPipelines([mkRev("gcp-1", "feat/gcp-initial")]),
    };

    const liveSnapCalls: string[] = [];
    const recovery = Promise.withResolvers<V1PanelSnapshot>();
    let recovering = false;
    const presenceDeferredByHost = new Map<string, Array<(r: unknown) => void>>();
    const pauseDeferredByHost = new Map<string, Array<(r: unknown) => void>>();
    const h = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: null, repoRoot: null }),
        "v1.snapshot": (p) => {
          const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
          const hid = req.hostId ?? "local";
          if (!req.cachedOnly) liveSnapCalls.push(hid);
          if (recovering && hid === "env:Gcp") return req.cachedOnly ? null : recovery.promise;
          return hid === "env:Gcp" ? gcpSnap : localSnap;
        },
        "v2.delegation.grantLease": (p) => {
          const hid = ((p ?? {}) as { hostId?: string }).hostId ?? "local";
          return new Promise((r) => {
            const list = presenceDeferredByHost.get(hid) ?? [];
            list.push(r);
            presenceDeferredByHost.set(hid, list);
          });
        },
        "v1.delegation.revokeLease": (p) => {
          const hid = ((p ?? {}) as { hostId?: string }).hostId ?? "local";
          return new Promise((r) => {
            const list = presenceDeferredByHost.get(hid) ?? [];
            list.push(r);
            presenceDeferredByHost.set(hid, list);
          });
        },
        "v1.presence.set": (p) => {
          const hid = ((p ?? {}) as { hostId?: string }).hostId ?? "local";
          return new Promise((r) => {
            const list = presenceDeferredByHost.get(hid) ?? [];
            list.push(r);
            presenceDeferredByHost.set(hid, list);
          });
        },
        "v1.pause.set": (p) => {
          const hid = ((p ?? {}) as { hostId?: string }).hostId ?? "local";
          return new Promise((r) => {
            const list = pauseDeferredByHost.get(hid) ?? [];
            list.push(r);
            pauseDeferredByHost.set(hid, list);
          });
        },
      },
      { initialStorage: { activeHost: "env:Gcp" } },
    );
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    const selectHost = (target: string) => {
      pickHostThenFollow(h, target);
    };

    h.setup({ subscriptions: [] });
    await flush();
    expect(collectText(h.Panel())).toContain("feat/gcp-initial");

    selectHost("local");
    await flush();
    expect(collectText(h.Panel())).toContain("feat/local-initial");

    const gcpPushedSnap: V1PanelSnapshot = {
      ...gcpSnap,
      presence: "resting",
      pipelines: rowsToPipelines([
        mkRev("gcp-1", "feat/gcp-initial"),
        { ...mkRev("gcp-2", "feat/gcp-post-push"), updatedAt: "2026-12-08T10:02:00Z" },
      ]),
      refreshedAt: "2026-12-08T10:02:00Z",
    };
    h.emit("v1.snapshot.updated", gcpPushedSnap);
    await flush();
    expect(collectText(h.Panel())).toContain("feat/local-initial");
    expect(collectText(h.Panel())).not.toContain("feat/gcp-post-push");

    recovering = true;
    h.emit("v1.snapshot.updated", { ...gcpSnap, dataStale: true, hostError: "transient err" });
    await flush();

    liveSnapCalls.length = 0;
    selectHost("env:Gcp");
    await flush();
    expect(liveSnapCalls).toEqual(["env:Gcp"]);
    expect(collectText(h.Panel())).toContain("feat/gcp-post-push");
    expect(collectText(h.Panel())).not.toContain("结束托管");
    recovery.resolve(gcpPushedSnap);
    recovering = false;
    await flush();
    const gcpAfterPushText = collectText(h.Panel());
    expect(gcpAfterPushText).toContain("feat/gcp-post-push");
    expect(gcpAfterPushText).toContain("托管中");

    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "结束托管")[0]!.props["onPress"] as () => void)();
    selectHost("local");
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "托管")[0]!.props["onPress"] as () => void)();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "开始托管")[0]!.props["onPress"] as () => void)();

    presenceDeferredByHost.get("local")!.shift()!({
      ok: true,
      snapshot: { ...localSnap, presence: "resting" },
    });
    presenceDeferredByHost.get("env:Gcp")!.shift()!({
      ok: false,
      error: "gcp presence failed",
    });
    await flush();

    expect(collectText(h.Panel())).toContain("托管中");
    expect(collectText(h.Panel())).not.toContain("gcp presence failed");

    liveSnapCalls.length = 0;
    selectHost("env:Gcp");
    await flush();
    expect(liveSnapCalls).toHaveLength(0);
    expect(collectText(h.Panel())).toContain("托管中");

    (findNodes(h.Panel(), (n) => n.type === "IconButton" && String(n.props["tooltip"] ?? "").includes("暂停审查"))[0]!.props["onPress"] as () => void)();
    expect(findNodes(h.Panel(), (n) => n.type === "IconButton" && String(n.props["tooltip"] ?? "").includes("继续审查"))).toHaveLength(1);
    selectHost("local");
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "IconButton" && String(n.props["tooltip"] ?? "").includes("暂停审查"))[0]!.props["onPress"] as () => void)();
    pauseDeferredByHost.get("local")!.shift()!({
      ok: true,
      snapshot: { ...localSnap, presence: "resting", paused: true },
    });
    pauseDeferredByHost.get("env:Gcp")!.shift()!({
      ok: false,
      error: "gcp pause failed",
    });
    await flush();
    expect(findNodes(h.Panel(), (n) => n.type === "IconButton" && String(n.props["tooltip"] ?? "").includes("继续审查"))).toHaveLength(1);

    liveSnapCalls.length = 0;
    selectHost("env:Gcp");
    await flush();
    expect(liveSnapCalls).toHaveLength(0);
    expect(findNodes(h.Panel(), (n) => n.type === "IconButton" && String(n.props["tooltip"] ?? "").includes("暂停审查"))).toHaveLength(1);

    (findNodes(h.Panel(), (n) => n.type === "IconButton" && String(n.props["tooltip"] ?? "").includes("暂停审查"))[0]!.props["onPress"] as () => void)();
    selectHost("local");
    await flush();
    pauseDeferredByHost.get("env:Gcp")!.shift()!({
      ok: true,
      snapshot: { ...gcpPushedSnap, paused: true },
    });
    await flush();
    selectHost("env:Gcp");
    await flush();
    expect(findNodes(h.Panel(), (n) => n.type === "IconButton" && String(n.props["tooltip"] ?? "").includes("继续审查"))).toHaveLength(1);
  });

  it("handles same-host cross-project aliased worktree switch, fresh-cache cross-host hidden/alias canonicalization, push-protected double-toggle rollback, and background runHostAction cache + pendingAction isolation", async () => {
    const mkPol = (
      repoLayer: string | null,
      reviewerFamily: "prefer_cross" | "require_cross" | "any" = "prefer_cross",
      hash = "h-1",
    ): PolicySummaryView => ({
      source: repoLayer ? "repo" : "global",
      path: repoLayer ?? "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: reviewerFamily, oracle: "prefer_cross" },
      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: repoLayer },
      hashes: { global: "h-g", repo: repoLayer ? hash : null },
      review: {
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    });
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
    ];
    const localSnap: V1PanelSnapshot = {
      hostId: "local",
      hosts,
      repos: [
        { path: "/repos/main", name: "main", aliasPaths: ["/worktrees/main/wt1", "/worktrees/main/wt2"], hasOverride: true },
        { path: "/repos/other", name: "other", hasOverride: true },
      ],
      repoRoot: "/repos/other",
      pluginVersion: PLUGIN_VERSION,
      cliVersion: PLUGIN_VERSION,
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [],
      policy: mkPol("/repos/other/.owlgate/policy.yaml", "prefer_cross", "h-other"),
      globalPolicy: mkPol(null),
      lastSuccessAt: "2026-12-08T10:00:00Z",
      refreshedAt: "2026-12-08T10:00:00Z",
    };
    const gcpSnap: V1PanelSnapshot = {
      ...localSnap,
      hostId: "env:Gcp",
      repos: [
        { path: "/gcp/app", name: "app", aliasPaths: ["/gcp/wt-alias"], hasOverride: true },
        { path: "/gcp/other", name: "gcp-other", hasOverride: true },
      ],
      hiddenRepoPaths: ["/gcp/hidden-folder"],
      repoRoot: "/gcp/hidden-folder",
      cliVersion: "1.8.0",
      cliUpdateAvailable: true,
      policy: mkPol("/gcp/app/.owlgate/policy.yaml", "prefer_cross", "h-gcp-app"),
      globalPolicy: mkPol(null),
    };

    const configShowCalls: Array<{ hostId?: string; scope?: string; repoRoot?: string }> = [];
    const configSaveCalls: Array<{
      hostId?: string;
      scope?: string;
      repoRoot?: string;
      expectPath?: string;
      expectHash?: string;
      patch?: Record<string, unknown>;
    }> = [];
    const presenceResolvers: Array<(r: unknown) => void> = [];
    let resolveCheckUpdate: ((r: unknown) => void) | null = null;
    let resolveLocalSave: ((r: unknown) => void) | null = null;
    let holdNextSave = false;
    let holdNextLocalMainSnap = false;
    const heldLocalMainSnapResolvers: Array<() => void> = [];
    let liveSnapCalls: string[] = [];

    const hashForRepo = (repoRoot: string | undefined): string => {
      if (repoRoot === "/repos/main") return "h-main";
      if (repoRoot === "/repos/other") return "h-other";
      if (repoRoot === "/gcp/app") return "h-gcp-app";
      if (repoRoot === "/gcp/other") return "h-gcp-other";
      return "h-1";
    };

    const h = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "loc::/repos/other", repoRoot: "/repos/other" }),
        "v1.snapshot": (p) => {
          const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; cachedOnly?: boolean };
          const hid = req.hostId ?? "local";
          if (!req.cachedOnly) liveSnapCalls.push(hid);
          if (hid === "env:Gcp") {
            if (req.repoRoot === "/gcp/wt-alias") {
              return {
                ...gcpSnap,
                repoRoot: "/gcp/wt-alias",
                policy: mkPol("/gcp/app/.owlgate/policy.yaml", "prefer_cross", "h-gcp-app"),
              };
            }
            return gcpSnap;
          }
          if (req.repoRoot === "/worktrees/main/wt1" || req.repoRoot === "/worktrees/main/wt2") {
            const snapForWt: V1PanelSnapshot = {
              ...localSnap,
              repoRoot: req.repoRoot,
              policy: mkPol("/repos/main/.owlgate/policy.yaml", "prefer_cross", "h-main"),
            };
            if (holdNextLocalMainSnap) {
              holdNextLocalMainSnap = false;
              return new Promise<V1PanelSnapshot>((resolve) => {
                heldLocalMainSnapResolvers.push(() => resolve(snapForWt));
              });
            }
            return snapForWt;
          }
          return localSnap;
        },
        "v1.config.show": (p) => {
          const req = (p ?? {}) as { hostId?: string; scope?: string; repoRoot?: string };
          configShowCalls.push(req);
          return {
            ok: true,
            scope: req.scope ?? "repo",
            policy: mkPol(
              req.scope === "global" ? null : `${req.repoRoot ?? "/repos/main"}/.owlgate/policy.yaml`,
              "prefer_cross",
              hashForRepo(req.repoRoot),
            ),
          };
        },
        "v1.models.list": (p) => ({ ok: true, hostId: (p as { hostId?: string })?.hostId ?? "local", models: [] }),
        "diagnostics.list": () => ({ entries: [], reportText: "" }),
        "v1.guidance.status": (p) => ({ ok: true, hostId: (p as { hostId?: string })?.hostId ?? "local", status: { enabled: true, agents: [] } }),
        "v2.delegation.grantLease": () => new Promise((r) => { presenceResolvers.push(r); }),
        "v1.delegation.revokeLease": () => new Promise((r) => { presenceResolvers.push(r); }),
        "v1.presence.set": () => new Promise((r) => { presenceResolvers.push(r); }),
        "v1.checkUpdate": () => new Promise((r) => { resolveCheckUpdate = r; }),
        "v1.config.save": (p) => {
          const req = (p ?? {}) as {
            hostId?: string;
            scope?: string;
            repoRoot?: string;
            expectPath?: string;
            expectHash?: string;
            patch?: Record<string, unknown>;
          };
          configSaveCalls.push(req);
          if (holdNextSave) {
            return new Promise((r) => { resolveLocalSave = r; });
          }
          const cfPatch = req.patch?.["cross_family"] as { reviewer?: "prefer_cross" | "require_cross" | "any" } | undefined;
          const nextPol = mkPol(
            req.scope === "global" ? null : `${req.repoRoot ?? "/repos/main"}/.owlgate/policy.yaml`,
            cfPatch?.reviewer ?? "prefer_cross",
            `${hashForRepo(req.repoRoot)}-next`,
          );
          return {
            ok: true,
            policy: nextPol,
            snapshot: req.hostId === "env:Gcp" ? gcpSnap : localSnap,
          };
        },
      },
      { initialStorage: { followWorkspace: true, panelTab: "settings", settingsTab: "review", settingsScope: "/repos/other" } },
    );
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    const selectHost = (target: string) => {
      pickHostThenFollow(h, target);
    };

    h.setup({ subscriptions: [] });
    await flush();
    expect(h.atoms.get("settingsScope")?.value).toBe("/repos/other");

    configShowCalls.length = 0;
    configSaveCalls.length = 0;
    holdNextLocalMainSnap = true;
    h.emit("v1.workspaceHost.changed", {
      hostId: "local",
      workspaceId: "loc::/worktrees/main/wt1",
      repoRoot: "/worktrees/main/wt1",
      worktreePath: "/worktrees/main/wt1",
    });
    await flush();
    expect(heldLocalMainSnapResolvers).toHaveLength(1);
    const lockedWhileFirstInFlight = findNodes(
      h.Panel(),
      (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略",
    )[0]!;
    expect(lockedWhileFirstInFlight.props["disabled"]).toBe(true);
    h.emit("v1.workspaceHost.changed", {
      hostId: "local",
      workspaceId: "loc::/worktrees/main/wt2",
      repoRoot: "/worktrees/main/wt2",
      worktreePath: "/worktrees/main/wt2",
    });
    await flush();
    heldLocalMainSnapResolvers.shift()!();
    await flush();
    expect(h.atoms.get("settingsScope")?.value).toBe("/repos/main");
    expect(configShowCalls).toContainEqual(
      expect.objectContaining({ hostId: "local", scope: "repo", repoRoot: "/repos/main" }),
    );
    const mainRevCrossSel = findNodes(
      h.Panel(),
      (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略",
    )[0]!;
    expect(mainRevCrossSel.props["disabled"]).toBeFalsy();
    (mainRevCrossSel.props["onChange"] as (v: string) => void)("require_cross");
    await flush();
    const mainSaveBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    expect(mainSaveBtn.props["disabled"]).toBeFalsy();
    (mainSaveBtn.props["onPress"] as () => void)();
    await flush();
    expect(configSaveCalls[0]).toEqual(
      expect.objectContaining({
        hostId: "local",
        scope: "repo",
        repoRoot: "/repos/main",
        expectPath: "/repos/main/.owlgate/policy.yaml",
        expectHash: "h-main",
        patch: { cross_family: { reviewer: "require_cross" } },
      }),
    );

    selectHost("env:Gcp");
    await flush();
    h.emit("v1.workspaceHost.changed", {
      hostId: "env:Gcp",
      workspaceId: "gcp::/gcp/other",
      repoRoot: "/gcp/other",
      worktreePath: "/gcp/other",
    });
    await flush();
    selectSettingsScope(h.Panel(), "repo");
    await flush();
    configShowCalls.length = 0;
    configSaveCalls.length = 0;
    h.emit("v1.workspaceHost.changed", {
      hostId: "env:Gcp",
      workspaceId: "gcp::/gcp/wt-alias",
      repoRoot: "/gcp/wt-alias",
      worktreePath: "/gcp/wt-alias",
    });
    await flush();
    expect(h.atoms.get("settingsScope")?.value).toBe("/gcp/app");
    expect(configShowCalls).toContainEqual(
      expect.objectContaining({ hostId: "env:Gcp", scope: "repo", repoRoot: "/gcp/app" }),
    );
    const gcpRevCrossSel = findNodes(
      h.Panel(),
      (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略",
    )[0]!;
    expect(gcpRevCrossSel.props["disabled"]).toBeFalsy();
    (gcpRevCrossSel.props["onChange"] as (v: string) => void)("require_cross");
    await flush();
    const gcpSaveBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    expect(gcpSaveBtn.props["disabled"]).toBeFalsy();
    (gcpSaveBtn.props["onPress"] as () => void)();
    await flush();
    expect(configSaveCalls[0]).toEqual(
      expect.objectContaining({
        hostId: "env:Gcp",
        scope: "repo",
        repoRoot: "/gcp/app",
        expectPath: "/gcp/app/.owlgate/policy.yaml",
        expectHash: "h-gcp-app",
        patch: { cross_family: { reviewer: "require_cross" } },
      }),
    );

    selectHost("local");
    await flush();
    selectSettingsScope(h.Panel(), "repo");
    await flush();
    configShowCalls.length = 0;
    h.emit("v1.workspaceHost.changed", {
      hostId: "env:Gcp",
      workspaceId: "gcp::/gcp/hidden-folder",
      repoRoot: "/gcp/hidden-folder",
      worktreePath: "/gcp/hidden-folder",
    });
    await flush();
    expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");
    expect(h.atoms.get("settingsScope")?.value).toBe("__global__");
    expect(configShowCalls.some((c) => c.repoRoot === "/gcp/hidden-folder")).toBe(false);

    holdNextSave = true;
    pickTab(h.Panel(), "system");
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "检查更新")[0]!.props["onPress"] as () => void)();
    selectHost("local");
    await flush();
    pickTab(h.Panel(), "review");
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!.props["onChange"] as (v: string) => void)("require_cross");
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
    await flush();
    expect(collectText(h.Panel())).toContain("同步中…");

    resolveCheckUpdate!({
      ok: true,
      message: "已是最新",
      snapshot: { ...gcpSnap, cliVersion: PLUGIN_VERSION, cliUpdateAvailable: false },
    });
    await flush();
    expect(collectText(h.Panel())).toContain("同步中…");
    resolveLocalSave!({ ok: true, policy: mkPol(null, "require_cross"), snapshot: { ...localSnap, globalPolicy: mkPol(null, "require_cross") } });
    await flush();

    liveSnapCalls = [];
    selectHost("env:Gcp");
    await flush();
    expect(liveSnapCalls).toHaveLength(0);
    expect(collectText(h.Panel())).toContain(`v${PLUGIN_VERSION}`);
    expect(collectText(h.Panel())).not.toContain("升级");

    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "托管")[0]!.props["onPress"] as () => void)();
    expect(collectText(h.Panel())).toContain("开始托管");
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "开始托管")[0]!.props["onPress"] as () => void)();
    presenceResolvers[0]!({ ok: true, snapshot: { ...gcpSnap, cliVersion: PLUGIN_VERSION, cliUpdateAvailable: false, presence: "resting" } });
    await flush();
    expect(collectText(h.Panel())).toContain("托管中");
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "结束托管")[0]!.props["onPress"] as () => void)();
    presenceResolvers[1]!({ ok: false, error: "network blip" });
    await flush();
    expect(collectText(h.Panel())).toContain("托管中");
    expect(collectText(h.Panel())).toContain("network blip");
  });

  it("F2 (rev-c6c4fc08): reschedules pending paired-host refresh across same-host workspace clicks within 600ms on Reviewer, Oracle, and Settings while keeping 0 reads for fresh hosts", async () => {
    const mkPol = (repoLayer: string | null, hash = "h-1"): PolicySummaryView => ({
      source: repoLayer ? "repo" : "global",
      path: repoLayer ?? "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: repoLayer },
      hashes: { global: "h-g", repo: repoLayer ? hash : null },
      review: {
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    });
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
    ];
    const localSnap: V1PanelSnapshot = {
      hostId: "local",
      hosts,
      repos: [{ path: "/local/repo", name: "local-repo", hasOverride: true }],
      repoRoot: "/local/repo",
      pluginVersion: "1.9.1",
      cliVersion: "1.9.1",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [],
      policy: mkPol("/local/repo/.owlgate/policy.yaml", "h-loc"),
      globalPolicy: mkPol(null),
      lastSuccessAt: "2026-12-08T10:00:00Z",
      refreshedAt: "2026-12-08T10:00:00Z",
    };
    const mkGcpSnap = (repoRoot: string): V1PanelSnapshot => ({
      ...localSnap,
      hostId: "env:Gcp",
      repos: [
        { path: "/gcp/wt1", name: "wt1", hasOverride: true },
        { path: "/gcp/wt2", name: "wt2", hasOverride: true },
      ],
      repoRoot,
      policy: mkPol(`${repoRoot}/.owlgate/policy.yaml`, `h-${repoRoot}`),
    });

    const liveSnapCalls: Array<{ hostId?: string; repoRoot?: string | null }> = [];
    const configShowCalls: Array<{ hostId?: string; scope?: string; repoRoot?: string }> = [];
    const visibleAtom = { value: true };
    const h = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({
          hostId: "local",
          workspaceId: "loc::/local/repo",
          repoRoot: "/local/repo",
          worktreePath: "/local/repo",
        }),
        "v1.snapshot": (p) => {
          const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; cachedOnly?: boolean };
          const hid = req.hostId ?? "local";
          if (req.cachedOnly) {
            return hid === "env:Gcp" ? mkGcpSnap("/gcp/wt1") : localSnap;
          }
          liveSnapCalls.push({ hostId: hid, repoRoot: req.repoRoot ?? null });
          return hid === "env:Gcp" ? mkGcpSnap(req.repoRoot ?? "/gcp/wt1") : localSnap;
        },
        "v1.config.show": (p) => {
          const req = (p ?? {}) as { hostId?: string; scope?: string; repoRoot?: string };
          configShowCalls.push(req);
          return {
            ok: true,
            scope: req.scope ?? "repo",
            policy: mkPol(
              req.scope === "global" ? null : `${req.repoRoot ?? "/gcp/wt2"}/.owlgate/policy.yaml`,
              `h-${req.repoRoot ?? "global"}`,
            ),
          };
        },
        "v1.models.list": (p) => ({ ok: true, hostId: (p as { hostId?: string })?.hostId ?? "local", models: [] }),
        "diagnostics.list": () => ({ entries: [], reportText: "" }),
        "v1.guidance.status": (p) => ({ ok: true, hostId: (p as { hostId?: string })?.hostId ?? "local", status: { enabled: true, agents: [] } }),
      },
      { initialStorage: { followWorkspace: true } },
    );
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    const isRefreshDisabled = () =>
      Boolean(
        findNodes(h.Panel(), (n) => n.type === "IconButton" && String(n.props["tooltip"] ?? "").includes("刷新"))[0]
          ?.props["disabled"],
      );

    vi.useFakeTimers();
    const subs: Array<{ dispose(): void }> = [];
    try {
      (h.setup as (ctx: { visible: unknown; subscriptions: unknown[] }) => void)({
        visible: visibleAtom,
        subscriptions: subs,
      });
      await flush();

      liveSnapCalls.length = 0;
      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Gcp",
        workspaceId: "gcp::/gcp/wt1",
        repoRoot: "/gcp/wt1",
        worktreePath: "/gcp/wt1",
      });
      await flush();
      expect(isRefreshDisabled()).toBe(true);
      vi.advanceTimersByTime(200);
      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Gcp",
        workspaceId: "gcp::/gcp/wt2",
        repoRoot: "/gcp/wt2",
        worktreePath: "/gcp/wt2",
      });
      await flush();
      vi.advanceTimersByTime(450);
      await flush();
      expect(liveSnapCalls).toHaveLength(0);
      vi.advanceTimersByTime(200);
      await flush();
      expect(liveSnapCalls).toEqual([{ hostId: "env:Gcp", repoRoot: "/gcp/wt2" }]);
      expect(isRefreshDisabled()).toBe(false);

      h.emit("v1.workspaceHost.changed", {
        hostId: "local",
        workspaceId: "loc::/local/repo",
        repoRoot: "/local/repo",
        worktreePath: "/local/repo",
      });
      await flush();
      liveSnapCalls.length = 0;
      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Gcp",
        workspaceId: "gcp::/gcp/wt1",
        repoRoot: "/gcp/wt1",
        worktreePath: "/gcp/wt1",
      });
      await flush();
      vi.advanceTimersByTime(150);
      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Gcp",
        workspaceId: "gcp::/gcp/wt2",
        repoRoot: "/gcp/wt2",
        worktreePath: "/gcp/wt2",
      });
      await flush();
      vi.advanceTimersByTime(700);
      await flush();
      expect(liveSnapCalls).toHaveLength(0);
      expect(isRefreshDisabled()).toBe(false);

      selectMainTab(h.Panel(), "oracle");
      h.emit("v1.workspaceHost.changed", {
        hostId: "local",
        workspaceId: "loc::/local/repo",
        repoRoot: "/local/repo",
        worktreePath: "/local/repo",
      });
      await flush();
      vi.advanceTimersByTime(50_000);
      liveSnapCalls.length = 0;
      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Gcp",
        workspaceId: "gcp::/gcp/wt1",
        repoRoot: "/gcp/wt1",
        worktreePath: "/gcp/wt1",
      });
      await flush();
      vi.advanceTimersByTime(250);
      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Gcp",
        workspaceId: "gcp::/gcp/wt2",
        repoRoot: "/gcp/wt2",
        worktreePath: "/gcp/wt2",
      });
      await flush();
      vi.advanceTimersByTime(650);
      await flush();
      expect(liveSnapCalls).toEqual([{ hostId: "env:Gcp", repoRoot: "/gcp/wt2" }]);
      expect(isRefreshDisabled()).toBe(false);

      selectMainTab(h.Panel(), "settings");
      await flush();
      h.emit("v1.workspaceHost.changed", {
        hostId: "local",
        workspaceId: "loc::/local/repo",
        repoRoot: "/local/repo",
        worktreePath: "/local/repo",
      });
      await flush();
      vi.advanceTimersByTime(700);
      await flush();
      selectSettingsScope(h.Panel(), "repo");
      await flush();
      vi.advanceTimersByTime(50_000);
      liveSnapCalls.length = 0;
      configShowCalls.length = 0;
      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Gcp",
        workspaceId: "gcp::/gcp/wt1",
        repoRoot: "/gcp/wt1",
        worktreePath: "/gcp/wt1",
      });
      await flush();
      vi.advanceTimersByTime(200);
      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Gcp",
        workspaceId: "gcp::/gcp/wt2",
        repoRoot: "/gcp/wt2",
        worktreePath: "/gcp/wt2",
      });
      await flush();
      vi.advanceTimersByTime(650);
      await flush();
      expect(liveSnapCalls).toEqual([{ hostId: "env:Gcp", repoRoot: "/gcp/wt2" }]);
      expect(h.atoms.get("settingsScope")?.value).toBe("/gcp/wt2");
      expect(configShowCalls).toContainEqual(
        expect.objectContaining({ hostId: "env:Gcp", scope: "repo", repoRoot: "/gcp/wt2" }),
      );
      expect(isRefreshDisabled()).toBe(false);
      const revCrossSel = findNodes(
        h.Panel(),
        (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略",
      )[0]!;
      expect(revCrossSel.props["disabled"]).toBeFalsy();

      const h2LiveCalls: Array<{ hostId?: string; repoRoot?: string | null }> = [];
      const h2ConfigShowCalls: Array<{ hostId?: string; scope?: string; repoRoot?: string }> = [];
      let h2HoldModels = false;
      let h2ReleaseModels: (() => void) | null = null;
      const h2 = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({
            hostId: "local",
            workspaceId: "loc::/local/repo",
            repoRoot: "/local/repo",
            worktreePath: "/local/repo",
          }),
          "v1.snapshot": (p) => {
            const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; cachedOnly?: boolean };
            const hid = req.hostId ?? "local";
            if (req.cachedOnly) return hid === "env:Gcp" ? mkGcpSnap("/gcp/wt1") : localSnap;
            h2LiveCalls.push({ hostId: hid, repoRoot: req.repoRoot ?? null });
            return hid === "env:Gcp" ? mkGcpSnap(req.repoRoot ?? "/gcp/wt1") : localSnap;
          },
          "v1.config.show": (p) => {
            const req = (p ?? {}) as { hostId?: string; scope?: string; repoRoot?: string };
            h2ConfigShowCalls.push(req);
            return {
              ok: true,
              scope: req.scope ?? "repo",
              policy: mkPol(
                req.scope === "global" ? null : `${req.repoRoot ?? "/gcp/wt2"}/.owlgate/policy.yaml`,
                `h-${req.repoRoot ?? "global"}`,
              ),
            };
          },
          "v1.models.list": (p) => {
            const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
            if (req.cachedOnly && h2HoldModels) {
              h2HoldModels = false;
              return new Promise((resolve) => {
                h2ReleaseModels = () =>
                  resolve({ ok: true, hostId: req.hostId ?? "local", models: [], cached: false });
              });
            }
            return { ok: true, hostId: req.hostId ?? "local", models: [] };
          },
          "diagnostics.list": () => ({ entries: [], reportText: "" }),
          "v1.guidance.status": (p) => ({ ok: true, hostId: (p as { hostId?: string })?.hostId ?? "local", status: { enabled: true, agents: [] } }),
        },
        { initialStorage: { followWorkspace: true } },
      );
      const h2Subs: Array<{ dispose(): void }> = [];
      try {
        (h2.setup as (ctx: { visible: unknown; subscriptions: unknown[] }) => void)({
          visible: { value: true },
          subscriptions: h2Subs,
        });
        await flush();
        h2.emit("v1.workspaceHost.changed", {
          hostId: "env:Gcp",
          workspaceId: "gcp::/gcp/wt1",
          repoRoot: "/gcp/wt1",
          worktreePath: "/gcp/wt1",
        });
        await flush();
        vi.advanceTimersByTime(650);
        await flush();
        h2.emit("v1.workspaceHost.changed", {
          hostId: "local",
          workspaceId: "loc::/local/repo",
          repoRoot: "/local/repo",
          worktreePath: "/local/repo",
        });
        await flush();
        selectMainTab(h2.Panel(), "settings");
        await flush();
        selectSettingsScope(h2.Panel(), "repo");
        await flush();
        vi.advanceTimersByTime(50_000);
        h2LiveCalls.length = 0;
        h2ConfigShowCalls.length = 0;
        h2HoldModels = true;
        h2.emit("v1.workspaceHost.changed", {
          hostId: "env:Gcp",
          workspaceId: "gcp::/gcp/wt1",
          repoRoot: "/gcp/wt1",
          worktreePath: "/gcp/wt1",
        });
        await flush();
        expect(h2ReleaseModels).not.toBeNull();
        h2.emit("v1.workspaceHost.changed", {
          hostId: "env:Gcp",
          workspaceId: "gcp::/gcp/wt2",
          repoRoot: "/gcp/wt2",
          worktreePath: "/gcp/wt2",
        });
        await flush();
        expect(h2ConfigShowCalls).toHaveLength(0);
        h2ReleaseModels!();
        await flush();
        vi.advanceTimersByTime(650);
        await flush();
        expect(h2LiveCalls).toEqual([{ hostId: "env:Gcp", repoRoot: "/gcp/wt2" }]);
        expect(h2.atoms.get("settingsScope")?.value).toBe("/gcp/wt2");
        expect(h2ConfigShowCalls).toContainEqual(
          expect.objectContaining({ hostId: "env:Gcp", scope: "repo", repoRoot: "/gcp/wt2" }),
        );
      } finally {
        for (const s of h2Subs) s.dispose();
      }
    } finally {
      for (const s of subs) s.dispose();
      vi.useRealTimers();
    }
  });

  it("F3 (rev-c6c4fc08): synchronizes worker activeHost on panel cache-hit switches (manual & auto-follow) so local agent.status.changed reaches the panel and reverse switches update worker host", async () => {
    const tmpDir = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-f3-integration-")));
    const dbPath = join(tmpDir, "v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      const workerHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const workerEvents = new Map<string, () => Promise<void>>();
      const workerStorage = new Map<string, unknown>([["activeHost", "env:Gcp"]]);
      let releaseSlowStartupHostGet: (() => void) | null = null;
      let heldInitialHostGet = false;
      let remoteStatusCalls = 0;
      let panelPushCount = 0;
      let emitToPanel: ((event: string, payload: unknown) => void) | null = null;

      createPluginWorker({
        v1DbPath: dbPath,
        agentDebounceMs: 10,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/home/dev/gcp-repo", name: "gcp-repo" }],
          runRemote: async (_env, args) => {
            if (args[0] === "status") {
              remoteStatusCalls += 1;
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: "1.9.1",
                    presence: "online",
                    paused: false,
                    delegation: { presence: "online", route: "default_online" },
                    pipelines: [],
                    policy: {
                      ok: true,
                      source: "global",
                      path: "/home/dev/.config/owlgate/policy.yaml",
                      hashes: { global: "h-gcp", repo: null },
                      policy: {
                        version: 1,
                        review: {
                          arbitrate_after: 3,
                          max_rounds: 6,
                          rotate_after_rounds: 3,
                          rotate_after_tokens: 400_000,
                          timeout_minutes: 30,
                        },
                        roles: { oracle: [], reviewer: [] },
                        rules: [{ default: null, then: { action: "review" } }],
                      },
                    },
                  },
                },
              };
            }
            return { ok: false, output: null, error: `unexpected ${args.join(" ")}` };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: {
          handle: (m, fn) => {
            workerHandlers.set(m, fn as (req?: unknown) => Promise<unknown>);
          },
          post: (event, payload) => {
            if (event === "v1.snapshot.updated") panelPushCount += 1;
            emitToPanel?.(event, payload);
          },
        },
        hooks: { on: () => {} },
        events: {
          on: (ev, fn) => {
            workerEvents.set(ev, fn as () => Promise<void>);
          },
        },
        storage: {
          get: async (k) => {
            if (k === "activeHost" && !heldInitialHostGet) {
              heldInitialHostGet = true;
              await new Promise<void>((resolve) => {
                releaseSlowStartupHostGet = resolve;
              });
              return "env:Gcp";
            }
            return workerStorage.get(k) ?? null;
          },
          set: async (k, v) => {
            workerStorage.set(k, v);
          },
        },
      });

      const rpcLog: Array<{ method: string; payload: unknown }> = [];
      const forward = (method: string) => async (payload?: unknown) => {
        rpcLog.push({ method, payload });
        const fn = workerHandlers.get(method);
        return fn ? fn(payload) : null;
      };
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": forward("v1.workspaceHost"),
          "v1.activeHost.set": forward("v1.activeHost.set"),
          "v1.snapshot": forward("v1.snapshot"),
          "v1.models.list": forward("v1.models.list"),
          "v1.config.show": forward("v1.config.show"),
        },
        { initialStorage: { followWorkspace: true } },
      );
      emitToPanel = (event, payload) => h.emit(event, payload);

      const flush = async () => {
        for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r));
      };
      const selectHost = (target: string) => {
        pickHostThenFollow(h, target);
      };

      h.setup({ subscriptions: [] });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("local");
      const releaseStartupGet = releaseSlowStartupHostGet as (() => void) | null;
      expect(releaseStartupGet).not.toBeNull();
      releaseStartupGet!();
      await flush();
      const pushesBeforeStartupCheck = panelPushCount;
      await workerEvents.get("agent.status.changed")!();
      await new Promise((r) => setTimeout(r, 40));
      await flush();
      expect(panelPushCount).toBeGreaterThan(pushesBeforeStartupCheck);

      selectHost("env:Gcp");
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");
      expect(remoteStatusCalls).toBe(1);
      expect(workerStorage.get("activeHost")).toBe("env:Gcp");

      rpcLog.length = 0;
      selectHost("local");
      await flush();
      expect(rpcLog.filter((r) => r.method === "v1.snapshot")).toHaveLength(0);
      expect(rpcLog).toContainEqual(
        expect.objectContaining({ method: "v1.activeHost.set", payload: expect.objectContaining({ hostId: "local" }) }),
      );
      expect(remoteStatusCalls).toBe(1);
      expect(workerStorage.get("activeHost")).toBe("local");

      const nowIso = new Date().toISOString();
      store.upsertCase({
        caseId: "case-f3-manual",
        role: "reviewer",
        kind: "review",
        repo: "owlgate",
        branch: "feat/live-after-cached-local",
        worktreePath: tmpDir,
        status: "running",
        round: 1,
        baseSha: "aaa",
        lastReviewedSha: null,
        planPath: null,
        planHash: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      await workerEvents.get("agent.status.changed")!();
      await new Promise((r) => setTimeout(r, 40));
      await flush();
      expect(collectText(h.Panel())).toContain("feat/live-after-cached-local");

      rpcLog.length = 0;
      selectHost("env:Gcp");
      await flush();
      expect(rpcLog.filter((r) => r.method === "v1.snapshot")).toHaveLength(0);
      expect(remoteStatusCalls).toBe(1);
      expect(workerStorage.get("activeHost")).toBe("env:Gcp");
      const pushesBeforeIgnoredEvent = panelPushCount;
      await workerEvents.get("agent.status.changed")!();
      await flush();
      expect(panelPushCount).toBe(pushesBeforeIgnoredEvent);

      rpcLog.length = 0;
      h.emit("v1.workspaceHost.changed", {
        hostId: "local",
        workspaceId: `loc::${tmpDir}`,
        repoRoot: tmpDir,
        worktreePath: tmpDir,
      });
      await flush();
      expect(rpcLog.filter((r) => r.method === "v1.snapshot")).toHaveLength(0);
      expect(workerStorage.get("activeHost")).toBe("local");
      store.upsertCase({
        caseId: "case-f3-auto",
        role: "reviewer",
        kind: "review",
        repo: "owlgate",
        branch: "feat/live-after-autofollow-local",
        worktreePath: tmpDir,
        status: "running",
        round: 1,
        baseSha: "ccc",
        lastReviewedSha: null,
        planPath: null,
        planHash: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      await workerEvents.get("agent.status.changed")!();
      await new Promise((r) => setTimeout(r, 40));
      await flush();
      expect(collectText(h.Panel())).toContain("feat/live-after-autofollow-local");

      rpcLog.length = 0;
      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Gcp",
        workspaceId: "gcp::/home/dev/gcp-repo",
        repoRoot: "/home/dev/gcp-repo",
        worktreePath: "/home/dev/gcp-repo",
      });
      await flush();
      expect(rpcLog.filter((r) => r.method === "v1.snapshot")).toHaveLength(0);
      expect(remoteStatusCalls).toBe(1);
      expect(workerStorage.get("activeHost")).toBe("env:Gcp");
      const pushesAfterReverseAuto = panelPushCount;
      await workerEvents.get("agent.status.changed")!();
      await flush();
      expect(panelPushCount).toBe(pushesAfterReverseAuto);
    } finally {
      store.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rev-21617146 F1: preserves dirty global & repo Settings drafts across automatic workspace host changes while Reviewer or Oracle is open", async () => {
    const flush = async () => {
      for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r));
    };
    const makePolicy = (
      source: "global" | "repo",
      path: string,
      globalHash: string,
      repoHash: string | null,
      reviewerFamily: "prefer_cross" | "require_cross" | "any" = "prefer_cross",
    ): PolicySummaryView => ({
      source,
      path,
      layers: { global: "/cfg/policy.yaml", repo: repoHash ? path : null },
      hashes: { global: globalHash, repo: repoHash },
      fieldSources: { "cross_family.reviewer": source },
      crossFamily: { reviewer: reviewerFamily, oracle: "prefer_cross" },
      review: {
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    });

    const gcpGlobalPol = makePolicy("global", "/home/dev/.config/owlgate/policy.yaml", "GGH1", null, "prefer_cross");
    const gcpRepoPol = makePolicy("repo", "/home/dev/gcp-repo/.owlgate/policy.yaml", "GGH1", "GRH1", "prefer_cross");
    const localGlobalPol = makePolicy("global", "/Users/lin/.config/owlgate/policy.yaml", "LGH1", null, "prefer_cross");

    const makeSnap = (hostId: string): V1PanelSnapshot => ({
      hostId,
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
      ],
      repoRoot: hostId === "local" ? "/Users/lin/local-repo" : "/home/dev/gcp-repo",
      repos:
        hostId === "local"
          ? [{ path: "/Users/lin/local-repo", name: "local-repo" }]
          : [{ path: "/home/dev/gcp-repo", name: "gcp-repo", hasOverride: true }],
      pluginVersion: "1.9.1",
      cliVersion: "1.9.1",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [],
      policy: hostId === "local" ? localGlobalPol : gcpRepoPol,
      globalPolicy: hostId === "local" ? localGlobalPol : gcpGlobalPol,
      refreshedAt: "2026-12-08T15:00:00.000Z",
      lastSuccessAt: "2026-12-08T15:00:00.000Z",
      dataStale: false,
      hostError: null,
    });

    const saveCalls: Array<Record<string, unknown>> = [];
    const h = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({
          hostId: "local",
          workspaceId: "loc::/Users/lin/local-repo",
          repoRoot: "/Users/lin/local-repo",
          worktreePath: "/Users/lin/local-repo",
        }),
        "v1.snapshot": (p) => {
          const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
          if (req.cachedOnly) return null;
          return makeSnap(req.hostId ?? "local");
        },
        "v1.models.list": (p) => ({ ok: true, hostId: ((p ?? {}) as { hostId?: string }).hostId ?? "local", models: [] }),
        "v1.config.show": (p) => {
          const req = (p ?? {}) as { hostId?: string; scope?: "global" | "repo" };
          if (req.hostId === "env:Gcp") {
            return { ok: true, scope: req.scope ?? "global", policy: req.scope === "repo" ? gcpRepoPol : gcpGlobalPol };
          }
          return { ok: true, scope: "global", policy: localGlobalPol };
        },
        "v1.config.save": (p) => {
          const payload = (p ?? {}) as Record<string, unknown>;
          saveCalls.push(payload);
          const scope = payload["scope"] === "repo" ? "repo" : "global";
          const nextPol =
            scope === "repo"
              ? makePolicy("repo", "/home/dev/gcp-repo/.owlgate/policy.yaml", "GGH1", "GRH2", "require_cross")
              : makePolicy("global", "/home/dev/.config/owlgate/policy.yaml", "GGH2", null, "require_cross");
          return { ok: true, policy: nextPol, snapshot: makeSnap(String(payload["hostId"] ?? "env:Gcp")) };
        },
      },
      { initialStorage: { followWorkspace: true } },
    );

    h.setup({ subscriptions: [] });
    await flush();

    const switchMainTab = (tab: "reviewer" | "oracle" | "settings") => {
      selectMainTab(h.Panel(), tab);
    };
    const selectHost = (target: string) => {
      pickHostThenFollow(h, target);
    };
    const selectScope = (scopeVal: string) => {
      selectSettingsScope(h.Panel(), scopeVal === "__global__" ? "__global__" : "repo");
    };
    const setReviewerFamily = (val: "prefer_cross" | "require_cross" | "any") => {
      const sel = findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
      (sel.props["onChange"] as (v: string) => void)(val);
    };

    selectHost("env:Gcp");
    await flush();
    switchMainTab("settings");
    await flush();
    setReviewerFamily("require_cross");
    await flush();
    switchMainTab("reviewer");
    await flush();

    h.emit("v1.workspaceHost.changed", {
      hostId: "local",
      workspaceId: "loc::/Users/lin/local-repo",
      repoRoot: "/Users/lin/local-repo",
      worktreePath: "/Users/lin/local-repo",
    });
    await flush();
    expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");
    expect(collectText(h.Panel())).toContain("未保存修改");

    h.emit("v1.workspaceHost.changed", {
      hostId: "env:Gcp",
      workspaceId: "gcp::/home/dev/gcp-repo",
      repoRoot: "/home/dev/gcp-repo",
      worktreePath: "/home/dev/gcp-repo",
    });
    await flush();

    switchMainTab("settings");
    await flush();
    const saveGlobalBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    expect(saveGlobalBtn.props["disabled"]).toBe(false);
    (saveGlobalBtn.props["onPress"] as () => void)();
    await flush();
    expect(saveCalls[0]).toMatchObject({
      hostId: "env:Gcp",
      scope: "global",
      expectHash: "GGH1",
      patch: { cross_family: { reviewer: "require_cross" } },
    });

    selectScope("/home/dev/gcp-repo");
    await flush();
    setReviewerFamily("require_cross");
    await flush();
    switchMainTab("oracle");
    await flush();

    h.emit("v1.workspaceHost.changed", {
      hostId: "local",
      workspaceId: "loc::/Users/lin/local-repo",
      repoRoot: "/Users/lin/local-repo",
      worktreePath: "/Users/lin/local-repo",
    });
    await flush();
    expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");

    h.emit("v1.workspaceHost.changed", {
      hostId: "env:Gcp",
      workspaceId: "gcp::/home/dev/gcp-repo",
      repoRoot: "/home/dev/gcp-repo",
      worktreePath: "/home/dev/gcp-repo",
    });
    await flush();

    switchMainTab("settings");
    await flush();
    const saveRepoBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    expect(saveRepoBtn.props["disabled"]).toBe(false);
    (saveRepoBtn.props["onPress"] as () => void)();
    await flush();
    expect(saveCalls[1]).toMatchObject({
      hostId: "env:Gcp",
      scope: "repo",
      repoRoot: "/home/dev/gcp-repo",
      expectHash: "GRH1",
      patch: { cross_family: { reviewer: "require_cross" } },
    });
  });

  it("rev-21617146 F2: ignores late replies from superseded pause and presence toggles so a subsequent failure rolls back to the newest confirmed state (visible & cached)", async () => {
    const flush = async () => {
      for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r));
    };
    const makeHostSnap = (hostId: string, paused = false, presence: "online" | "resting" = "online"): V1PanelSnapshot => ({
      hostId,
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
      ],
      repoRoot: hostId === "local" ? "/local" : "/gcp",
      repos: [{ path: hostId === "local" ? "/local" : "/gcp", name: hostId === "local" ? "local" : "gcp" }],
      pluginVersion: "1.9.1",
      cliVersion: "1.9.1",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence,
      paused,
      pipelines: [],
      policy: {
        source: "default",
        path: "",
        crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        oracleCandidates: [],
        reviewerCandidates: [],
        rules: [],
      },
      refreshedAt: "2026-12-08T15:00:00.000Z",
      lastSuccessAt: "2026-12-08T15:00:00.000Z",
      dataStale: false,
      hostError: null,
    });

    const pauseResolvers: Array<(r: V1ActionResult) => void> = [];
    const presenceResolvers: Array<(r: V1ActionResult) => void> = [];
    const h = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: "/local" }),
      "v1.snapshot": (p) => {
        const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
        if (req.cachedOnly) return null;
        return makeHostSnap(req.hostId ?? "local");
      },
      "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
      "v1.pause.set": () => new Promise<V1ActionResult>((resolve) => { pauseResolvers.push(resolve); }),
      "v2.delegation.grantLease": () => new Promise<V1ActionResult>((resolve) => { presenceResolvers.push(resolve); }),
      "v1.delegation.revokeLease": () => new Promise<V1ActionResult>((resolve) => { presenceResolvers.push(resolve); }),
      "v1.presence.set": () => new Promise<V1ActionResult>((resolve) => { presenceResolvers.push(resolve); }),
    });
    h.setup({ subscriptions: [] });
    await flush();

    const selectHost = (target: string) => {
      pickHostThenFollow(h, target);
    };
    const clickFooterPause = () => {
      const btn = findNodes(
        h.Panel(),
        (n) => n.type === "IconButton" && (n.props["label"] === "暂停审查" || n.props["label"] === "继续审查"),
      )[0]!;
      (btn.props["onPress"] as () => void)();
    };
    const clickFooterPresence = () => {
      const btn = findNodes(
        h.Panel(),
        (n) => n.type === "Button" && (collectText(n) === "托管" || collectText(n) === "托管中"),
      )[0]!;
      (btn.props["onPress"] as () => void)();
    };

    selectHost("env:Gcp");
    await flush();

    clickFooterPause();
    clickFooterPause();
    expect(pauseResolvers).toHaveLength(2);
    pauseResolvers[1]!({ ok: true, snapshot: makeHostSnap("env:Gcp", false, "online") });
    await flush();
    pauseResolvers[0]!({ ok: true, snapshot: makeHostSnap("env:Gcp", true, "online") });
    await flush();

    clickFooterPause();
    expect(pauseResolvers).toHaveLength(3);
    pauseResolvers[2]!({ ok: false, error: "remote pause failed" });
    await flush();

    const pauseBtnAfterFail = findNodes(
      h.Panel(),
      (n) => n.type === "IconButton" && (n.props["label"] === "暂停审查" || n.props["label"] === "继续审查"),
    )[0]!;
    expect(pauseBtnAfterFail.props["label"]).toBe("暂停审查");

    clickFooterPresence();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "开始托管")[0]!.props["onPress"] as () => void)();
    expect(presenceResolvers).toHaveLength(1);
    presenceResolvers[0]!({ ok: false, error: "remote presence failed" });
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "取消")[0]!.props["onPress"] as () => void)();

    const presenceBtnAfterFail = findNodes(
      h.Panel(),
      (n) => n.type === "Button" && (collectText(n) === "托管" || collectText(n) === "结束托管"),
    )[0]!;
    expect(collectText(presenceBtnAfterFail)).toBe("托管");

    selectHost("local");
    await flush();
    selectHost("env:Gcp");
    await flush();
    const cachedPauseBtn = findNodes(
      h.Panel(),
      (n) => n.type === "IconButton" && (n.props["label"] === "暂停审查" || n.props["label"] === "继续审查"),
    )[0]!;
    const cachedPresenceBtn = findNodes(
      h.Panel(),
      (n) => n.type === "Button" && (collectText(n) === "托管" || collectText(n) === "托管中"),
    )[0]!;
    expect(cachedPauseBtn.props["label"]).toBe("暂停审查");
    expect(collectText(cachedPresenceBtn)).toBe("托管");

    selectMainTab(h.Panel(), "settings");
    await flush();
    pickTab(h.Panel(), "system");
    await flush();
    expect(findNodes(h.Panel(), (n) => n.type === "Switch" && n.props["label"] === "暂停自动派发")).toHaveLength(0);
    expect(findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "休息托管")).toHaveLength(0);
    expect(findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "暂停审查")).toHaveLength(1);
    expect(findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "托管")).toHaveLength(1);
  });

  it("rev-53f50e57 F1: preserves explicit remote host prefix (env:Gcp|id::path and env:Gcp::path) over colliding local /srv/app across v1.workspaceHost, workspace.changed, v1.snapshot, and subsequent panel writes", async () => {
    const tmpDir = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-rev53f5-")));
    const dbPath = join(tmpDir, "v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      for (const remoteWsId of ["env:Gcp|new-id::/srv/app", "env:Gcp::/srv/app"]) {
        const workerHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
        const workerEvents = new Map<string, () => Promise<void>>();
        const workerStorage = new Map<string, unknown>();
        const remoteCmdLog: string[][] = [];
        let focusedWsId = "local-id::/srv/app";
        let emitToPanel: ((event: string, payload: unknown) => void) | null = null;
        const postedEvents: Array<{ event: string; payload: unknown }> = [];

        createPluginWorker({
          v1DbPath: dbPath,
          discoverHosts: async () => ({
            hosts: [
              { hostId: "local", label: "本地", kind: "local" },
              { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
            ],
          }),
          remoteOps: {
            listWorktrees: async () => [{ id: "gcp-old::/elsewhere", repoId: "gcp-old", path: "/elsewhere" }],
            listRepos: async () => [
              { path: "/elsewhere", name: "elsewhere" },
              { path: "/srv/app", name: "app" },
            ],
            runRemote: async (_env, args) => {
              remoteCmdLog.push([...args]);
              if (args[0] === "status") {
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "status",
                    protocol_version: 1,
                    data: {
                      cliVersion: "1.9.1",
                      presence: "online",
                      paused: false,
                      delegation: { presence: "online", route: "default_online" },
                      pipelines: [],
                      policy: {
                        ok: true,
                        source: "global",
                        path: "/home/dev/.config/owlgate/policy.yaml",
                        hashes: { global: "GH1", repo: null },
                        policy: {
                          version: 1,
                          review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
                          roles: { oracle: [], reviewer: [] },
                          rules: [{ default: null, then: { action: "review" } }],
                        },
                      },
                    },
                  },
                };
              }
              if (args[0] === "pause" || args[0] === "resume") {
                return { ok: true, output: { schema_version: 1, ok: true, command: args[0], protocol_version: 1, data: { paused: args[0] === "pause" } } };
              }
              return { ok: false, output: null, error: `unexpected ${args.join(" ")}` };
            },
          },
        })({
          log: () => {},
          host: {
            call: async (method) => {
              if (method === "workspace.readContext") return { workspaceId: focusedWsId, displayName: "app" };
              if (method === "workspace.list") {
                return {
                  workspaces: [
                    { hostId: "local", id: "local-first::/srv/other-local", path: "/srv/other-local" },
                    { hostId: "local", id: "local-id::/srv/app", path: "/srv/app" },
                  ],
                };
              }
              return null;
            },
          },
          panels: {
            handle: (m, fn) => { workerHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); },
            post: (event, payload) => {
              postedEvents.push({ event, payload });
              emitToPanel?.(event, payload);
            },
          },
          hooks: { on: () => {} },
          events: { on: (ev, fn) => { workerEvents.set(ev, fn as () => Promise<void>); } },
          storage: {
            get: async (k) => workerStorage.get(k) ?? null,
            set: async (k, v) => { workerStorage.set(k, v); },
          },
        });

        const flush = async () => {
          for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r));
        };
        await flush();

        focusedWsId = remoteWsId;
        const directRes = (await workerHandlers.get("v1.workspaceHost")!({})) as { hostId: string | null; repoRoot: string | null };
        expect(directRes.hostId).toBe("env:Gcp");
        expect(directRes.repoRoot).toBe("/srv/app");

        const localSnap = (await workerHandlers.get("v1.snapshot")!({ hostId: "local" })) as V1PanelSnapshot;
        expect(localSnap.hostId).toBe("local");
        expect(localSnap.repoRoot).toBe("/srv/other-local");
        const gcpSnap = (await workerHandlers.get("v1.snapshot")!({ hostId: "env:Gcp" })) as V1PanelSnapshot;
        expect(gcpSnap.hostId).toBe("env:Gcp");
        expect(gcpSnap.repoRoot).toBe("/srv/app");

        focusedWsId = "local-id::/srv/app";
        const forward = (method: string) => async (payload?: unknown) => {
          const fn = workerHandlers.get(method);
          return fn ? fn(payload) : null;
        };
        const h = loadV1PanelHarness(
          {
            "v1.workspaceHost": forward("v1.workspaceHost"),
            "v1.activeHost.set": forward("v1.activeHost.set"),
            "v1.snapshot": forward("v1.snapshot"),
            "v1.pause.set": forward("v1.pause.set"),
            "v1.models.list": forward("v1.models.list"),
          },
          { initialStorage: { followWorkspace: true } },
        );
        emitToPanel = (event, payload) => h.emit(event, payload);
        h.setup({ subscriptions: [] });
        await flush();
        expect(h.atoms.get("activeHost")?.value).toBe("local");

        postedEvents.length = 0;
        remoteCmdLog.length = 0;
        focusedWsId = remoteWsId;
        await workerEvents.get("workspace.changed")!();
        await flush();
        await new Promise((r) => setTimeout(r, 650));
        await flush();

        const wsChangedEv = postedEvents.find((e) => e.event === "v1.workspaceHost.changed")?.payload as { hostId?: string; repoRoot?: string } | undefined;
        expect(wsChangedEv?.hostId).toBe("env:Gcp");
        expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");

        const pauseBtn = findNodes(
          h.Panel(),
          (n) => n.type === "IconButton" && n.props["label"] === "暂停审查",
        )[0]!;
        (pauseBtn.props["onPress"] as () => void)();
        await flush();
        expect(remoteCmdLog.some((cmd) => cmd[0] === "pause")).toBe(true);
        expect(store.getSetting("paused")).not.toBe("1");
      }
    } finally {
      store.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rev-62996d38 F1: ignores delayed v1.workspaceHost replies from initPanel and syncFollowWorkspaceNow after a newer manual host selection or workspace.changed event", async () => {
    const flush = async () => {
      for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r));
    };
    const makeSnap = (hostId: string, repoRoot: string): V1PanelSnapshot => ({
      hostId,
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
        { hostId: "env:Mini", label: "Mini", kind: "environment", reachable: true, stale: false },
      ],
      repoRoot,
      repos: [{ path: repoRoot, name: repoRoot.split("/").pop() ?? "repo" }],
      pluginVersion: "1.9.2",
      cliVersion: "1.9.2",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: rowsToPipelines([
        {
          caseId: `rev-${hostId}`,
          repo: "owlgate",
          branch: `feat/${hostId}`,
          worktreePath: repoRoot,
          status: "pass",
          verdictLabel: "通过",
          arbitrated: false,
          sameFamily: false,
          userSkipped: false,
          round: 1,
          agent: "codex",
          modelLabel: "gpt-6.2-astra",
          totalTokens: 100,
          running: false,
          sessionId: null,
          terminalHandle: null,
          startedAt: "2026-12-09T00:00:00.000Z",
          updatedAt: "2026-12-09T00:00:00.000Z",
        },
      ]),
      policy: {
        source: "default",
        path: "",
        crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        oracleCandidates: [],
        reviewerCandidates: [],
        rules: [],
      },
      refreshedAt: "2026-12-09T00:00:00.000Z",
      lastSuccessAt: "2026-12-09T00:00:00.000Z",
      dataStale: false,
      hostError: null,
    });

    {
      let resolveInitWs: ((v: unknown) => void) | null = null;
      const pausePayloads: Array<Record<string, unknown>> = [];
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => new Promise((r) => { resolveInitWs = r; }),
          "v1.snapshot": (p) => {
            const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
            if (req.cachedOnly) return null;
            const hid = req.hostId ?? "local";
            return makeSnap(hid, hid === "local" ? "/local/wt" : hid === "env:Mini" ? "/mini/wt" : "/gcp/wt");
          },
          "v1.pause.set": (p) => {
            pausePayloads.push((p ?? {}) as Record<string, unknown>);
            const hid = String((p as { hostId?: string })?.hostId ?? "local");
            return { ok: true, snapshot: { ...makeSnap(hid, "/local/wt"), paused: true } };
          },
        },
        { initialStorage: { activeHost: "env:Gcp", followWorkspace: true } },
      );
      h.setup({ subscriptions: [] });
      await flush();
      expect(resolveInitWs).not.toBeNull();

      pickHostThenFollow(h, "local");
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("local");

      resolveInitWs!({ hostId: "env:Gcp", workspaceId: "gcp::/gcp/wt", repoRoot: "/gcp/wt", worktreePath: "/gcp/wt", displayName: "gcp-wt" });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("local");
      expect(collectText(h.Panel())).not.toContain("gcp-wt");

      const pauseBtn = findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "暂停审查")[0]!;
      (pauseBtn.props["onPress"] as () => void)();
      await flush();
      expect(pausePayloads[0]?.["hostId"]).toBe("local");

      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Gcp",
        workspaceId: "gcp::/gcp/wt",
        repoRoot: "/gcp/wt",
        worktreePath: "/gcp/wt",
        displayName: "gcp-wt",
      });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");
      expect(collectText(h.Panel())).toContain("gcp-wt");
    }

    {
      let resolveInitWs: ((v: unknown) => void) | null = null;
      const pausePayloads: Array<Record<string, unknown>> = [];
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => new Promise((r) => { resolveInitWs = r; }),
          "v1.snapshot": (p) => {
            const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
            if (req.cachedOnly) return null;
            const hid = req.hostId ?? "local";
            return makeSnap(hid, hid === "env:Mini" ? "/mini/wt2" : "/gcp/wt");
          },
          "v1.pause.set": (p) => {
            pausePayloads.push((p ?? {}) as Record<string, unknown>);
            return { ok: true };
          },
        },
        { initialStorage: { activeHost: "local", followWorkspace: true } },
      );
      h.setup({ subscriptions: [] });
      await flush();
      expect(resolveInitWs).not.toBeNull();

      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Mini",
        workspaceId: "mini::/mini/wt2",
        repoRoot: "/mini/wt2",
        worktreePath: "/mini/wt2",
        displayName: "mini-wt2",
      });
      await flush();
      await new Promise((r) => setTimeout(r, 650));
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Mini");

      resolveInitWs!({ hostId: "env:Gcp", workspaceId: "gcp::/gcp/wt", repoRoot: "/gcp/wt", worktreePath: "/gcp/wt", displayName: "gcp-wt" });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Mini");
      expect(collectText(h.Panel())).toContain("feat/env:Mini");
      expect(collectText(h.Panel())).not.toContain("feat/env:Gcp");

      const pauseBtn = findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "暂停审查")[0]!;
      (pauseBtn.props["onPress"] as () => void)();
      await flush();
      expect(pausePayloads[0]?.["hostId"]).toBe("env:Mini");
    }

    {
      const wsResolvers: Array<(v: unknown) => void> = [];
      const pausePayloads: Array<Record<string, unknown>> = [];
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => new Promise((r) => { wsResolvers.push(r); }),
          "v1.snapshot": (p) => {
            const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
            if (req.cachedOnly) return null;
            const hid = req.hostId ?? "local";
            return makeSnap(hid, hid === "local" ? "/local/wt" : hid === "env:Mini" ? "/mini/wt3" : "/gcp/wt");
          },
          "v1.pause.set": (p) => {
            pausePayloads.push((p ?? {}) as Record<string, unknown>);
            return { ok: true };
          },
          "v1.diagnostics.list": () => ({ entries: [], reportText: "" }),
          "v1.guidance.status": () => ({ ok: true, hostId: "env:Gcp", status: { enabled: false, agents: [] } }),
        },
        { initialStorage: { activeHost: "env:Gcp", followWorkspace: false, panelTab: "settings", settingsTab: "system" } },
      );
      h.setup({ subscriptions: [] });
      await flush();
      expect(wsResolvers).toHaveLength(1);

      pickFollow(h.Panel);
      await flush();
      expect(wsResolvers).toHaveLength(2);

      pickHost(h.Panel, "local");
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("local");

      wsResolvers[1]!({ hostId: "env:Gcp", workspaceId: "gcp::/gcp/wt", repoRoot: "/gcp/wt", worktreePath: "/gcp/wt", displayName: "gcp-wt" });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("local");

      const pauseBtn1 = findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "暂停审查")[0]!;
      (pauseBtn1.props["onPress"] as () => void)();
      await flush();
      expect(pausePayloads[0]?.["hostId"]).toBe("local");

      pickHost(h.Panel, "local");
      await flush();
      pickFollow(h.Panel);
      await flush();
      expect(wsResolvers).toHaveLength(3);

      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Mini",
        workspaceId: "mini::/mini/wt3",
        repoRoot: "/mini/wt3",
        worktreePath: "/mini/wt3",
        displayName: "mini-wt3",
      });
      await flush();
      await new Promise((r) => setTimeout(r, 650));
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Mini");

      wsResolvers[2]!({ hostId: "env:Gcp", workspaceId: "gcp::/gcp/wt", repoRoot: "/gcp/wt", worktreePath: "/gcp/wt", displayName: "gcp-wt" });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Mini");

      const pauseBtn2 = findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "暂停审查")[0]!;
      (pauseBtn2.props["onPress"] as () => void)();
      await flush();
      expect(pausePayloads[1]?.["hostId"]).toBe("env:Mini");
    }

    {
      const wsResolvers: Array<(v: unknown) => void> = [];
      const snapReqs: Array<{ hostId?: string; repoRoot?: string | null; cachedOnly?: boolean }> = [];
      const pausePayloads: Array<Record<string, unknown>> = [];
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => new Promise((r) => { wsResolvers.push(r); }),
          "v1.snapshot": (p) => {
            const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; cachedOnly?: boolean };
            snapReqs.push(req);
            if (req.cachedOnly) return null;
            const hid = req.hostId ?? "local";
            return makeSnap(hid, hid === "env:Mini" ? "/mini/b" : hid === "env:Gcp" ? "/gcp/a" : "/local/wt");
          },
          "v1.pause.set": (p) => {
            pausePayloads.push((p ?? {}) as Record<string, unknown>);
            return { ok: true };
          },
          "v1.diagnostics.list": () => ({ entries: [], reportText: "" }),
          "v1.guidance.status": () => ({ ok: true, hostId: "local", status: { enabled: false, agents: [] } }),
        },
        { initialStorage: { activeHost: "local", followWorkspace: true } },
      );
      h.setup({ subscriptions: [] });
      await flush();
      expect(wsResolvers).toHaveLength(1);

      h.emit("v1.workspaceHost.changed", {
        hostId: null,
        workspaceId: "mini-new::/mini/b",
        repoRoot: "/mini/b",
        worktreePath: "/mini/b",
        unresolved: true,
      });
      await flush();

      wsResolvers[0]!({ hostId: "env:Gcp", workspaceId: "gcp::/gcp/a", repoRoot: "/gcp/a", worktreePath: "/gcp/a", displayName: "gcp-a" });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("local");
      expect(snapReqs.some((r) => r.hostId === "env:Gcp" || r.repoRoot === "/gcp/a")).toBe(false);
      expect(snapReqs.some((r) => r.hostId === "local" && !r.cachedOnly)).toBe(true);

      selectMainTab(h.Panel(), "settings");
      await flush();
      pickTab(h.Panel(), "system");
      await flush();
      pickHost(h.Panel, "local");
      await flush();
      pickFollow(h.Panel);
      await flush();
      expect(wsResolvers).toHaveLength(2);

      h.emit("v1.workspaceHost.changed", {
        hostId: null,
        workspaceId: "mini-new::/mini/b",
        repoRoot: "/mini/b",
        worktreePath: "/mini/b",
        unresolved: true,
      });
      await flush();
      wsResolvers[1]!({ hostId: "env:Gcp", workspaceId: "gcp::/gcp/a", repoRoot: "/gcp/a", worktreePath: "/gcp/a", displayName: "gcp-a" });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("local");
      expect(snapReqs.some((r) => r.hostId === "env:Gcp" || r.repoRoot === "/gcp/a")).toBe(false);

      h.emit("v1.workspaceHost.changed", {
        hostId: "env:Mini",
        workspaceId: "mini-new::/mini/b",
        repoRoot: "/mini/b",
        worktreePath: "/mini/b",
        displayName: "mini-b",
      });
      await flush();
      await new Promise((r) => setTimeout(r, 650));
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Mini");
      const pauseBtn = findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "暂停审查")[0]!;
      (pauseBtn.props["onPress"] as () => void)();
      await flush();
      expect(pausePayloads[0]?.["hostId"]).toBe("env:Mini");
    }

    {
      let resolveInitWs: ((v: unknown) => void) | null = null;
      const snapReqs: Array<{ hostId?: string; cachedOnly?: boolean }> = [];
      const pausePayloads: Array<Record<string, unknown>> = [];
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => new Promise((r) => { resolveInitWs = r; }),
          "v1.snapshot": (p) => {
            const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
            snapReqs.push(req);
            if (req.cachedOnly) return null;
            return makeSnap(req.hostId ?? "local", "/local/wt");
          },
          "v1.pause.set": (p) => {
            pausePayloads.push((p ?? {}) as Record<string, unknown>);
            return { ok: true };
          },
          "v1.diagnostics.list": () => ({ entries: [], reportText: "" }),
          "v1.guidance.status": () => ({ ok: true, hostId: "local", status: { enabled: false, agents: [] } }),
        },
        { initialStorage: { activeHost: "local", followWorkspace: true, panelTab: "settings", settingsTab: "system" } },
      );
      h.setup({ subscriptions: [] });
      await flush();
      expect(resolveInitWs).not.toBeNull();

      pickHost(h.Panel, "local");
      await flush();

      resolveInitWs!({ hostId: "env:Gcp", workspaceId: "gcp::/gcp/wt", repoRoot: "/gcp/wt", worktreePath: "/gcp/wt" });
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("local");
      expect(snapReqs.some((r) => r.hostId === "env:Gcp")).toBe(false);
      expect(snapReqs.some((r) => r.hostId === "local" && !r.cachedOnly)).toBe(true);

      const pauseBtn = findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "暂停审查")[0]!;
      (pauseBtn.props["onPress"] as () => void)();
      await flush();
      expect(pausePayloads[0]?.["hostId"]).toBe("local");
    }

    {
      let releaseCachedOnly: ((v: V1PanelSnapshot | null) => void) | null = null;
      let resolveFollowWs: ((v: unknown) => void) | null = null;
      const snapReqs: Array<{ hostId?: string; cachedOnly?: boolean }> = [];
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => new Promise((r) => { resolveFollowWs = r; }),
          "v1.snapshot": (p) => {
            const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
            snapReqs.push(req);
            if (req.cachedOnly) {
              return new Promise<V1PanelSnapshot | null>((r) => { releaseCachedOnly = r; });
            }
            return makeSnap(req.hostId ?? "env:Gcp", "/gcp/wt");
          },
          "v1.diagnostics.list": () => ({ entries: [], reportText: "" }),
          "v1.guidance.status": () => ({ ok: true, hostId: "env:Gcp", status: { enabled: false, agents: [] } }),
        },
        { initialStorage: { activeHost: "env:Gcp", followWorkspace: false, panelTab: "settings", settingsTab: "system" } },
      );
      h.setup({ subscriptions: [] });
      await flush();
      expect(releaseCachedOnly).not.toBeNull();

      pickFollow(h.Panel);
      await flush();
      expect(resolveFollowWs).not.toBeNull();

      resolveFollowWs!({ hostId: null, workspaceId: "unknown::/remote/x", repoRoot: "/remote/x", unresolved: true });
      releaseCachedOnly!(null);
      await flush();
      expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");
      expect(snapReqs.some((r) => r.hostId === "env:Gcp" && !r.cachedOnly)).toBe(true);
      expect(collectText(h.Panel())).toContain("正常");
    }
  });

  it("W1–W4 smoothness: optimistic non-blocking save (chain/rollback/conflict), warm & persisted cache switches without connecting flash, scoped policy cache + global invalidation, and guidance status caching", async () => {
    const flush = async (n = 12) => {
      for (let i = 0; i < n; i += 1) await Promise.resolve();
    };
    const mkPol = (
      source: "global" | "repo",
      path: string,
      globalHash: string,
      repoHash: string | null,
      reviewerFamily: "prefer_cross" | "require_cross" | "any",
      maxRounds = 6,
      repoFamilyOverride = false,
    ): PolicySummaryView => ({
      source,
      path,
      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: repoHash ? path : null },
      hashes: { global: globalHash, repo: repoHash },
      fieldSources: {
        "cross_family.reviewer": repoFamilyOverride ? "repo" : "global",
        "review.max_rounds": source === "repo" ? "repo" : "global",
      },
      crossFamily: { reviewer: reviewerFamily, oracle: "prefer_cross" },
      review: {
        arbitrate_after: 3,
        max_rounds: maxRounds,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    });

    const freshIso = new Date().toISOString();
    const staleIso = new Date(Date.now() - 90_000).toISOString();
    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
      { hostId: "env:Mini", label: "Mini", kind: "environment" as const, reachable: true, stale: false },
    ];
    let gcpGlobalPol = mkPol("global", "/home/dev/.config/owlgate/policy.yaml", "GH1", null, "prefer_cross", 6);
    let gcpRepoAPol = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH1", "prefer_cross", 6, false);
    const localGlobalPol = mkPol("global", "/local/policy.yaml", "LGH1", null, "prefer_cross", 6);

    const mkSnap = (hostId: string, repoRoot: string, refreshedAt = freshIso): V1PanelSnapshot => ({
      hostId,
      hosts,
      repos:
        hostId === "env:Gcp"
          ? [
              { path: "/gcp/repoA", name: "repoA", hasOverride: true },
              { path: "/gcp/repoB", name: "repoB", hasOverride: false },
            ]
          : hostId === "env:Mini"
            ? [{ path: "/mini/app", name: "app" }]
            : [{ path: "/local/app", name: "local-app" }],
      repoRoot,
      pluginVersion: "1.10.1",
      cliVersion: "1.10.1",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [],
      policy: hostId === "env:Gcp" ? gcpRepoAPol : localGlobalPol,
      globalPolicy: hostId === "env:Gcp" ? gcpGlobalPol : localGlobalPol,
      refreshedAt,
      lastSuccessAt: refreshedAt,
      dataStale: false,
      hostError: null,
    });

    const saveResolvers: Array<{ readonly req: Record<string, unknown>; readonly resolve: (v: unknown) => void }> = [];
    const configShowCalls: Array<Record<string, unknown>> = [];
    const liveSnapCalls: Array<{ readonly hostId: string; readonly repoRoot?: string | null }> = [];
    const guidanceCalls: Array<{ readonly hostId: string; readonly force?: boolean }> = [];
    let failNextMiniLive = false;
    let holdNextGcpLive = false;
    const heldLiveGcpResolvers: Array<(s: V1PanelSnapshot) => void> = [];
    let miniPersistedSnap: V1PanelSnapshot | null = mkSnap("env:Mini", "/mini/app", freshIso);

    const h = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "loc::/local/app", repoRoot: "/local/app" }),
        "v1.snapshot": (p) => {
          const req = (p ?? {}) as { hostId?: string; repoRoot?: string | null; cachedOnly?: boolean };
          const hid = req.hostId ?? "local";
          if (req.cachedOnly) {
            if (hid === "env:Mini") return miniPersistedSnap;
            return null;
          }
          liveSnapCalls.push({ hostId: hid, repoRoot: req.repoRoot ?? null });
          if (hid === "env:Mini" && failNextMiniLive) {
            return Promise.reject(new Error("mini ssh down"));
          }
          if (hid === "env:Gcp" && holdNextGcpLive) {
            holdNextGcpLive = false;
            return new Promise<V1PanelSnapshot>((r) => { heldLiveGcpResolvers.push(r); });
          }
          return mkSnap(hid, req.repoRoot ?? (hid === "env:Gcp" ? "/gcp/repoA" : hid === "env:Mini" ? "/mini/app" : "/local/app"));
        },
        "v1.models.list": (p) => ({ ok: true, hostId: (p as { hostId?: string })?.hostId ?? "local", models: [] }),
        "diagnostics.list": () => ({ entries: [], reportText: "" }),
        "v1.guidance.status": (p) => {
          const req = (p ?? {}) as { hostId?: string; force?: boolean };
          guidanceCalls.push({ hostId: req.hostId ?? "local", ...(req.force ? { force: true } : {}) });
          return { ok: true, hostId: req.hostId ?? "local", status: { enabled: true, agents: [] } };
        },
        "v1.guidance.action": (p) => ({
          ok: true,
          hostId: (p as { hostId?: string })?.hostId ?? "local",
          status: { enabled: false, agents: [] },
          message: "已关闭自动提醒",
        }),
        "v1.config.show": (p) => {
          const req = (p ?? {}) as Record<string, unknown>;
          configShowCalls.push(req);
          const scope = req["scope"] === "repo" ? "repo" : "global";
          return { ok: true, scope, policy: scope === "repo" ? gcpRepoAPol : gcpGlobalPol };
        },
        "v1.config.save": (p) =>
          new Promise((resolve) => {
            saveResolvers.push({ req: (p ?? {}) as Record<string, unknown>, resolve });
          }),
      },
      { initialStorage: { followWorkspace: true, panelTab: "settings", settingsTab: "review" } },
    );

    const selectHost = (hostId: string) => {
      pickHost(h.Panel, hostId);
    };
    const selectScope = (scopeVal: string) => {
      selectSettingsScope(h.Panel(), scopeVal === "__global__" ? "__global__" : "repo");
    };
    const getReviewerFamilySelect = () =>
      findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
    const getMaxRoundsInput = () =>
      findNodes(h.Panel(), (n) => (n.type === "Input" || n.type === "TextInput") && n.props["label"] === "轮数上限（轮）")[0]!;

    h.setup({ subscriptions: [] });
    await flush();

    liveSnapCalls.length = 0;
    selectHost("env:Mini");
    await flush();
    expect(liveSnapCalls).toHaveLength(0);
    expect(collectText(h.Panel())).toContain("正常");
    expect(collectText(h.Panel())).not.toContain("连接中…");
    expect(getReviewerFamilySelect().props["disabled"]).toBeFalsy();

    miniPersistedSnap = mkSnap("env:Mini", "/mini/app", staleIso);
    failNextMiniLive = true;
    selectHost("local");
    await flush();
    const hErr = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "loc::/local/app", repoRoot: "/local/app" }),
        "v1.snapshot": (p) => {
          const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
          if (req.hostId === "env:Mini" && req.cachedOnly) return mkSnap("env:Mini", "/mini/app", staleIso);
          if (req.hostId === "env:Mini") return Promise.reject(new Error("mini ssh down"));
          return mkSnap("local", "/local/app");
        },
        "v1.models.list": (p) => ({ ok: true, hostId: (p as { hostId?: string })?.hostId ?? "local", models: [] }),
      },
      { initialStorage: { panelTab: "settings", settingsTab: "review" } },
    );
    hErr.setup({ subscriptions: [] });
    await flush();
    pickHost(hErr.Panel, "env:Mini");
    await flush();
    expect(collectText(hErr.Panel())).toContain("同步失败");
    expect(collectText(hErr.Panel())).toContain("mini ssh down");
    const errSelect = findNodes(hErr.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
    expect(errSelect.props["disabled"]).toBe(true);

    selectHost("env:Gcp");
    await flush();
    selectScope("/gcp/repoA");
    await flush();
    expect(configShowCalls.length).toBe(1);

    (getReviewerFamilySelect().props["onChange"] as (v: string) => void)("require_cross");
    await flush();
    const saveBtn1 = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    (saveBtn1.props["onPress"] as () => void)();
    await flush(4);
    expect(saveResolvers).toHaveLength(1);
    expect(collectText(h.Panel())).toContain("同步中…");
    expect(collectText(h.Panel())).not.toContain("未保存");
    expect(getReviewerFamilySelect().props["value"]).toBe("require_cross");
    expect(getReviewerFamilySelect().props["disabled"]).toBeFalsy();
    const unsetDuringSave = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n).includes("仓库覆盖"))[0]!;
    expect(unsetDuringSave.props["disabled"]).toBe(true);

    (getMaxRoundsInput().props["onChange"] as (v: string) => void)("9");
    await flush();
    const saveBtn2 = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    (saveBtn2.props["onPress"] as () => void)();
    await flush(4);
    expect(saveResolvers).toHaveLength(2);
    expect(getMaxRoundsInput().props["value"]).toBe("9");
    expect(collectText(h.Panel())).toContain("同步中…");

    gcpRepoAPol = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH2", "require_cross", 6, true);
    saveResolvers[0]!.resolve({ ok: true, policy: gcpRepoAPol, snapshot: mkSnap("env:Gcp", "/gcp/repoA") });
    await flush();
    expect(collectText(h.Panel())).toContain("同步中…");
    expect(getMaxRoundsInput().props["value"]).toBe("9");

    gcpRepoAPol = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH3", "require_cross", 9, true);
    saveResolvers[1]!.resolve({ ok: true, policy: gcpRepoAPol, snapshot: mkSnap("env:Gcp", "/gcp/repoA") });
    await flush();
    expect(collectText(h.Panel())).not.toContain("同步中…");
    expect(getReviewerFamilySelect().props["value"]).toBe("require_cross");
    expect(getMaxRoundsInput().props["value"]).toBe("9");

    (getMaxRoundsInput().props["onChange"] as (v: string) => void)("12");
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
    await flush(4);
    expect(getMaxRoundsInput().props["value"]).toBe("12");
    saveResolvers[2]!.resolve({ ok: false, error: "remote write failed" });
    await flush();
    // The edit stays as an unsaved one, so the owner can save it again.
    expect(getMaxRoundsInput().props["value"]).toBe("12");
    expect(collectText(h.Panel())).toContain("未保存");
    expect(collectText(h.Panel())).toContain("remote write failed");

    (getMaxRoundsInput().props["onChange"] as (v: string) => void)("10");
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
    await flush(4);
    (getMaxRoundsInput().props["onChange"] as (v: string) => void)("15");
    await flush();
    saveResolvers[3]!.resolve({
      ok: false,
      conflict: true,
      error: "外部已修改",
      policy: mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH-EXT", "require_cross", 7, true),
    });
    await flush();
    expect(getMaxRoundsInput().props["value"]).toBe("15");
    expect(collectText(h.Panel())).toContain("外部已修改");
    expect(collectText(h.Panel())).toContain("未保存");
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === m.common_undo({}, { locale: "zh-CN" }))[0]!.props["onPress"] as () => void)();
    await flush();

    configShowCalls.length = 0;
    selectScope("__global__");
    await flush();
    selectScope("/gcp/repoA");
    await flush();
    expect(configShowCalls).toHaveLength(0);
    expect(getMaxRoundsInput().props["disabled"]).toBeFalsy();

    gcpRepoAPol = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH-EXT", "prefer_cross", 7, false);
    selectScope("__global__");
    await flush();
    (getReviewerFamilySelect().props["onChange"] as (v: string) => void)("require_cross");
    await flush();
    (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
    await flush(4);
    const globalSaveIdx = saveResolvers.length - 1;
    configShowCalls.length = 0;
    selectScope("/gcp/repoA");
    await flush(4);
    expect(configShowCalls.length).toBe(1);
    expect(configShowCalls[0]?.["maxAgeMs"]).toBeUndefined();
    gcpGlobalPol = mkPol("global", "/home/dev/.config/owlgate/policy.yaml", "GH2", null, "require_cross", 6);
    gcpRepoAPol = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH2", "RH-EXT", "require_cross", 7, false);
    saveResolvers[globalSaveIdx]!.resolve({ ok: true, policy: gcpGlobalPol, snapshot: mkSnap("env:Gcp", "/gcp/repoA") });
    await flush();
    expect(getReviewerFamilySelect().props["value"]).toBe("require_cross");

    selectHost("local");
    await flush();
    holdNextGcpLive = true;
    h.emit("v1.workspaceHost.changed", {
      hostId: "env:Gcp",
      workspaceId: "gcp::/gcp/repoB",
      repoRoot: "/gcp/repoB",
      worktreePath: "/gcp/repoB",
    });
    await flush();
    expect(collectText(h.Panel())).not.toContain("连接中…");
    expect(collectText(h.Panel())).toContain("正常");
    heldLiveGcpResolvers.shift()?.(mkSnap("env:Gcp", "/gcp/repoB"));
    await flush();

    guidanceCalls.length = 0;
    pickTab(h.Panel(), "system");
    await flush();
    expect(guidanceCalls).toHaveLength(1);
    pickTab(h.Panel(), "review");
    await flush();
    pickTab(h.Panel(), "system");
    await flush();
    expect(guidanceCalls).toHaveLength(1);
    const refreshGuidanceBtn = findNodes(h.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "刷新 Agent 接入状态")[0]!;
    (refreshGuidanceBtn.props["onPress"] as () => void)();
    await flush();
    expect(guidanceCalls).toHaveLength(2);
    expect(guidanceCalls[1]?.force).toBe(true);
  });

  it("rev-429222a1 F1/F2/F3/F5/F6: preserves edits on conflict retry, delayed unset, partial rapid save failures (both reply orders), startup repo reload, and clears scopedLoading when silent read supersedes blocking read", async () => {
    const flush = async (n = 12) => {
      for (let i = 0; i < n; i += 1) await Promise.resolve();
    };
    const mkPol = (
      source: "global" | "repo",
      path: string,
      globalHash: string,
      repoHash: string | null,
      reviewerFamily: "prefer_cross" | "require_cross" | "any",
      maxRounds: number,
      familySource: "global" | "repo" = source,
    ): PolicySummaryView => ({
      source,
      path,
      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: repoHash ? path : null },
      hashes: { global: globalHash, repo: repoHash },
      fieldSources: {
        "cross_family.reviewer": familySource,
        "review.max_rounds": source === "repo" ? "repo" : "global",
      },
      crossFamily: { reviewer: reviewerFamily, oracle: "prefer_cross" },
      review: {
        arbitrate_after: 3,
        max_rounds: maxRounds,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    });

    const hosts = [
      { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
      { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
    ];
    const nowIso = new Date().toISOString();
    const mkSnap = (pol: PolicySummaryView, gPol: PolicySummaryView): V1PanelSnapshot => ({
      hostId: "env:Gcp",
      hosts,
      repos: [{ path: "/gcp/repoA", name: "repoA", hasOverride: true }],
      repoRoot: "/gcp/repoA",
      pluginVersion: "1.10.1",
      cliVersion: "1.10.1",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [],
      policy: pol,
      globalPolicy: gPol,
      refreshedAt: nowIso,
      lastSuccessAt: nowIso,
      dataStale: false,
      hostError: null,
    });

    const getReviewerFamily = (Panel: () => unknown) =>
      findNodes(Panel() as never, (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
    const getMaxRounds = (Panel: () => unknown) =>
      findNodes(Panel() as never, (n) => (n.type === "Input" || n.type === "TextInput") && n.props["label"] === "轮数上限（轮）")[0]!;

    {
      const gPol = mkPol("global", "/home/dev/.config/owlgate/policy.yaml", "GH1", null, "prefer_cross", 6);
      const rPol = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH1", "prefer_cross", 6);
      const saveReqs: Array<{ readonly req: Record<string, unknown>; readonly resolve: (v: unknown) => void }> = [];
      const h = loadV1PanelHarness(
        {
          "v1.snapshot": () => mkSnap(rPol, gPol),
          "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
          "v1.config.show": (p) => ({
            ok: true,
            scope: (p as { scope?: string })?.scope ?? "repo",
            policy: (p as { scope?: string })?.scope === "global" ? gPol : rPol,
          }),
          "v1.config.save": (p) => new Promise((resolve) => { saveReqs.push({ req: (p ?? {}) as Record<string, unknown>, resolve }); }),
        },
        { initialStorage: { activeHost: "env:Gcp", panelTab: "settings", settingsTab: "review", settingsScope: "/gcp/repoA" } },
      );
      h.setup({ subscriptions: [] });
      await flush();

      (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("10");
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush(4);
      (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("15");
      await flush();
      const serverPol = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH-EXT", "require_cross", 7);
      saveReqs[0]!.resolve({ ok: false, conflict: true, error: "外部已修改", policy: serverPol });
      await flush();
      const retryBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "用我的修改覆盖")[0]!;
      (retryBtn.props["onPress"] as () => void)();
      await flush(4);
      expect(saveReqs).toHaveLength(2);
      expect(saveReqs[1]!.req).toEqual(
        expect.objectContaining({
          expectHash: "RH-EXT",
          patch: { review: { max_rounds: 15 } },
        }),
      );
      expect("cross_family" in (saveReqs[1]!.req["patch"] as Record<string, unknown>)).toBe(false);
      expect(getReviewerFamily(h.Panel).props["value"]).toBe("require_cross");
      const saved15 = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH-15", "require_cross", 15);
      saveReqs[1]!.resolve({ ok: true, policy: saved15, snapshot: mkSnap(saved15, gPol) });
      await flush();
      expect(getMaxRounds(h.Panel).props["value"]).toBe("15");
      expect(getReviewerFamily(h.Panel).props["value"]).toBe("require_cross");

      (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("16");
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush(4);
      saveReqs[2]!.resolve({ ok: false, conflict: true, conflictKind: "target_path", error: "目标文件已变更", policy: saved15 });
      await flush();
      expect(findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "用我的修改覆盖")).toHaveLength(0);
    }

    for (const order of ["first-then-second", "second-then-first"] as const) {
      const gPol1 = mkPol("global", "/home/dev/.config/owlgate/policy.yaml", "GH1", null, "prefer_cross", 6);
      const gPol2 = mkPol("global", "/home/dev/.config/owlgate/policy.yaml", "GH2", null, "require_cross", 6);
      const rPolOld = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH1", "prefer_cross", 6, "global");
      const rPolNew = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH2", "RH1", "require_cross", 6, "global");
      const showResolvers: Array<(v: unknown) => void> = [];
      const saveResolvers: Array<{ readonly req: Record<string, unknown>; readonly resolve: (v: unknown) => void }> = [];
      const h = loadV1PanelHarness(
        {
          "v1.snapshot": () => mkSnap(rPolOld, gPol1),
          "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
          "v1.config.show": () => new Promise((resolve) => { showResolvers.push(resolve); }),
          "v1.config.save": (p) => new Promise((resolve) => { saveResolvers.push({ req: (p ?? {}) as Record<string, unknown>, resolve }); }),
        },
        { initialStorage: { activeHost: "env:Gcp", panelTab: "settings", settingsTab: "review", settingsScope: "__global__" } },
      );
      h.setup({ subscriptions: [] });
      await flush();

      (getReviewerFamily(h.Panel).props["onChange"] as (v: string) => void)("require_cross");
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush(4);
      selectSettingsScope(h.Panel(), "repo");
      await flush(4);
      expect(showResolvers).toHaveLength(1);
      expect(getMaxRounds(h.Panel).props["disabled"]).toBe(true);

      saveResolvers[0]!.resolve({ ok: true, policy: gPol2, snapshot: mkSnap(rPolNew, gPol2) });
      await flush(4);
      expect(showResolvers).toHaveLength(2);

      if (order === "first-then-second") {
        showResolvers[0]!({ ok: true, scope: "repo", policy: rPolOld });
        await flush(4);
        showResolvers[1]!({ ok: true, scope: "repo", policy: rPolNew });
      } else {
        showResolvers[1]!({ ok: true, scope: "repo", policy: rPolNew });
        await flush(4);
        showResolvers[0]!({ ok: true, scope: "repo", policy: rPolOld });
      }
      await flush();
      expect(getReviewerFamily(h.Panel).props["value"]).toBe("require_cross");
      expect(getMaxRounds(h.Panel).props["disabled"]).toBeFalsy();
      (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("8");
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush(4);
      expect(saveResolvers).toHaveLength(2);
      expect(saveResolvers[1]!.req).toEqual(expect.objectContaining({ scope: "repo", patch: { review: { max_rounds: 8 } } }));
    }

    for (const outcome of ["ok", "conflict"] as const) {
      const gPol = mkPol("global", "/home/dev/.config/owlgate/policy.yaml", "GH1", null, "prefer_cross", 6);
      const rPol = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH1", "require_cross", 6, "repo");
      const unsetResolvers: Array<(v: unknown) => void> = [];
      const saveReqs: Array<Record<string, unknown>> = [];
      const h = loadV1PanelHarness(
        {
          "v1.snapshot": () => mkSnap(rPol, gPol),
          "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
          "v1.config.show": () => ({ ok: true, scope: "repo", policy: rPol }),
          "v1.config.unset": () => new Promise((resolve) => { unsetResolvers.push(resolve); }),
          "v1.config.save": (p) => {
            saveReqs.push((p ?? {}) as Record<string, unknown>);
            return { ok: true, policy: rPol, snapshot: mkSnap(rPol, gPol) };
          },
        },
        { initialStorage: { activeHost: "env:Gcp", panelTab: "settings", settingsTab: "review", settingsScope: "/gcp/repoA" } },
      );
      h.setup({ subscriptions: [] });
      await flush();

      const unsetBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n).includes("仓库覆盖"))[0]!;
      (unsetBtn.props["onPress"] as () => void)();
      await flush(4);
      (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("11");
      await flush();

      if (outcome === "ok") {
        const afterUnset = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH2", "prefer_cross", 6, "global");
        unsetResolvers[0]!({ ok: true, policy: afterUnset, snapshot: mkSnap(afterUnset, gPol) });
        await flush();
        expect(getReviewerFamily(h.Panel).props["value"]).toBe("prefer_cross");
        expect(getMaxRounds(h.Panel).props["value"]).toBe("11");
        expect(collectText(h.Panel())).toContain("未保存");
        (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
        await flush();
        expect(saveReqs[0]).toEqual(
          expect.objectContaining({
            expectHash: "RH2",
            patch: { review: { max_rounds: 11 } },
          }),
        );
      } else {
        const conflictPol = {
          ...mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH-EXT", "prefer_cross", 6, "global"),
          review: {
            arbitrate_after: 5,
            max_rounds: 6,
            rotate_after_rounds: 3,
            rotate_after_tokens: 400_000,
            timeout_minutes: 30,
          },
        };
        unsetResolvers[0]!({ ok: false, conflict: true, error: "恢复继承冲突", policy: conflictPol });
        await flush();
        expect(getReviewerFamily(h.Panel).props["value"]).toBe("prefer_cross");
        expect(getMaxRounds(h.Panel).props["value"]).toBe("11");
        expect(collectText(h.Panel())).toContain("未保存");
        expect(collectText(h.Panel())).toContain("恢复继承冲突");
        (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
        await flush();
        expect(saveReqs[0]).toEqual(
          expect.objectContaining({
            expectHash: "RH-EXT",
            patch: { review: { max_rounds: 11 } },
          }),
        );
      }
    }

    for (const scenario of ["first-fails-second-succeeds", "first-succeeds-second-fails"] as const) {
      for (const replyOrder of ["in-order", "reverse-order"] as const) {
        const gPol = mkPol("global", "/home/dev/.config/owlgate/policy.yaml", "GH1", null, "prefer_cross", 6);
        const rPol0 = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH0", "prefer_cross", 6, "repo");
        const saveReqs: Array<{ readonly req: Record<string, unknown>; readonly resolve: (v: unknown) => void }> = [];
        const h = loadV1PanelHarness(
          {
            "v1.snapshot": () => mkSnap(rPol0, gPol),
            "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
            "v1.config.show": () => ({ ok: true, scope: "repo", policy: rPol0 }),
            "v1.config.save": (p) => new Promise((resolve) => { saveReqs.push({ req: (p ?? {}) as Record<string, unknown>, resolve }); }),
          },
          { initialStorage: { activeHost: "env:Gcp", panelTab: "settings", settingsTab: "review", settingsScope: "/gcp/repoA" } },
        );
        h.setup({ subscriptions: [] });
        await flush();

        (getReviewerFamily(h.Panel).props["onChange"] as (v: string) => void)("require_cross");
        await flush();
        (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
        await flush(4);
        (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("9");
        await flush();
        (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
        await flush(4);
        expect(saveReqs).toHaveLength(2);

        const res1 =
          scenario === "first-fails-second-succeeds"
            ? { ok: false, error: "save-1-err" }
            : {
                ok: true,
                policy: mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH1", "require_cross", 6, "repo"),
                snapshot: mkSnap(mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH1", "require_cross", 6, "repo"), gPol),
              };
        const res2 =
          scenario === "first-fails-second-succeeds"
            ? {
                ok: true,
                policy: mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH2", "prefer_cross", 9, "repo"),
                snapshot: mkSnap(mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH2", "prefer_cross", 9, "repo"), gPol),
              }
            : { ok: false, error: "save-2-err" };

        if (replyOrder === "in-order") {
          saveReqs[0]!.resolve(res1);
          await flush(4);
          saveReqs[1]!.resolve(res2);
        } else {
          saveReqs[1]!.resolve(res2);
          await flush(4);
          saveReqs[0]!.resolve(res1);
        }
        await flush();

        if (scenario === "first-fails-second-succeeds") {
          expect(getMaxRounds(h.Panel).props["value"]).toBe("9");
          expect(getReviewerFamily(h.Panel).props["value"]).toBe("require_cross");
          expect(collectText(h.Panel())).toContain("未保存");
          expect(collectText(h.Panel())).toContain("save-1-err");
          (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
          await flush(4);
          expect(saveReqs[2]!.req).toEqual(expect.objectContaining({ expectHash: "RH2", patch: { cross_family: { reviewer: "require_cross" } } }));
        } else {
          expect(getReviewerFamily(h.Panel).props["value"]).toBe("require_cross");
          expect(getMaxRounds(h.Panel).props["value"]).toBe("9");
          expect(collectText(h.Panel())).toContain("save-2-err");
          expect(collectText(h.Panel())).toContain("未保存");
          (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
          await flush(4);
          expect(saveReqs[2]!.req).toMatchObject({ expectHash: "RH1", patch: { review: { max_rounds: 9 } } });
        }
      }
    }

    {
      const gPol = mkPol("global", "/home/dev/.config/owlgate/policy.yaml", "GH1", null, "prefer_cross", 6);
      const rPol = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH1", "prefer_cross", 6, "repo");
      let resolveLiveSnap: ((s: V1PanelSnapshot) => void) | null = null;
      let resolveScopedShow: ((v: unknown) => void) | null = null;
      const saveReqs: Array<Record<string, unknown>> = [];
      const staleIso = new Date(Date.now() - 60_000).toISOString();
      const h = loadV1PanelHarness(
        {
          "v1.snapshot": (p) => {
            if ((p as { cachedOnly?: boolean })?.cachedOnly) {
              return { ...mkSnap(rPol, gPol), refreshedAt: staleIso, lastSuccessAt: staleIso };
            }
            return new Promise<V1PanelSnapshot>((r) => { resolveLiveSnap = r; });
          },
          "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
          "v1.config.show": () => new Promise((r) => { resolveScopedShow = r; }),
          "v1.config.save": (p) => {
            saveReqs.push((p ?? {}) as Record<string, unknown>);
            return { ok: true, policy: mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH2", "prefer_cross", 14, "repo") };
          },
        },
        {
          initialStorage: { activeHost: "env:Gcp", panelTab: "settings", settingsTab: "review", settingsScope: "/gcp/repoA" },
          pluginStore: new Map<string, unknown>([
            ["panel.scopedPolicyCache", { "env:Gcp\0/gcp/repoA": { policy: rPol, fetchedAtMs: Date.now() - 60_000 } }],
          ]),
        },
      );
      h.setup({ subscriptions: [] });
      await flush(6);
      expect(getMaxRounds(h.Panel).props["disabled"]).toBe(true);

      resolveLiveSnap!(mkSnap(rPol, gPol));
      await flush(6);
      expect(resolveScopedShow).not.toBeNull();
      expect(getMaxRounds(h.Panel).props["disabled"]).toBeFalsy();
      (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("14");
      await flush();
      resolveScopedShow!({ ok: true, scope: "repo", policy: rPol });
      await flush();
      expect(getMaxRounds(h.Panel).props["value"]).toBe("14");
      expect(collectText(h.Panel())).toContain("未保存");
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush();
      expect(saveReqs[0]).toEqual(expect.objectContaining({ scope: "repo", repoRoot: "/gcp/repoA", patch: { review: { max_rounds: 14 } } }));
    }

    for (const replyOrder of ["in-order", "reverse-order"] as const) {
      const gPol = mkPol("global", "/home/dev/.config/owlgate/policy.yaml", "GH1", null, "prefer_cross", 6);
      const rPol0 = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH0", "prefer_cross", 6, "repo");
      const saveReqs: Array<{ readonly req: Record<string, unknown>; readonly resolve: (v: unknown) => void }> = [];
      const h = loadV1PanelHarness(
        {
          "v1.snapshot": () => mkSnap(rPol0, gPol),
          "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
          "v1.config.show": () => ({ ok: true, scope: "repo", policy: rPol0 }),
          "v1.config.save": (p) => new Promise((resolve) => { saveReqs.push({ req: (p ?? {}) as Record<string, unknown>, resolve }); }),
        },
        { initialStorage: { activeHost: "env:Gcp", panelTab: "settings", settingsTab: "review", settingsScope: "/gcp/repoA" } },
      );
      h.setup({ subscriptions: [] });
      await flush();

      (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("9");
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush(4);
      (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("12");
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush(4);
      (getReviewerFamily(h.Panel).props["onChange"] as (v: string) => void)("require_cross");
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush(4);
      expect(saveReqs).toHaveLength(3);

      const extPol = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH-EXT", "prefer_cross", 7, "repo");
      const confRes = { ok: false, conflict: true, error: "文件冲突", policy: extPol };
      const indices = replyOrder === "in-order" ? [0, 1, 2] : [2, 1, 0];
      for (const idx of indices) {
        saveReqs[idx]!.resolve(confRes);
        await flush(4);
      }
      await flush();

      const retryBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "用我的修改覆盖")[0]!;
      (retryBtn.props["onPress"] as () => void)();
      await flush(4);
      expect(saveReqs).toHaveLength(4);
      expect(saveReqs[3]!.req).toEqual(
        expect.objectContaining({
          expectHash: "RH-EXT",
          patch: { cross_family: { reviewer: "require_cross" }, review: { max_rounds: 12 } },
        }),
      );
    }

    for (const withIndependent of [false, true] as const) {
      for (const replyOrder of ["in-order", "reverse-order"] as const) {
        const gPol = mkPol("global", "/home/dev/.config/owlgate/policy.yaml", "GH1", null, "prefer_cross", 6);
        const rPol0 = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH0", "prefer_cross", 6, "repo");
        const saveReqs: Array<{ readonly req: Record<string, unknown>; readonly resolve: (v: unknown) => void }> = [];
        const h = loadV1PanelHarness(
          {
            "v1.snapshot": () => mkSnap(rPol0, gPol),
            "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
            "v1.config.show": () => ({ ok: true, scope: "repo", policy: rPol0 }),
            "v1.config.save": (p) => new Promise((resolve) => { saveReqs.push({ req: (p ?? {}) as Record<string, unknown>, resolve }); }),
          },
          { initialStorage: { activeHost: "env:Gcp", panelTab: "settings", settingsTab: "review", settingsScope: "/gcp/repoA" } },
        );
        h.setup({ subscriptions: [] });
        await flush();

        (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("9");
        if (withIndependent) (getReviewerFamily(h.Panel).props["onChange"] as (v: string) => void)("require_cross");
        await flush();
        (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
        await flush(4);
        (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("12");
        await flush();
        (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
        await flush(4);
        expect(saveReqs).toHaveLength(2);

        const pol12 = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH2", "prefer_cross", 12, "repo");
        const res1 = { ok: false, error: "first-failed" };
        const res2 = { ok: true, policy: pol12, snapshot: mkSnap(pol12, gPol) };
        if (replyOrder === "in-order") {
          saveReqs[0]!.resolve(res1);
          await flush(4);
          saveReqs[1]!.resolve(res2);
        } else {
          saveReqs[1]!.resolve(res2);
          await flush(4);
          saveReqs[0]!.resolve(res1);
        }
        await flush();

        expect(getMaxRounds(h.Panel).props["value"]).toBe("12");
        if (withIndependent) {
          expect(getReviewerFamily(h.Panel).props["value"]).toBe("require_cross");
          expect(collectText(h.Panel())).toContain("未保存");
          (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
          await flush(4);
          expect(saveReqs[2]!.req).toEqual(expect.objectContaining({ expectHash: "RH2", patch: { cross_family: { reviewer: "require_cross" } } }));
        } else {
          expect(collectText(h.Panel())).not.toContain("未保存");
        }
      }
    }

    for (const replyOrder of ["in-order", "reverse-order"] as const) {
      const gPol = mkPol("global", "/home/dev/.config/owlgate/policy.yaml", "GH1", null, "prefer_cross", 6);
      const rPol0 = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH0", "prefer_cross", 6, "repo");
      const saveReqs: Array<{ readonly req: Record<string, unknown>; readonly resolve: (v: unknown) => void }> = [];
      const h = loadV1PanelHarness(
        {
          "v1.snapshot": () => mkSnap(rPol0, gPol),
          "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
          "v1.config.show": () => ({ ok: true, scope: "repo", policy: rPol0 }),
          "v1.config.save": (p) => new Promise((resolve) => { saveReqs.push({ req: (p ?? {}) as Record<string, unknown>, resolve }); }),
        },
        { initialStorage: { activeHost: "env:Gcp", panelTab: "settings", settingsTab: "review", settingsScope: "/gcp/repoA" } },
      );
      h.setup({ subscriptions: [] });
      await flush();

      (getReviewerFamily(h.Panel).props["onChange"] as (v: string) => void)("require_cross");
      (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("9");
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush(4);
      (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("12");
      await flush();
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush(4);
      (getMaxRounds(h.Panel).props["onChange"] as (v: string) => void)("14");
      await flush();
      expect(saveReqs).toHaveLength(2);

      const pol12 = mkPol("repo", "/gcp/repoA/.owlgate/policy.yaml", "GH1", "RH2", "prefer_cross", 12, "repo");
      const res1 = { ok: false, error: "first-failed" };
      const res2 = { ok: true, policy: pol12, snapshot: mkSnap(pol12, gPol) };
      if (replyOrder === "in-order") {
        saveReqs[0]!.resolve(res1);
        await flush(4);
        saveReqs[1]!.resolve(res2);
      } else {
        saveReqs[1]!.resolve(res2);
        await flush(4);
        saveReqs[0]!.resolve(res1);
      }
      await flush();

      expect(getReviewerFamily(h.Panel).props["value"]).toBe("require_cross");
      expect(getMaxRounds(h.Panel).props["value"]).toBe("14");
      expect(collectText(h.Panel())).toContain("未保存");
      (findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!.props["onPress"] as () => void)();
      await flush(4);
      expect(saveReqs[2]!.req).toEqual(
        expect.objectContaining({
          expectHash: "RH2",
          patch: { cross_family: { reviewer: "require_cross" }, review: { max_rounds: 14 } },
        }),
      );
    }
  });

  it("extracts Reviewer/Oracle summaries across SQLite, CLI status, and remote snapshots with legacy CLI fallbacks", async () => {
    const tmpDir = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-summary-")));
    const dbPath = join(tmpDir, "v1.sqlite");
    const store = new SqliteV1Store(dbPath);
    try {
      store.upsertCase({
        caseId: "rev-sum-1",
        role: "reviewer",
        kind: "review",
        repo: "matrix7095/owlgate",
        branch: "matrix7095/feat-summary",
        worktreePath: "/wt/sum",
        status: "block",
        round: 2,
        baseSha: "aaa0001",
        lastReviewedSha: "5adca20abcdef",
        planPath: null,
        planHash: null,
        createdAt: "2026-12-08T01:00:00.000Z",
        updatedAt: "2026-12-08T01:05:00.000Z",
      });
      store.upsertRound({
        caseId: "rev-sum-1",
        round: 2,
        headSha: "5adca20abcdef",
        trigger: "manual",
        ruleIndex: 0,
        reason: "manual review",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: "sess-rev-sum",
        result: JSON.stringify({ summary: "发现 2 处竞态问题需修复" }),
        startedAt: "2026-12-08T01:00:00.000Z",
        endedAt: "2026-12-08T01:05:00.000Z",
      });
      store.upsertFinding({
        caseId: "rev-sum-1",
        findingId: "F1",
        firstRound: 1,
        lastRound: 2,
        severity: "blocker",
        file: "src/a.ts",
        line: 10,
        claim: "未清理旧请求句柄",
        status: "open",
        dispute: null,
        rulingReason: null,
      });
      store.upsertFinding({
        caseId: "rev-sum-1",
        findingId: "F2",
        firstRound: 1,
        lastRound: 2,
        severity: "major",
        file: "src/b.ts",
        line: 20,
        claim: "缺少取消信号",
        status: "upheld",
        dispute: null,
        rulingReason: null,
      });
      store.upsertFinding({
        caseId: "rev-sum-1",
        findingId: "F3",
        firstRound: 1,
        lastRound: 2,
        severity: "minor",
        file: "src/c.ts",
        line: 30,
        claim: "已修复",
        status: "resolved",
        dispute: null,
        rulingReason: null,
      });

      store.upsertCase({
        caseId: "ora-points",
        role: "oracle",
        kind: "plan",
        repo: "matrix7095/owlgate",
        branch: "matrix7095/feat-summary",
        worktreePath: "/wt/sum",
        status: "approve",
        round: 2,
        baseSha: null,
        lastReviewedSha: null,
        planPath: "/tmp/remote-jump-plan.md",
        planHash: "h1",
        createdAt: "2026-12-08T01:00:00.000Z",
        updatedAt: "2026-12-08T01:03:00.000Z",
      });
      store.upsertRound({
        caseId: "ora-points",
        round: 2,
        headSha: null,
        trigger: "manual",
        ruleIndex: null,
        reason: "plan",
        agent: "claude",
        model: "claude-sonnet-4-6",
        effort: "high",
        family: "claude",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: "sess-ora-p",
        result: JSON.stringify({ result: "APPROVE", findings: [{ id: "P1", severity: "minor", section: null, claim: "结构化 findings[0] 结论", acceptance_criteria: null, prior_id: null }] }),
        startedAt: "2026-12-08T01:00:00.000Z",
        endedAt: "2026-12-08T01:03:00.000Z",
      });

      store.upsertCase({
        caseId: "ora-finding",
        role: "oracle",
        kind: "plan",
        repo: "matrix7095/owlgate",
        branch: "matrix7095/feat-summary",
        worktreePath: "/wt/sum",
        status: "revise",
        round: 1,
        baseSha: null,
        lastReviewedSha: null,
        planPath: "/tmp/cache-plan.md",
        planHash: "h2",
        createdAt: "2026-12-08T01:00:00.000Z",
        updatedAt: "2026-12-08T01:02:00.000Z",
      });
      store.upsertRound({
        caseId: "ora-finding",
        round: 1,
        headSha: null,
        trigger: "manual",
        ruleIndex: null,
        reason: "plan",
        agent: "claude",
        model: "claude-sonnet-4-6",
        effort: "high",
        family: "claude",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: "sess-ora-f",
        result: JSON.stringify({ result: "REVISE" }),
        startedAt: "2026-12-08T01:00:00.000Z",
        endedAt: "2026-12-08T01:02:00.000Z",
      });
      store.upsertFinding({
        caseId: "ora-finding",
        findingId: "P1",
        firstRound: 1,
        lastRound: 1,
        severity: "blocker",
        file: "sec",
        line: null,
        claim: "缺少幂等键与回放保护",
        status: "open",
        dispute: null,
        rulingReason: null,
      });

      store.upsertCase({
        caseId: "ora-ruling",
        role: "oracle",
        kind: "arbitrate",
        repo: "matrix7095/owlgate",
        branch: "matrix7095/feat-summary",
        worktreePath: "/wt/sum",
        status: "decided",
        round: 1,
        baseSha: null,
        lastReviewedSha: null,
        planPath: "rev-sum-1",
        planHash: null,
        createdAt: "2026-12-08T01:00:00.000Z",
        updatedAt: "2026-12-08T01:01:00.000Z",
      });
      store.upsertRound({
        caseId: "ora-ruling",
        round: 1,
        headSha: null,
        trigger: "auto_arbitrate",
        ruleIndex: null,
        reason: "arbitrate",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: "sess-ora-r",
        result: JSON.stringify({ result: "RULED", rulings: [{ reason: "维持 1 项竞态阻断" }] }),
        startedAt: "2026-12-08T01:00:00.000Z",
        endedAt: "2026-12-08T01:01:00.000Z",
      });

      expect(extractReviewerSummary(null)).toBeNull();
      expect(
        extractOracleSummary(
          {
            caseId: "c",
            round: 1,
            headSha: null,
            trigger: "manual",
            ruleIndex: null,
            reason: "",
            agent: null,
            model: null,
            effort: null,
            family: null,
            orcaRunId: null,
            orcaTaskId: null,
            orcaDispatchId: null,
            terminalHandle: null,
            sessionId: null,
            result: JSON.stringify({ findings: [{ claim: "JSON 兜底发现" }] }),
            startedAt: "",
            endedAt: null,
          },
          [],
        ),
      ).toBe("JSON 兜底发现");

      const statusRes = handleV1Status(
        { positionals: [], flags: new Map([["all", true]]), json: false },
        { cwd: tmpDir, v1DbPath: dbPath },
      );
      const data = statusRes.output.data as {
        reviewers: Array<Record<string, unknown>>;
        oracles: Array<Record<string, unknown>>;
      };
      expect(data.reviewers[0]).toEqual(
        expect.objectContaining({
          caseId: "rev-sum-1",
          summary: "发现 2 处竞态问题需修复",
          reason: "manual review",
          openFindings: 2,
          lastReviewedSha: "5adca20abcdef",
        }),
      );
      expect(data.oracles.find((o) => o["caseId"] === "ora-points")).toEqual(
        expect.objectContaining({ round: 2, summary: "结构化 findings[0] 结论" }),
      );
      expect(data.oracles.find((o) => o["caseId"] === "ora-finding")).toEqual(
        expect.objectContaining({ round: 1, summary: "缺少幂等键与回放保护" }),
      );
      expect(data.oracles.find((o) => o["caseId"] === "ora-ruling")).toEqual(
        expect.objectContaining({ round: 1, summary: "维持 1 项竞态阻断" }),
      );

      const fakeOrca = makeFakeOrcaApi(async () => ({ sessions: [], workspaces: [] }));
      const snap = await buildV1PanelSnapshot(fakeOrca, { v1DbPath: dbPath, repos: [] });
      const revStep = snap.pipelines[0]!.steps.find((s) => s.caseId === "rev-sum-1");
      expect(revStep).toEqual(
        expect.objectContaining({
          summary: "发现 2 处竞态问题需修复",
          trigger: expect.objectContaining({ reason: "manual review", headSha: "5adca20abcdef" }),
        }),
      );
      expect(snap.pipelines[0]!.totals.open).toBe(3);
      const oraStep = snap.pipelines[0]!.steps.find((s) => s.caseId === "ora-points");
      expect(oraStep).toEqual(expect.objectContaining({ round: 2, summary: "结构化 findings[0] 结论" }));

      const outdatedRemote = await buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp",
        hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
        ops: {
          listRepos: async () => [{ path: "/remote/owlgate", name: "owlgate" }],
          runRemote: async () => ({
            ok: true,
            output: {
              schema_version: 1,
              ok: true,
              command: "status",
              protocol_version: 1,
              data: {
                cliVersion: "1.9.0",
                presence: "online",
                paused: false,
              },
            },
          }),
        },
      });
      expect(outdatedRemote.pipelines).toEqual([]);
      expect(outdatedRemote.hostError).toContain("v1.9.0");
      expect(outdatedRemote.hostError).toContain("upgrade");
    } finally {
      store.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports passive workspace awareness without auto-host switching, 3-tier listScope filtering, and redesigned Reviewer/Oracle cards", async () => {
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    const basePol: PolicySummaryView = {
      source: "global",
      path: "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
      review: {
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 30,
      },
      oracleCandidates: [{ agent: "claude", model: "claude-sonnet-4-6", effort: "high" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    };
    const gcpSnap: V1PanelSnapshot = {
      hostId: "env:Gcp",
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
      ],
      repos: [
        { path: "/home/dev/owlgate", name: "owlgate", aliasPaths: ["/home/dev/wt/weever", "/home/dev/wt/trevally"] },
        { path: "/home/dev/other-proj", name: "other-proj" },
      ],
      repoRoot: "/home/dev/owlgate",
      pluginVersion: "1.10.2",
      cliVersion: "1.10.2",
      cliMissing: false,
      cliUpdateAvailable: false,
      connection: "配对环境 Gcp",
      presence: "online",
      paused: false,
      pipelines: rowsToPipelines([
        {
          caseId: "r-weever",
          repo: "matrix7095/owlgate",
          branch: "matrix7095/feat-remote-smoothness",
          worktreePath: "/home/dev/wt/weever",
          status: "block",
          verdictLabel: "BLOCK",
          summary: "远端快照轮询缺少取消信号",
          openFindings: 2,
          round: 2,
          arbitrated: false,
          sameFamily: false,
          userSkipped: false,
          modelLabel: "codex/gpt-6.2-astra",
          agent: "codex",
          totalTokens: 12_000,
          durationMs: 90_000,
          running: false,
          sessionId: "s-1",
          terminalHandle: null,
          startedAt: "2026-12-08T01:00:00.000Z",
          updatedAt: "2026-12-08T01:02:00.000Z",
        },
        {
          caseId: "r-skip",
          repo: "matrix7095/owlgate",
          branch: "matrix7095/docs-only",
          worktreePath: "/home/dev/wt/weever",
          status: "skipped",
          verdictLabel: "策略跳过",
          reason: "策略跳过：仅变更文档",
          lastReviewedSha: "5adca20999",
          round: 1,
          arbitrated: false,
          sameFamily: false,
          userSkipped: false,
          modelLabel: "—",
          agent: null,
          totalTokens: null,
          durationMs: null,
          running: false,
          sessionId: null,
          terminalHandle: null,
          startedAt: "2026-12-08T01:00:00.000Z",
          updatedAt: "2026-12-08T01:01:00.000Z",
        },
        {
          caseId: "r-trevally",
          repo: "matrix7095/owlgate",
          branch: "matrix7095/fix-cache",
          worktreePath: "/home/dev/wt/trevally",
          status: "pass",
          verdictLabel: "PASS",
          summary: "缓存一致性验证通过",
          round: 1,
          arbitrated: false,
          sameFamily: false,
          userSkipped: false,
          modelLabel: "claude/claude-sonnet-4-6",
          agent: "claude",
          totalTokens: 8_000,
          durationMs: 60_000,
          running: false,
          sessionId: "s-2",
          terminalHandle: null,
          startedAt: "2026-12-08T01:00:00.000Z",
          updatedAt: "2026-12-08T01:01:00.000Z",
        },
        {
          caseId: "r-other",
          repo: "matrix7095/other-proj",
          branch: "matrix7095/other-feat",
          worktreePath: "/home/dev/other-proj",
          status: "pass",
          verdictLabel: "PASS",
          summary: "其他项目通过",
          round: 1,
          arbitrated: false,
          sameFamily: false,
          userSkipped: false,
          modelLabel: "codex/gpt-6.2-astra",
          agent: "codex",
          totalTokens: 5_000,
          durationMs: 30_000,
          running: false,
          sessionId: "s-3",
          terminalHandle: null,
          startedAt: "2026-12-08T01:00:00.000Z",
          updatedAt: "2026-12-08T01:01:00.000Z",
        },
      ], [
        {
          caseId: "o-plan",
          repo: "matrix7095/owlgate",
          round: 2,
          title: "remote-jump-and-scope-plan.md",
          summary: "零改库复用 rounds.result",
          kind: "plan",
          kindLabel: "方案",
          conclusion: "APPROVE",
          status: "approve",
          worktreePath: "/home/dev/wt/weever",
          modelLabel: "codex/gpt-6.2-astra",
          agent: "codex",
          totalTokens: 9_000,
          durationMs: 65_000,
          running: false,
          sessionId: "so-1",
          terminalHandle: null,
          startedAt: "2026-12-08T01:00:00.000Z",
          updatedAt: "2026-12-08T01:02:00.000Z",
        },
        {
          caseId: "o-dec",
          repo: "matrix7095/owlgate",
          round: 1,
          title: "筛选控件选 Select 还是三按钮",
          summary: "选 A：零自绘样式",
          kind: "decide",
          kindLabel: "决策",
          conclusion: "DECIDE A",
          status: "decided",
          worktreePath: "/home/dev/wt/trevally",
          modelLabel: "claude/claude-sonnet-4-6",
          agent: "claude",
          totalTokens: 6_000,
          durationMs: 38_000,
          running: false,
          sessionId: "so-2",
          terminalHandle: null,
          startedAt: "2026-12-08T01:00:00.000Z",
          updatedAt: "2026-12-08T01:01:00.000Z",
        },
        {
          caseId: "o-arb",
          repo: "matrix7095/other-proj",
          round: 1,
          title: "仲裁 r-other",
          summary: "维持 1 项阻断",
          kind: "arbitrate",
          kindLabel: "仲裁",
          conclusion: "DECIDED",
          status: "decided",
          worktreePath: "/home/dev/other-proj",
          modelLabel: "codex/gpt-6.2-astra",
          agent: "codex",
          totalTokens: 4_000,
          durationMs: 25_000,
          running: false,
          sessionId: "so-3",
          terminalHandle: null,
          startedAt: "2026-12-08T01:00:00.000Z",
          updatedAt: "2026-12-08T01:01:00.000Z",
        },
      ]),
      policy: basePol,
      refreshedAt: "2026-12-08T01:05:00.000Z",
    };

    const jumpPayloads: Array<Record<string, unknown>> = [];
    const h = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({
          hostId: "env:Gcp",
          workspaceId: "gcp::/home/dev/wt/weever",
          repoRoot: "/home/dev/owlgate",
          worktreePath: "/home/dev/wt/weever",
          displayName: "weever",
          branch: "matrix7095/feat-remote-smoothness",
        }),
        "v1.snapshot": (p) => {
          const req = (p ?? {}) as { hostId?: string; cachedOnly?: boolean };
          if (req.cachedOnly) return null;
          return req.hostId === "local" ? { ...gcpSnap, hostId: "local", reviewers: [], oracles: [] } : gcpSnap;
        },
        "v1.jump": (p) => {
          jumpPayloads.push((p ?? {}) as Record<string, unknown>);
          return { ok: true, mode: "resumed" };
        },
      },
      { initialStorage: { activeHost: "env:Gcp", followWorkspace: false, listScope: "worktree" } },
    );

    h.setup({ subscriptions: [] });
    await flush();

    const wtTree = h.Panel();
    const wtText = collectText(wtTree);
    expect(wtText).toContain("weever");
    expect(wtText).toContain("feat-remote-smoothness");
    expect(wtText).toContain("远端快照轮询缺少取消信号");
    expect(wtText).toContain("问题 剩 2");
    expect(wtText).toContain("方案");
    expect(wtText).toContain("批准");
    expect(wtText).toContain("零改库复用 rounds.result");
    expect(wtText).not.toContain("同项目其他 worktree");
    expect(wtText).not.toContain("trevally");
    expect(wtText).not.toContain("缓存一致性验证通过");
    expect(wtText).not.toContain("其他项目通过");

    const blockBadges = findNodes(wtTree, (n) => n.type === "Text" && collectText(n) === "拦截");
    expect(blockBadges.length).toBeGreaterThanOrEqual(1);
    for (const b of blockBadges) expect(b.props["tone"]).toBe("neutral");

    const revStepItem = findNodes(wtTree, (n) => n.type === "ListItem" && collectText(n).includes("远端快照轮询缺少取消信号"))[0]!;
    (revStepItem.props["onPress"] as () => void)();
    await flush();
    const jumpStepBtn = findNodes(
      h.Panel(),
      (n) => n.type === "Button" && collectText(n).includes("恢复会话"),
    )[0]!;
    await (jumpStepBtn.props["onPress"] as () => Promise<void>)();
    expect(jumpPayloads[0]).toEqual(expect.objectContaining({ hostId: "env:Gcp", sessionId: "s-1", running: false }));

    selectTimelineScope(h.Panel(), "project");
    await flush();
    const projText = collectText(h.Panel());
    expect(projText).toContain("owlgate");
    expect(projText).toContain("weever");
    expect(projText).toContain("trevally");
    expect(projText).toContain("fix-cache");

    selectTimelineScope(h.Panel(), "host");
    await flush();
    const hostText = collectText(h.Panel());
    expect(shownHost(h.Panel())).toBe("Gcp");
    expect(hostText).toContain("other-proj");
    expect(hostText).toContain("仲裁");

    h.emit("v1.workspaceHost.changed", {
      hostId: "local",
      workspaceId: "loc::/local/wt",
      repoRoot: "/local/wt",
      worktreePath: "/local/wt",
      displayName: "local-wt",
      branch: "main",
    });
    await flush();
    expect(h.atoms.get("activeHost")?.value).toBe("env:Gcp");
  });

  it("handles remote paired host v1.jump fallback chain and terminal.list without workspaceId field", async () => {
    const tmpDir = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-remote-jump-")));
    const dbPath = join(tmpDir, "v1.sqlite");
    try {
      const workerHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const hostCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
      let focusReturnsFalse = false;
      let resumeBehavior: "started" | "already_running" | "throw" = "started";

      const worker = createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", runtimeId: "rt-gcp-1" },
          ],
        }),
        jumpPairedEnv: async (envName) => ({
          ok: false,
          mode: "workspace_fallback",
          message: `未在远端环境 ${envName} 中找到该工作区（请先在 Orca 打开对应远端项目）`,
        }),
      });
      worker({
        log: () => {},
        host: {
          call: async (method, params) => {
            hostCalls.push({ method, ...(params ? { params } : {}) });
            if (method === "workspace.readContext") {
              return {
                workspaceId: "ws-gcp-1",
                displayName: "weever",
                branch: "matrix7095/feat-remote-smoothness",
                terminals: [],
              };
            }
            if (method === "workspace.list") {
              return {
                workspaces: [
                  { id: "ws-gcp-1", path: "/home/dev/wt/weever", hostId: "runtime:rt-gcp-1" },
                ],
              };
            }
            if (method === "terminal.list") {
              return { terminals: [{ id: "term-codex-live", title: "codex session" }] };
            }
            if (method === "terminal.focus") {
              return { focused: !focusReturnsFalse };
            }
            if (method === "agent.resume") {
              if (resumeBehavior === "throw") throw new Error("session expired");
              return { terminalId: "term-resumed-1", started: resumeBehavior === "started" };
            }
            if (method === "workspace.open") return { ok: true };
            return { ok: true };
          },
        },
        panels: {
          handle: (m, h) => {
            workerHandlers.set(m, h as (req?: unknown) => Promise<unknown>);
          },
          post: () => {},
        },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });

      const wsHostHandler = workerHandlers.get("v1.workspaceHost")!;
      const resolvedWsHost = await wsHostHandler({});
      expect(resolvedWsHost).toEqual(
        expect.objectContaining({
          hostId: "env:Gcp",
          workspaceId: "ws-gcp-1",
          worktreePath: "/home/dev/wt/weever",
          displayName: "weever",
          branch: "matrix7095/feat-remote-smoothness",
        }),
      );

      const jump = workerHandlers.get("v1.jump")!;

      const r1 = await jump({
        hostId: "env:Gcp",
        worktreePath: "/home/dev/wt/weever",
        agent: "codex",
        sessionId: "sess-1",
        running: true,
      });
      expect(r1).toEqual({ ok: true, mode: "focused" });
      expect(hostCalls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "term-codex-live")).toBe(true);

      hostCalls.length = 0;
      focusReturnsFalse = true;
      resumeBehavior = "already_running";
      const r2 = await jump({
        hostId: "env:Gcp",
        worktreePath: "/home/dev/wt/weever",
        agent: "codex",
        sessionId: "sess-1",
        terminalHandle: "stale-remote-handle",
        running: true,
      });
      expect(r2).toEqual({ ok: true, mode: "focused" });
      expect(hostCalls.some((c) => c.method === "agent.resume" && c.params?.["workspaceId"] === "ws-gcp-1")).toBe(true);
      expect(hostCalls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "term-resumed-1")).toBe(true);

      hostCalls.length = 0;
      focusReturnsFalse = false;
      resumeBehavior = "started";
      const r3 = await jump({
        hostId: "env:Gcp",
        worktreePath: "/home/dev/wt/weever",
        agent: "claude",
        sessionId: "sess-2",
        running: false,
      });
      expect(r3).toEqual({ ok: true, mode: "resumed" });
      expect(hostCalls.some((c) => c.method === "terminal.list")).toBe(false);

      hostCalls.length = 0;
      resumeBehavior = "throw";
      const r4 = await jump({
        hostId: "env:Gcp",
        worktreePath: "/home/dev/wt/weever",
        agent: "claude",
        sessionId: "sess-expired",
        running: false,
      });
      expect(r4).toEqual(
        expect.objectContaining({
          ok: true,
          mode: "workspace_fallback",
          message: expect.stringContaining("session expired"),
        }),
      );
      expect(hostCalls.some((c) => c.method === "workspace.open" && c.params?.["workspaceId"] === "ws-gcp-1")).toBe(true);

      hostCalls.length = 0;
      const r5 = await jump({
        hostId: "env:Gcp",
        worktreePath: "/home/dev/not-opened",
        agent: "claude",
        sessionId: "sess-3",
        running: false,
      });
      expect(r5).toEqual(
        expect.objectContaining({
          ok: false,
          mode: "workspace_fallback",
          message: expect.stringContaining("打开对应远端项目"),
        }),
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("F1/F3 regressions: never focuses wrong same-agent terminal (paired & local, with/without sessionId) and ignores same-named ssh: workspace before runtime: paired workspace", async () => {
    const tmpDir = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-f1-f3-")));
    const dbPath = join(tmpDir, "v1.sqlite");
    try {
      {
        const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
        const orca = makeFakeOrcaApi(async (method, params) => {
          calls.push({ method, ...(params ? { params } : {}) });
          if (method === "terminal.list") {
            return { terminals: [{ id: "A", title: "Codex A" }, { id: "B", title: "Codex B" }] };
          }
          if (method === "agent.resume") {
            throw new Error("resume_unavailable");
          }
          return { focused: true };
        });
        const res = await jumpToV1Session(
          orca,
          { sessionId: "session-B", worktreePath: "/repo", agent: "codex", running: true },
          { hostId: "env:Gcp", workspaceIdHint: "ws-gcp" },
        );
        expect(calls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "A")).toBe(false);
        expect(calls.some((c) => c.method === "agent.resume" && c.params?.["sessionId"] === "session-B")).toBe(true);
        expect(calls.some((c) => c.method === "workspace.open" && c.params?.["workspaceId"] === "ws-gcp")).toBe(true);
        expect(res).toEqual(
          expect.objectContaining({ ok: true, mode: "workspace_focused", message: expect.stringContaining("resume_unavailable") }),
        );
      }

      {
        const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
        const orca = makeFakeOrcaApi(async (method, params) => {
          calls.push({ method, ...(params ? { params } : {}) });
          if (method === "terminal.list") {
            return { terminals: [{ id: "A", title: "Codex A" }, { id: "B", title: "Codex B" }] };
          }
          return { focused: true };
        });
        const res = await jumpToV1Session(
          orca,
          { sessionId: null, worktreePath: "/repo", agent: "codex", running: true },
          { hostId: "env:Gcp", workspaceIdHint: "ws-gcp" },
        );
        expect(calls.some((c) => c.method === "terminal.focus")).toBe(false);
        expect(calls.some((c) => c.method === "workspace.open" && c.params?.["workspaceId"] === "ws-gcp")).toBe(true);
        expect(res).toEqual(expect.objectContaining({ ok: true, mode: "workspace_focused" }));
      }

      {
        const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
        const orca = makeFakeOrcaApi(async (method, params) => {
          calls.push({ method, ...(params ? { params } : {}) });
          if (method === "agent.listSessions") {
            return {
              sessions: [{ sessionId: "session-B", agent: "codex", workspaceId: "ws-local", running: true }],
            };
          }
          if (method === "terminal.list") {
            return { terminals: [{ id: "A", title: "Codex A" }, { id: "B", title: "Codex B" }] };
          }
          return { focused: true };
        });
        const res = await jumpToV1Session(orca, {
          sessionId: "session-B",
          terminalHandle: null,
          worktreePath: "/repo",
          agent: "codex",
          running: true,
        });
        expect(calls.some((c) => c.method === "terminal.focus")).toBe(false);
        expect(calls.some((c) => c.method === "workspace.open" && c.params?.["workspaceId"] === "ws-local")).toBe(true);
        expect(res).toEqual(expect.objectContaining({ ok: true, mode: "workspace_focused" }));
      }

      for (const sessionId of ["session-B", null] as const) {
        const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
        const orca = makeFakeOrcaApi(async (method, params) => {
          calls.push({ method, ...(params ? { params } : {}) });
          if (method === "terminal.list") {
            return { terminals: [{ id: "A", title: "Codex" }, { id: "B", title: "worker-task_123" }] };
          }
          if (method === "agent.resume") {
            return { started: false, terminalId: "B" };
          }
          return { focused: true };
        });
        const res = await jumpToV1Session(
          orca,
          { sessionId, worktreePath: "/repo", agent: "codex", running: true },
          { hostId: "env:box", workspaceIdHint: "ws" },
        );
        expect(calls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "A")).toBe(false);
        if (sessionId) {
          expect(calls.some((c) => c.method === "agent.resume" && c.params?.["sessionId"] === "session-B")).toBe(true);
          expect(calls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "B")).toBe(true);
          expect(res).toEqual({ ok: true, mode: "focused" });
        } else {
          expect(calls.some((c) => c.method === "terminal.focus")).toBe(false);
          expect(calls.some((c) => c.method === "workspace.open" && c.params?.["workspaceId"] === "ws")).toBe(true);
          expect(res).toEqual(expect.objectContaining({ ok: true, mode: "workspace_focused" }));
        }
      }

      {
        const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
        const orca = makeFakeOrcaApi(async (method, params) => {
          calls.push({ method, ...(params ? { params } : {}) });
          if (method === "agent.listSessions") {
            return {
              sessions: [{ sessionId: "session-B", agent: "codex", workspaceId: "ws-local", running: true }],
            };
          }
          if (method === "terminal.list") {
            return { terminals: [{ id: "A", title: "Codex" }, { id: "B", title: "worker-task_123" }] };
          }
          return { focused: true };
        });
        const res = await jumpToV1Session(orca, {
          sessionId: "session-B",
          terminalHandle: null,
          worktreePath: "/repo",
          agent: "codex",
          running: true,
        });
        expect(calls.some((c) => c.method === "terminal.focus" && c.params?.["terminalId"] === "A")).toBe(false);
        expect(calls.some((c) => c.method === "workspace.open" && c.params?.["workspaceId"] === "ws-local")).toBe(true);
        expect(res).toEqual(expect.objectContaining({ ok: true, mode: "workspace_focused" }));
      }

      {
        const workerHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
        const workerEvents = new Map<string, () => Promise<void>>();
        const postedEvents: Array<{ event: string; payload: unknown }> = [];
        const hostCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
        let activeWsId = "ws-ssh-box";

        const worker = createPluginWorker({
          v1DbPath: dbPath,
          discoverHosts: async () => ({
            hosts: [
              { hostId: "local", label: "本地", kind: "local" },
              { hostId: "env:box", label: "box", kind: "environment", envName: "box", runtimeId: "rt-1" },
            ],
          }),
        });
        worker({
          log: () => {},
          host: {
            call: async (method, params) => {
              hostCalls.push({ method, ...(params ? { params } : {}) });
              if (method === "workspace.list") {
                return {
                  workspaces: [
                    { id: "ws-ssh-box", path: "/srv/app", hostId: "ssh:box" },
                    { id: "ws-rt-box", path: "/srv/app", hostId: "runtime:rt-1" },
                  ],
                };
              }
              if (method === "workspace.readContext") {
                return { workspaceId: activeWsId, displayName: "app", branch: "main", terminals: [] };
              }
              if (method === "agent.resume") {
                return { terminalId: "term-rt-1", started: true };
              }
              return { ok: true };
            },
          },
          panels: {
            handle: (m, h) => {
              workerHandlers.set(m, h as (req?: unknown) => Promise<unknown>);
            },
            post: (event, payload) => {
              postedEvents.push({ event, payload });
            },
          },
          hooks: { on: () => {} },
          events: {
            on: (ev, cb) => {
              workerEvents.set(ev, cb as () => Promise<void>);
            },
          },
          storage: { get: async () => null, set: async () => {} },
        });

        const jump = workerHandlers.get("v1.jump")!;
        const jumpRes = await jump({
          hostId: "env:box",
          worktreePath: "/srv/app",
          agent: "codex",
          sessionId: "sess-rt",
          running: false,
        });
        expect(jumpRes).toEqual({ ok: true, mode: "resumed" });
        expect(
          hostCalls.some((c) => c.method === "agent.resume" && c.params?.["workspaceId"] === "ws-rt-box"),
        ).toBe(true);
        expect(
          hostCalls.some((c) => c.method === "agent.resume" && c.params?.["workspaceId"] === "ws-ssh-box"),
        ).toBe(false);

        const wsHost = workerHandlers.get("v1.workspaceHost")!;
        const sshActive = await wsHost({});
        expect(sshActive).toEqual(
          expect.objectContaining({
            hostId: null,
            workspaceId: "ws-ssh-box",
            unresolved: true,
          }),
        );

        postedEvents.length = 0;
        await workerEvents.get("workspace.changed")?.();
        const wsChanged = postedEvents.find((e) => e.event === "v1.workspaceHost.changed");
        expect(wsChanged?.payload).toEqual(
          expect.objectContaining({
            hostId: null,
            workspaceId: "ws-ssh-box",
            unresolved: true,
          }),
        );

        activeWsId = "ws-rt-box";
        const rtActive = await wsHost({});
        expect(rtActive).toEqual(
          expect.objectContaining({
            hostId: "env:box",
            workspaceId: "ws-rt-box",
          }),
        );
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("v1.10.2 closing (#1/#2/#7/#8/#9/#13): persists plugin-scope state across panel rebuilds with 0 flash/0 reconnect <45s, silent refresh >=45s, 150ms delayed spinner, local guidance & model TTL, optimistic guidance switch & local busy states, and hides empty scope shortcuts", async () => {
    const flush = async (n = 12) => {
      for (let i = 0; i < n; i += 1) await Promise.resolve();
    };
    const nowIso = new Date().toISOString();
    const gcpSnap: V1PanelSnapshot = {
      hostId: "env:Gcp",
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
      ],
      repos: [{ path: "/gcp/app", name: "app" }],
      repoRoot: "/gcp/app",
      pluginVersion: PLUGIN_VERSION,
      cliVersion: PLUGIN_VERSION,
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: rowsToPipelines([
        {
          caseId: "rev-gcp-1",
          repo: "owner/app",
          branch: "feat/zero-flash",
          worktreePath: "/gcp/app",
          status: "pass",
          verdictLabel: "PASS",
          round: 1,
          arbitrated: false,
          sameFamily: false,
          userSkipped: false,
          modelLabel: "codex/gpt-6.2-astra",
          agent: "codex",
          totalTokens: 1200,
          running: false,
          sessionId: null,
          terminalHandle: null,
          startedAt: nowIso,
          updatedAt: nowIso,
        },
      ]),
      policy: {
        source: "global",
        path: "/home/dev/.config/owlgate/policy.yaml",
        crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
        review: {
          arbitrate_after: 3,
          max_rounds: 6,
          rotate_after_rounds: 3,
          rotate_after_tokens: 400_000,
          timeout_minutes: 30,
        },
        oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
        reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        rules: [],
      },
      globalPolicy: {
        source: "global",
        path: "/home/dev/.config/owlgate/policy.yaml",
        crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
        review: {
          arbitrate_after: 3,
          max_rounds: 6,
          rotate_after_rounds: 3,
          rotate_after_tokens: 400_000,
          timeout_minutes: 30,
        },
        oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
        reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        rules: [],
      },
      refreshedAt: nowIso,
      lastSuccessAt: nowIso,
    };

    const pluginStore = new Map<string, unknown>();
    const storageStore = new Map<string, unknown>([
      ["activeHost", "env:Gcp"],
      ["panelTab", "settings"],
      ["settingsTab", "review"],
    ]);
    let snapCalls = 0;
    let modelCalls = 0;
    let guidanceCalls = 0;
    let resolveColdSnap: ((v: V1PanelSnapshot) => void) | null = null;
    const hCold = loadV1PanelHarness(
      {
        "v1.snapshot": (p) => {
          if ((p as { cachedOnly?: boolean })?.cachedOnly) return null;
          snapCalls += 1;
          return new Promise<V1PanelSnapshot>((r) => { resolveColdSnap = r; });
        },
        "v1.models.list": () => {
          modelCalls += 1;
          return {
            ok: true,
            hostId: "env:Gcp",
            models: [{ id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", label: "GPT-6.2" }],
          };
        },
        "v1.guidance.status": () => {
          guidanceCalls += 1;
          return {
            ok: true,
            hostId: "env:Gcp",
            status: {
              enabled: true,
              agents: [
                {
                  id: "claude",
                  name: "Claude",
                  supported: true,
                  state: "active",
                  reason: "已生效",
                  actionHint: null,
                  configPaths: [],
                },
              ],
            },
          };
        },
        "diagnostics.list": () => ({ entries: [], reportText: "" }),
      },
      { pluginStore, storageStore },
    );

    hCold.setup({ subscriptions: [] });
    await flush(4);
    const pre150Text = collectText(hCold.Panel());
    expect(pre150Text).not.toContain("连接中…");
    expect(pre150Text).not.toContain("暂无审查记录");
    expect(pre150Text).not.toContain("查看该主机全部");
    expect(findNodes(hCold.Panel(), (n) => n.type === "Skeleton")).toHaveLength(0);
    expect(findNodes(hCold.Panel(), (n) => n.type === "Spinner")).toHaveLength(0);

    await new Promise((r) => setTimeout(r, 170));
    expect(findNodes(hCold.Panel(), (n) => n.type === "Skeleton").length).toBeGreaterThan(0);

    resolveColdSnap!(gcpSnap);
    await flush();
    expect(snapCalls).toBe(1);
    expect(modelCalls).toBe(1);

    let liveSnapCalls = 0;
    snapCalls = 0;
    modelCalls = 0;
    const hReopenFresh = loadV1PanelHarness(
      {
        "v1.snapshot": (req) => {
          const r = (req ?? {}) as { cachedOnly?: boolean };
          snapCalls += 1;
          if (!r.cachedOnly) liveSnapCalls += 1;
          return gcpSnap;
        },
        "v1.models.list": () => {
          modelCalls += 1;
          return { ok: true, hostId: "env:Gcp", models: [] };
        },
      },
      { pluginStore, storageStore },
    );
    const frame0FreshText = collectText(hReopenFresh.Panel());
    expect(frame0FreshText).not.toContain("连接中…");
    expect(frame0FreshText).toContain("缓存");
    hReopenFresh.setup({ subscriptions: [] });
    await flush();
    expect(collectText(hReopenFresh.Panel())).toContain("正常");
    expect(liveSnapCalls).toBe(0);
    expect(modelCalls).toBe(0);

    const staleAt = Date.now() - 60_000;
    const staleIso = new Date(staleAt).toISOString();
    const staleSnap = { ...gcpSnap, refreshedAt: staleIso, lastSuccessAt: staleIso };
    pluginStore.set("panel.snapshot", staleSnap);
    pluginStore.set("panel.hostCache", { "env:Gcp": { snapshot: staleSnap, liveAtMs: staleAt } });
    let resolveStaleRefresh: ((v: V1PanelSnapshot) => void) | null = null;
    snapCalls = 0;
    liveSnapCalls = 0;
    modelCalls = 0;
    const hReopenStale = loadV1PanelHarness(
      {
        "v1.snapshot": (req) => {
          const r = (req ?? {}) as { cachedOnly?: boolean };
          if (r.cachedOnly) return null;
          snapCalls += 1;
          liveSnapCalls += 1;
          return new Promise<V1PanelSnapshot>((r) => { resolveStaleRefresh = r; });
        },
        "v1.models.list": () => {
          modelCalls += 1;
          return { ok: true, hostId: "env:Gcp", models: [] };
        },
      },
      { pluginStore, storageStore },
    );
    hReopenStale.setup({ subscriptions: [] });
    await flush(4);
    expect(collectText(hReopenStale.Panel())).toContain("同步中");
    expect(collectText(hReopenStale.Panel())).not.toContain("正常");
    expect(collectText(hReopenStale.Panel())).not.toContain("连接中…");
    expect(findNodes(hReopenStale.Panel(), (n) => n.type === "Spinner")).toHaveLength(0);
    expect(liveSnapCalls).toBe(1);
    expect(pluginStore.get("panel.hostCache")).toEqual({});
    resolveStaleRefresh!(gcpSnap);
    await flush();
    expect(modelCalls).toBe(0);

    let resolveGuidanceToggle: ((v: unknown) => void) | null = null;
    let resolveGuidanceInstall: ((v: unknown) => void) | null = null;
    let resolvePing: ((v: unknown) => void) | null = null;
    let resolveCheckUpdate: ((v: unknown) => void) | null = null;
    guidanceCalls = 0;
    const localPluginStore = new Map<string, unknown>();
    const localStorageStore = new Map<string, unknown>([
      ["activeHost", "local"],
      ["panelTab", "settings"],
      ["settingsTab", "system"],
    ]);
    const localSnap: V1PanelSnapshot = {
      ...gcpSnap,
      hostId: "local",
      pipelines: [],
      refreshedAt: nowIso,
      lastSuccessAt: nowIso,
    };
    const hSys = loadV1PanelHarness(
      {
        "v1.snapshot": () => localSnap,
        "diagnostics.list": () => ({ entries: [], reportText: "" }),
        "v1.guidance.status": () => {
          guidanceCalls += 1;
          return {
            ok: true,
            hostId: "local",
            status: {
              enabled: true,
              agents: [
                {
                  id: "claude",
                  name: "Claude",
                  supported: true,
                  state: "active",
                  reason: "已生效",
                  actionHint: null,
                  configPaths: [],
                },
              ],
            },
          };
        },
        "v1.guidance.action": (p) => {
          const action = (p as { action?: string })?.action;
          if (action === "off" || action === "on") {
            return new Promise((r) => { resolveGuidanceToggle = r; });
          }
          return new Promise((r) => { resolveGuidanceInstall = r; });
        },
        "v1.ping": () => new Promise((r) => { resolvePing = r; }),
        "v1.checkUpdate": () => new Promise((r) => { resolveCheckUpdate = r; }),
      },
      { pluginStore: localPluginStore, storageStore: localStorageStore },
    );
    hSys.setup({ subscriptions: [] });
    await flush();
    expect(guidanceCalls).toBe(1);

    const gSwitch = findNodes(hSys.Panel(), (n) => n.type === "Switch" && n.props["label"] === "启用自动提醒")[0]!;
    (gSwitch.props["onChange"] as (v: boolean) => void)(false);
    const afterOptOff = hSys.Panel();
    expect(findNodes(afterOptOff, (n) => n.type === "Switch" && n.props["label"] === "启用自动提醒")[0]!.props["checked"]).toBe(false);
    expect(collectText(afterOptOff)).toContain("已关闭");
    expect(findNodes(afterOptOff, (n) => n.type === "Button" && collectText(n) === "检查更新")[0]!.props["disabled"]).toBeFalsy();
    expect(findNodes(afterOptOff, (n) => n.type === "Button" && collectText(n) === "托管")[0]!.props["disabled"]).toBeFalsy();
    resolveGuidanceToggle!({ ok: false, error: "toggle failed" });
    await flush();
    expect(findNodes(hSys.Panel(), (n) => n.type === "Switch" && n.props["label"] === "启用自动提醒")[0]!.props["checked"]).toBe(true);
    expect(collectText(hSys.Panel())).toContain("toggle failed");

    const setupTitle = findNodes(hSys.Panel(), (n) => n.type === "IconButton" && (n.props["label"] === "展开 Agent 名单" || n.props["label"] === "收起 Agent 名单"))[0]!;
    (setupTitle.props["onPress"] as () => void)();
    (findNodes(hSys.Panel(), (n) => n.type === "Button" && collectText(n) === m.guidance_install_all({}, { locale: "zh-CN" }))[0]!.props["onPress"] as () => void)();
    await flush(2);
    const duringInstall = hSys.Panel();
    expect(collectText(duringInstall)).toContain("安装中…");
    expect(findNodes(duringInstall, (n) => n.type === "Button" && collectText(n) === "检查更新")[0]!.props["disabled"]).toBeFalsy();
    expect(findNodes(duringInstall, (n) => n.type === "Button" && collectText(n) === "托管")[0]!.props["disabled"]).toBeFalsy();
    resolveGuidanceInstall!({
      ok: true,
      hostId: "local",
      status: {
        enabled: true,
        agents: [
          {
            id: "claude",
            name: "Claude",
            supported: true,
            state: "active",
            reason: "已生效",
            actionHint: null,
            configPaths: [],
          },
        ],
      },
    });
    await flush();

    (findNodes(hSys.Panel(), (n) => n.type === "Button" && collectText(n) === "检查更新")[0]!.props["onPress"] as () => void)();
    await flush(2);
    const duringCheck = hSys.Panel();
    expect(collectText(duringCheck)).toContain("检查中…");
    expect(findNodes(duringCheck, (n) => n.type === "Button" && collectText(n) === m.guidance_install_all({}, { locale: "zh-CN" }))[0]!.props["disabled"]).toBeFalsy();
    resolveCheckUpdate!({ ok: true, message: "当前已是最新版本", snapshot: localSnap });
    await flush();
    expect(resolvePing).toBeNull();

    const hLocalReopen = loadV1PanelHarness(
      {
        "v1.snapshot": () => localSnap,
        "diagnostics.list": () => ({ entries: [], reportText: "" }),
        "v1.guidance.status": () => {
          guidanceCalls += 1;
          return { ok: true, hostId: "local", status: { enabled: true, agents: [] } };
        },
      },
      { pluginStore: localPluginStore, storageStore: localStorageStore },
    );
    hLocalReopen.setup({ subscriptions: [] });
    await flush();
    expect(guidanceCalls).toBe(1);

    expect(collectText(hLocalReopen.Panel())).not.toContain("查看全部");
    expect(collectText(hLocalReopen.Panel())).not.toContain("查看该主机全部");
  });

  it("rev-1bf8d771 F1/F2/F3: syncs worker activeHost on fresh-cache reopen, keeps overlays out of persisted panel.snapshot/panel.hostCache across presence/pause, and never exposes repo A policy/path while following repo B", async () => {
    const flush = async (n = 12) => {
      for (let i = 0; i < n; i += 1) await Promise.resolve();
    };
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-panel-f123-"));
    try {
      const dbPath = join(tmpDir, "owlgate.v1.sqlite");
      const store = new SqliteV1Store(dbPath);
      const nowIso = new Date().toISOString();
      const workerHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const workerEvents = new Map<string, () => Promise<void> | void>();
      const workerStorage = new Map<string, unknown>([["activeHost", "env:Gcp"]]);
      let emitToPanel: ((ev: string, payload: unknown) => void) | null = null;
      let localPushCount = 0;

      const workerOrca: OrcaWorkerApi = {
        log: () => {},
        host: {
          call: async (method) => {
            if (method === "workspace.readContext") {
              return { workspaceId: `loc::${tmpDir}`, branch: "main", displayName: "local-wt", terminals: [] };
            }
            if (method === "workspace.list") {
              return {
                workspaces: [{ id: `loc::${tmpDir}`, hostId: null, path: tmpDir, name: "local-wt", branch: "main" }],
                projects: [{ id: "p-loc", name: "local-wt", kind: "git", hostId: null, path: tmpDir }],
                activeWorkspaceId: `loc::${tmpDir}`,
              };
            }
            return null;
          },
        },
        panels: {
          handle: (m, fn) => { workerHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); },
          post: (ev, payload) => {
            if (ev === "v1.snapshot.updated") localPushCount += 1;
            emitToPanel?.(ev, payload);
          },
        },
        hooks: { on: () => {} },
        events: { on: (ev, fn) => { workerEvents.set(ev, fn as () => Promise<void> | void); } },
        storage: {
          get: async (k) => workerStorage.get(k),
          set: async (k, v) => { workerStorage.set(k, v); },
        },
      };

      let remoteStatusCount = 0;
      createPluginWorker({
        v1DbPath: dbPath,
        agentDebounceMs: 10,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local", platform: "linux" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", platform: "linux" },
          ],
        }),
        remoteOps: {
          runRemote: async () => {
            remoteStatusCount += 1;
            return { ok: false, output: null, error: "should not call remote" };
          },
          listRepos: async () => [{ path: "/gcp/A", name: "A" }, { path: "/gcp/B", name: "B" }],
        },
      })(workerOrca);
      await flush(16);

      const localInitialSnap = (await workerHandlers.get("v1.snapshot")!({
        hostId: "local",
        repoRoot: tmpDir,
      })) as V1PanelSnapshot;
      await workerHandlers.get("v1.activeHost.set")!({ hostId: "env:Gcp" });
      expect(workerStorage.get("activeHost")).toBe("env:Gcp");

      const f1PluginStore = new Map<string, unknown>([
        ["panel.snapshot", localInitialSnap],
        ["panel.hostCache", { local: { snapshot: localInitialSnap, liveAtMs: Date.now() } }],
      ]);
      const f1StorageStore = new Map<string, unknown>([
        ["activeHost", "env:Gcp"],
        ["followWorkspace", true],
        ["panelTab", "reviewer"],
        ["listScope", "host"],
      ]);
      const hReopenLocal = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => workerHandlers.get("v1.workspaceHost")!({}),
          "v1.activeHost.set": (p) => workerHandlers.get("v1.activeHost.set")!(p),
          "v1.snapshot": (p) => workerHandlers.get("v1.snapshot")!(p),
        },
        { pluginStore: f1PluginStore, storageStore: f1StorageStore },
      );
      emitToPanel = (ev, payload) => hReopenLocal.emit(ev, payload);
      hReopenLocal.setup({ subscriptions: [] });
      await flush(16);
      expect(remoteStatusCount).toBe(0);
      expect(workerStorage.get("activeHost")).toBe("local");

      store.upsertCase({
        caseId: "case-f1-reopen-local",
        role: "reviewer",
        kind: "review",
        repo: "owlgate",
        branch: "feat/f1-local-push",
        worktreePath: tmpDir,
        status: "running",
        round: 1,
        baseSha: "111",
        lastReviewedSha: null,
        planPath: null,
        planHash: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      await workerEvents.get("agent.status.changed")!();
      await new Promise((r) => setTimeout(r, 40));
      await flush(16);
      expect(collectText(hReopenLocal.Panel())).toContain("审查 R1 · 进行中");
      selectTimelineScope(hReopenLocal.Panel(), "worktree");
      await flush();
      expect(collectText(hReopenLocal.Panel())).toContain("feat/f1-local-push");

      const gcpRepoAPol: PolicySummaryView = {
        source: "repo",
        path: "/gcp/A/.owlgate/policy.yaml",
        layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: "/gcp/A/.owlgate/policy.yaml" },
        hashes: { global: "GH1", repo: "HASH-A" },
        crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
        review: {
          arbitrate_after: 3,
          max_rounds: 6,
          rotate_after_rounds: 3,
          rotate_after_tokens: 400_000,
          timeout_minutes: 30,
        },
        oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
        reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        rules: [],
      };
      const gcpRepoBPol: PolicySummaryView = {
        ...gcpRepoAPol,
        path: "/gcp/B/.owlgate/policy.yaml",
        layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: "/gcp/B/.owlgate/policy.yaml" },
        hashes: { global: "GH1", repo: "HASH-B" },
        crossFamily: { reviewer: "require_cross" as const, oracle: "prefer_cross" as const },
      };
      const exactSnapA: V1PanelSnapshot = {
        hostId: "env:Gcp",
        hosts: [
          { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
          { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
        ],
        repos: [
          { path: "/gcp/A", name: "repoA", hasOverride: true },
          { path: "/gcp/B", name: "repoB", hasOverride: true },
        ],
        repoRoot: "/gcp/A",
        pluginVersion: PLUGIN_VERSION,
        cliVersion: PLUGIN_VERSION,
        cliMissing: false,
        cliUpdateAvailable: false,
        presence: "online",
        paused: false,
        pipelines: [],
        policy: gcpRepoAPol,
        globalPolicy: { ...gcpRepoAPol, source: "global", path: "/home/dev/.config/owlgate/policy.yaml", layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null } },
        refreshedAt: nowIso,
        lastSuccessAt: nowIso,
      };

      f1PluginStore.set("panel.hostCache", {
        local: { snapshot: localInitialSnap, liveAtMs: Date.now() },
        "env:Gcp": { snapshot: exactSnapA, liveAtMs: Date.now() },
      });
      pickHost(hReopenLocal.Panel, "env:Gcp");
      await flush(16);
      expect(workerStorage.get("activeHost")).toBe("env:Gcp");
      const pushesBeforeSuppressed = localPushCount;
      await workerEvents.get("agent.status.changed")!();
      await new Promise((r) => setTimeout(r, 40));
      await flush(16);
      expect(localPushCount).toBe(pushesBeforeSuppressed);

      for (const mode of ["fresh-with-scoped-B", "fresh-without-scoped-B", "stale-without-scoped-B"] as const) {
        const isStale = mode === "stale-without-scoped-B";
        const hasScopedB = mode === "fresh-with-scoped-B";
        const cacheAt = isStale ? Date.now() - 60_000 : Date.now();
        const cachedA = { ...exactSnapA, refreshedAt: new Date(cacheAt).toISOString(), lastSuccessAt: new Date(cacheAt).toISOString() };
        const pStore = new Map<string, unknown>([
          ["panel.snapshot", cachedA],
          ["panel.hostCache", { "env:Gcp": { snapshot: cachedA, liveAtMs: cacheAt } }],
        ]);
        if (hasScopedB) {
          pStore.set("panel.scopedPolicyCache", { "env:Gcp\0/gcp/B": { policy: gcpRepoBPol, fetchedAtMs: Date.now() } });
        }
        const sStore = new Map<string, unknown>([
          ["activeHost", "env:Gcp"],
          ["followWorkspace", true],
          ["panelTab", "settings"],
          ["settingsTab", "system"],
        ]);
        const copiedTexts: string[] = [];
        const hOverlay = loadV1PanelHarness(
          {
            "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "gcp::/gcp/B", repoRoot: "/gcp/B", worktreePath: "/gcp/B" }),
            "v1.activeHost.set": () => ({ ok: true, hostId: "env:Gcp" }),
            "v1.snapshot": (req) => {
              const r = (req ?? {}) as { cachedOnly?: boolean };
              if (r.cachedOnly && !isStale) return cachedA;
              return new Promise<V1PanelSnapshot>(() => {});
            },
            "v1.presence.set": () => new Promise(() => {}),
            "v1.pause.set": () => new Promise(() => {}),
            "v1.guidance.status": () => ({ ok: true, hostId: "env:Gcp", status: { enabled: true, agents: [] } }),
            "diagnostics.list": () => ({ entries: [], reportText: "" }),
            "diagnostics.copy": (p) => {
              copiedTexts.push(String((p as { text?: string })?.text ?? ""));
              return { ok: true };
            },
          },
          { pluginStore: pStore, storageStore: sStore },
        );
        hOverlay.setup({ subscriptions: [] });
        await flush(12);

        const tree = hOverlay.Panel();
        const text = collectText(tree);
        expect(text).not.toContain("/gcp/A/.owlgate/policy.yaml");
        if (hasScopedB) {
          expect(text).toContain("/gcp/B/.owlgate/policy.yaml");
        }
        for (const btn of findNodes(tree, (n) => n.type === "IconButton" && String(n.props["label"]).includes("复制"))) {
          (btn.props["onPress"] as () => void)();
        }
        await flush(4);
        expect(copiedTexts.some((t) => t.includes("/gcp/A"))).toBe(false);

        if (!isStale) {
          const presenceBtn = findNodes(tree, (n) => n.type === "Button" && collectText(n) === "托管")[0]!;
          (presenceBtn.props["onPress"] as () => void)();
          const pauseBtn = findNodes(hOverlay.Panel(), (n) => n.type === "IconButton" && n.props["label"] === "暂停审查")[0]!;
          (pauseBtn.props["onPress"] as () => void)();
          await flush(4);
        } else {
          expect(text).toMatch(/同步中|缓存/);
        }

        const persistedSnapAfter = pStore.get("panel.snapshot") as V1PanelSnapshot;
        expect(persistedSnapAfter.repoRoot).toBe("/gcp/A");
        expect(persistedSnapAfter.overlay).toBeUndefined();
        expect(pStore.get("panel.hostCache")).toEqual({});

        const hRebuilt = loadV1PanelHarness({}, { pluginStore: pStore, storageStore: sStore });
        expect((hRebuilt.atoms.get("panel.snapshot")?.value as V1PanelSnapshot)?.repoRoot).toBe("/gcp/A");
      }

      for (const cacheSource of ["panel-snapshot-reopen", "worker-cached-only"] as const) {
        const policyTestRepos: string[] = [];
        const activeHostSetPayloads: Array<{ hostId?: string; repoRoot?: string | null }> = [];
        const manualWorkerStorage = new Map<string, unknown>([
          ["activeHost", "env:Gcp"],
        ]);
        const manualHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
        let manualLiveRemoteCalls = 0;
        let allowInitialSeed = true;
        createPluginWorker({
          v1DbPath: dbPath,
          discoverHosts: async () => ({
            hosts: [
              { hostId: "local", label: "本地", kind: "local", platform: "linux" },
              { hostId: "env:Gcp", label: "Gcp", kind: "environment", platform: "linux" },
            ],
          }),
          remoteOps: {
            runRemote: async (_env, args) => {
              if (args[0] === "policy" && args[1] === "test") {
                const idx = args.indexOf("--repo-root");
                if (idx >= 0 && args[idx + 1]) policyTestRepos.push(args[idx + 1]!);
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "policy",
                    protocol_version: 1,
                    data: { action: "review", reason: "ok" },
                  },
                };
              }
              if (allowInitialSeed && args[0] === "status") {
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "status",
                    protocol_version: 1,
                    data: {
                      cliVersion: PLUGIN_VERSION,
                      presence: "online",
                      paused: false,
                      delegation: { presence: "online", route: "default_online", enabled: true, activeLease: null, pendingDecisions: [] },
                      pipelines: [],
                      policy: { ok: true, source: "repo", path: gcpRepoAPol.path, policy: { version: 1, cross_family: gcpRepoAPol.crossFamily, review: gcpRepoAPol.review, roles: { oracle: gcpRepoAPol.oracleCandidates, reviewer: gcpRepoAPol.reviewerCandidates }, rules: [] } },
                    },
                  },
                };
              }
              manualLiveRemoteCalls += 1;
              return { ok: false, output: null, error: `unexpected live call ${args.join(" ")}` };
            },
            listRepos: async () => [{ path: "/gcp/A", name: "repoA" }, { path: "/gcp/B", name: "repoB" }],
          },
        })({
          log: () => {},
          host: { call: async () => null },
          panels: {
            handle: (m, fn) => { manualHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); },
            post: () => {},
          },
          hooks: { on: () => {} },
          storage: {
            get: async (k) => manualWorkerStorage.get(k),
            set: async (k, v) => { manualWorkerStorage.set(k, v); },
          },
        });
        await flush(12);
        await manualHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/gcp/A" });
        allowInitialSeed = false;
        manualLiveRemoteCalls = 0;
        await manualHandlers.get("v1.activeHost.set")!({ hostId: "env:Gcp", repoRoot: "/gcp/B" });

        const manualPluginStore = new Map<string, unknown>(
          cacheSource === "panel-snapshot-reopen"
            ? [["panel.snapshot", exactSnapA]]
            : [],
        );
        const manualStorageStore = new Map<string, unknown>([
          ["activeHost", "env:Gcp"],
          ["followWorkspace", false],
          ["panelTab", "settings"],
          ["settingsTab", "system"],
        ]);
        const hManual = loadV1PanelHarness(
          {
            "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: null }),
            "v1.activeHost.set": (p) => {
              activeHostSetPayloads.push((p ?? {}) as { hostId?: string; repoRoot?: string | null });
              return manualHandlers.get("v1.activeHost.set")!(p);
            },
            "v1.snapshot": (p) => manualHandlers.get("v1.snapshot")!(p),
            "v1.guidance.status": () => ({ ok: true, hostId: "env:Gcp", status: { enabled: true, agents: [] } }),
            "diagnostics.list": () => ({ entries: [], reportText: "" }),
          },
          { pluginStore: manualPluginStore, storageStore: manualStorageStore },
        );
        hManual.setup({ subscriptions: [] });
        await flush(16);

        expect(manualLiveRemoteCalls).toBe(0);
        expect(activeHostSetPayloads).toContainEqual({ hostId: "env:Gcp", repoRoot: "/gcp/A" });
        await manualHandlers.get("v1.policyTest")!({ hostId: "env:Gcp" });
        expect(policyTestRepos).toEqual(["/gcp/A"]);
      }

      store.close();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("produces worktree pipelines in buildV1PanelSnapshot, handleV1Status, and buildPairedEnvSnapshot (including legacy CLI downgrade and Timeline expand/tone UI)", async () => {
    // The project reports cover the last 30 days, so the seeded rounds must stay recent.
    const seedStartMs = Date.now() - 3_600_000;
    const at = (min: number, sec = 0) => new Date(seedStartMs + (min * 60 + sec) * 1000).toISOString();
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-pipelines-e2e-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const store = new SqliteV1Store(dbPath);
      const wt = "/repos/owlgate/marakihau";
      store.upsertCase({
        caseId: "plan-pipe-1",
        role: "oracle",
        kind: "plan",
        repo: "/repos/owlgate",
        branch: null,
        worktreePath: wt,
        status: "approve",
        round: 1,
        baseSha: null,
        lastReviewedSha: null,
        planPath: "/tmp/plan.md",
        planHash: null,
        createdAt: at(0),
        updatedAt: at(1, 30),
      });
      store.upsertRound({
        caseId: "plan-pipe-1",
        round: 1,
        headSha: null,
        trigger: "manual",
        ruleIndex: null,
        reason: "方案评审",
        agent: "claude",
        model: "claude-opus-5-5",
        effort: "xhigh",
        family: "anthropic",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        sessionId: "sess-plan",
        terminalHandle: "term-plan",
        startedAt: at(0),
        endedAt: at(1, 30),
        result: JSON.stringify({ verdict: "APPROVE", summary: "设计方案通过" }),
      });

      store.upsertCase({
        caseId: "rev-pipe-1",
        role: "reviewer",
        kind: "review",
        repo: "/repos/owlgate",
        branch: "feat/pipeline-ui",
        worktreePath: wt,
        status: "pass",
        round: 2,
        baseSha: "0000000",
        lastReviewedSha: "2222222bbbb",
        planPath: null,
        planHash: null,
        createdAt: at(2),
        updatedAt: at(4, 45),
      });
      store.upsertRound({
        caseId: "rev-pipe-1",
        round: 1,
        headSha: "1111111aaaa",
        trigger: "push",
        ruleIndex: 2,
        reason: "推送前自动审查",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        sessionId: "sess-rev",
        terminalHandle: "term-rev",
        startedAt: at(2),
        endedAt: at(3),
        result: JSON.stringify({
          verdict: "BLOCK",
          summary: "发现 1 项严重问题",
          findings: [{ id: "F1", evidence: "fetch 未传 signal", repro: "pnpm test cancel" }],
        }),
      });
      store.upsertFinding({
        caseId: "rev-pipe-1",
        findingId: "F1",
        firstRound: 1,
        lastRound: 2,
        severity: "blocker",
        file: "src/panel.tsx",
        line: 42,
        claim: "缺少取消信号处理",
        acceptanceCriteria: "传入 AbortSignal",
        status: "resolved",
        dispute: null,
        rulingReason: null,
      });
      store.upsertRound({
        caseId: "rev-pipe-1",
        round: 2,
        headSha: "2222222bbbb",
        trigger: "push",
        ruleIndex: 2,
        reason: "修复后复审",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        sessionId: "sess-rev",
        terminalHandle: "term-rev",
        startedAt: at(4),
        endedAt: at(4, 45),
        result: JSON.stringify({ verdict: "PASS", summary: "问题全部修复" }),
      });

      const fakeOrca = makeFakeOrcaApi(async (method) => {
        if (method === "agent.listSessions") {
          return {
            sessions: [
              { sessionId: "sess-rev", terminalId: "term-rev", running: true, agent: "codex" },
            ],
          };
        }
        return { workspaces: [], projects: [] };
      });
      const localSnap = await buildV1PanelSnapshot(fakeOrca, {
        v1DbPath: dbPath,
        repoRoot: wt,
        repos: [{ path: "/repos/owlgate", name: "owlgate" }],
      });
      expect(localSnap.pipelines).toHaveLength(1);
      const p0 = localSnap.pipelines![0]!;
      expect(p0.branch).toBe("feat/pipeline-ui");
      expect(p0.state).toBe("pass");
      expect(p0.steps.map((s) => `${s.label}:${s.verdict}`)).toEqual([
        "Review R2:pass",
        "Review R1:block",
        "Plan:approve",
      ]);
      expect(p0.steps[0]!.sessionAlive).toBe(true);
      expect(p0.steps[0]!.resolved).toEqual(["F1"]);
      expect(p0.steps[1]!.raised).toEqual(["F1"]);
      expect(p0.steps[2]!.sessionAlive).toBe(false);
      expect(p0.totals.findings).toBe(1);
      expect(p0.totals.resolved).toBe(1);
      expect(p0.totals.open).toBe(0);
      expect(localSnap.projectReports?.[0]).toMatchObject({
        reviewedCases: 1,
        firstPassCount: 0,
        averageRounds: 2,
        multiRoundBlockers: 1,
      });

      const cliRes = handleV1Status(
        { positionals: [], flags: new Map([["all", true]]), json: false },
        { cwd: tmpDir, v1DbPath: dbPath },
      );
      const cliOut = cliRes.output.data as {
        reviewers: readonly Record<string, unknown>[];
        oracles: readonly Record<string, unknown>[];
        pipelines: readonly { steps: readonly unknown[] }[];
        projectReports?: readonly unknown[];
      };
      expect(cliOut.reviewers.length).toBeGreaterThanOrEqual(1);
      expect(cliOut.oracles.length).toBeGreaterThanOrEqual(1);
      expect(cliOut.pipelines).toHaveLength(1);
      expect(cliOut.pipelines[0]!.steps).toHaveLength(3);
      expect(cliOut.projectReports).toHaveLength(1);

      const remoteWithPipelines = await buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp",
        hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
        ops: {
          listRepos: async () => [{ path: "/repos/owlgate", name: "owlgate" }],
          runRemote: async () => ({
            ok: true,
            output: {
              schema_version: 1,
              ok: true,
              command: "status",
              protocol_version: 1,
              data: {
                cliVersion: "1.10.5",
                presence: "online",
                paused: false,
                delegation: { presence: "online", route: "default_online" },
                reviewers: cliOut.reviewers,
                oracles: cliOut.oracles,
                pipelines: cliOut.pipelines,
                projectReports: cliOut.projectReports,
              },
            },
          }),
        },
      });
      expect(remoteWithPipelines.hostError).toBeNull();
      expect(remoteWithPipelines.timelineSyncedAt).toBe(remoteWithPipelines.lastSuccessAt);
      expect(remoteWithPipelines.pipelines).toHaveLength(1);
      expect(remoteWithPipelines.pipelines[0]!.steps).toHaveLength(3);
      expect(remoteWithPipelines.pipelines[0]!.findings[0]).toMatchObject({
        id: "F1",
        acceptanceCriteria: "传入 AbortSignal",
        evidence: "fetch 未传 signal",
        repro: "pnpm test cancel",
      });
      expect(remoteWithPipelines.projectReports?.[0]).toMatchObject({
        reviewedCases: 1,
        firstPassCount: 0,
        averageRounds: 2,
        multiRoundBlockers: 1,
      });

      const remoteOutdated = await buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp",
        hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
        ops: {
          listRepos: async () => [{ path: "/repos/owlgate", name: "owlgate" }],
          runRemote: async () => ({
            ok: true,
            output: {
              schema_version: 1,
              ok: true,
              command: "status",
              protocol_version: 1,
              data: {
                cliVersion: "1.9.0",
                presence: "online",
                paused: false,
                reviewers: cliOut.reviewers,
                oracles: cliOut.oracles,
              },
            },
          }),
        },
      });
      expect(remoteOutdated.pipelines).toEqual([]);
      expect(remoteOutdated.timelineSyncedAt).toBeUndefined();
      expect(remoteOutdated.hostError).toContain("v1.9.0");
      expect(remoteOutdated.hostError).toContain("upgrade");

      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({
            hostId: "local",
            workspaceId: `loc::${wt}`,
            repoRoot: wt,
            worktreePath: wt,
            displayName: "marakihau",
            branch: "feat/pipeline-ui",
          }),
          "v1.snapshot": () => ({
            ...localSnap,
            worktreeDiff: {
              worktreePath: wt,
              scope: "working" as const,
              files: 12,
              added: 4889,
              deleted: 1659,
            },
          }),
          "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
        },
        { initialStorage: { activeHost: "local", followWorkspace: false, listScope: "worktree" } },
      );
      h.setup({ subscriptions: [] });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();

      const tree0 = h.Panel();
      const tree0Text = collectText(tree0);
      expect(tree0Text).toContain("未提交 · 12 个文件");
      const addedNode = findNodes(tree0, (n) => n.type === "Text" && collectText(n) === "+4,889")[0]!;
      const deletedNode = findNodes(tree0, (n) => n.type === "Text" && collectText(n) === "-1,659")[0]!;
      expect(addedNode.props["muted"] === true || addedNode.props["tone"] === "success").toBe(true);
      expect(deletedNode.props["muted"] === true || deletedNode.props["tone"] === "danger").toBe(true);
      const blockTxt = findNodes(tree0, (n) => n.type === "Text" && collectText(n) === "拦截")[0]!;
      expect(blockTxt.props["tone"]).toBe("neutral");

      const r2Item = findNodes(tree0, (n) => n.type === "ListItem" && collectText(n).includes("审查 R2"))[0]!;
      (r2Item.props["onPress"] as () => void)();
      const r2Expanded = collectText(h.Panel());
      expect(r2Expanded).toContain("修复后复审");
      expect(r2Expanded).toContain("2222222");
      expect(r2Expanded).toContain("打开终端");
      expect(r2Expanded).toContain("本轮确认修复");

      const planItem = findNodes(h.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("方案"))[0]!;
      (planItem.props["onPress"] as () => void)();
      const planExpanded = collectText(h.Panel());
      expect(planExpanded).toContain("恢复会话 · 会重启 agent");

      store.close();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("F1: keeps Settings repo label aligned with Save and unset targets across dirty drafts and Timeline workspace switches on local and paired hosts", async () => {
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    const mkPol = (repoPath: string, hasOverride: boolean): PolicySummaryView => ({
      source: hasOverride ? "repo" : "global",
      path: hasOverride ? `${repoPath}/.owlgate/policy.yaml` : "/home/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      review: {
        arbitrate_after: 3,
        max_rounds: 6,
        rotate_after_rounds: 3,
        rotate_after_tokens: 400_000,
        timeout_minutes: 10,
      },
      rules: [],
      layers: { global: "/home/.config/owlgate/policy.yaml", repo: hasOverride ? `${repoPath}/.owlgate/policy.yaml` : null },
      fieldSources: {
        "cross_family.reviewer": hasOverride ? "repo" : "global",
        "roles.reviewer": "global",
        "roles.oracle": "global",
      },
      hashes: { global: "h-g", repo: hasOverride ? `h-${repoPath}` : null },
    });

    for (const hostId of ["local", "env:Gcp"] as const) {
      const saveReqs: Array<{ hostId: string | undefined; repoRoot: string | undefined }> = [];
      const unsetReqs: Array<{ hostId: string | undefined; repoRoot: string | undefined }> = [];
      const polByRepo: Record<string, PolicySummaryView> = {
        "/repo-ov": mkPol("/repo-ov", true),
        "/repo-plain": mkPol("/repo-plain", true),
      };
      const snap: V1PanelSnapshot = {
        hostId,
        hosts: [
          { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
          { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
        ],
        repos: [
          { path: "/repo-ov", name: "overridden", hasOverride: true },
          { path: "/repo-plain", name: "plain", hasOverride: true },
        ],
        repoRoot: "/repo-ov",
        pluginVersion: "1.10.5",
        cliVersion: "1.10.5",
        cliMissing: false,
        cliUpdateAvailable: false,
        localCliPath: hostId === "local" ? "/usr/local/bin/owlgate" : null,
        connection: hostId === "local" ? "本机 CLI" : "配对环境 Gcp",
        presence: "online",
        paused: false,

        pipelines: [],
        policy: polByRepo["/repo-ov"]!,
        globalPolicy: mkPol("/repo-ov", false),
        refreshedAt: "2026-12-08T02:30:00.000Z",
      };
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({
            hostId,
            workspaceId: `${hostId}::/repo-ov`,
            repoRoot: "/repo-ov",
            worktreePath: "/repo-ov",
            displayName: "overridden",
          }),
          "v1.snapshot": () => snap,
          "v1.models.list": () => ({ ok: true, hostId, models: [] }),
          "v1.config.show": (p) => {
            const req = p as { scope?: string; repoRoot?: string };
            if (req.scope === "global") return { ok: true, scope: "global", policy: snap.globalPolicy };
            const r = req.repoRoot ?? "/repo-ov";
            return { ok: true, scope: "repo", policy: polByRepo[r] ?? mkPol(r, true) };
          },
          "v1.config.save": (p) => {
            const req = p as { hostId?: string; repoRoot?: string };
            saveReqs.push({ hostId: req.hostId, repoRoot: req.repoRoot });
            const r = req.repoRoot ?? "/repo-ov";
            return { ok: true, message: "配置已保存", policy: { ...polByRepo[r]!, crossFamily: { reviewer: "require_cross", oracle: "prefer_cross" } }, snapshot: snap };
          },
          "v1.config.unset": (p) => {
            const req = p as { hostId?: string; repoRoot?: string };
            unsetReqs.push({ hostId: req.hostId, repoRoot: req.repoRoot });
            const r = req.repoRoot ?? "/repo-plain";
            return { ok: true, message: "已恢复继承", policy: mkPol(r, false), snapshot: snap };
          },
        },
        { initialStorage: { activeHost: hostId, panelTab: "settings", settingsTab: "review", settingsScope: "/repo-ov", followWorkspace: true } },
      );
      h.setup({ subscriptions: [] });
      await flush();

      const revSel = findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0]!;
      (revSel.props["onChange"] as (v: string) => void)("require_cross");
      await flush();
      h.emit("v1.workspaceHost.changed", {
        hostId,
        workspaceId: `${hostId}::/repo-plain`,
        repoRoot: "/repo-plain",
        worktreePath: "/repo-plain",
        displayName: "plain",
      });
      await flush();

      const dirtyTree = h.Panel();
      const selectedRepoBtn = findNodes(
        dirtyTree,
        (n) => n.type === "Button" && collectText(n).startsWith("本仓库"),
      )[0]!;
      expect(collectText(selectedRepoBtn)).toBe("本仓库 overridden");
      expect(selectedRepoBtn.props["variant"]).toBe("solid");
      const saveBtn = findNodes(dirtyTree, (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
      await (saveBtn.props["onPress"] as () => Promise<void>)();
      await flush();
      expect(saveReqs[0]).toEqual({ hostId, repoRoot: "/repo-ov" });

      selectMainTab(h.Panel(), "timeline");
      await flush();
      h.emit("v1.workspaceHost.changed", {
        hostId,
        workspaceId: `${hostId}::/repo-plain`,
        repoRoot: "/repo-plain",
        worktreePath: "/repo-plain",
        displayName: "plain",
      });
      await flush();
      selectMainTab(h.Panel(), "settings");
      await flush();

      const switchedTree = h.Panel();
      const switchedBtn = findNodes(
        switchedTree,
        (n) => n.type === "Button" && collectText(n).startsWith("本仓库"),
      )[0]!;
      expect(collectText(switchedBtn)).toBe("本仓库 plain");
      expect(switchedBtn.props["variant"]).toBe("solid");
      const unsetBtn = findNodes(switchedTree, (n) => n.type === "Button" && collectText(n).includes("仓库覆盖"))[0]!;
      await (unsetBtn.props["onPress"] as () => Promise<void>)();
      await flush();
      expect(unsetReqs[0]).toEqual({ hostId, repoRoot: "/repo-plain" });
    }
  });

  it("F3: project and machine headers never report 放行 for blocked-only or empty scopes on current and legacy snapshots", async () => {
    const flush = async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    };
    const mkBaseSnap = (overrides: Partial<V1PanelSnapshot>): V1PanelSnapshot => ({
      hostId: "local",
      hosts: [{ hostId: "local", label: "本地", kind: "local", reachable: true, stale: false }],
      repos: [{ path: "/repo", name: "owlgate", aliasPaths: ["/repo/wt1"] }],
      repoRoot: "/repo",
      pluginVersion: "1.10.5",
      cliVersion: "1.10.5",
      cliMissing: false,
      cliUpdateAvailable: false,
      localCliPath: "/usr/local/bin/owlgate",
      connection: "本机 CLI",
      presence: "online",
      paused: false,

      pipelines: [],
      policy: {
        source: "default",
        path: "policy/default.yaml",
        crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        reviewerCandidates: [],
        oracleCandidates: [],
        review: {
          arbitrate_after: 3,
          max_rounds: 6,
          rotate_after_rounds: 3,
          rotate_after_tokens: 400_000,
          timeout_minutes: 10,
        },
        rules: [],
      },
      refreshedAt: "2026-12-08T02:30:00.000Z",
      ...overrides,
    });

    const mkPipe = (state: "blocked" | "pass"): NonNullable<V1PanelSnapshot["pipelines"]>[number] => ({
      worktreePath: "/repo/wt1",
      repo: "/repo",
      branch: "fix/header",
      updatedAt: "2026-12-08T02:29:00.000Z",
      state,
      totals: { durationMs: 60_000, tokens: 10_000, findings: state === "blocked" ? 1 : 0, resolved: 0, open: state === "blocked" ? 1 : 0 },
      steps: [
        {
          key: "rev-1#1",
          caseId: "rev-1",
          role: "reviewer",
          kind: "review",
          label: "审查 R1",
          round: 1,
          agent: "codex",
          model: "gpt-6.2-astra",
          effort: "high",
          family: "openai",
          startedAt: "2026-12-08T02:28:00.000Z",
          endedAt: "2026-12-08T02:29:00.000Z",
          durationMs: 60_000,
          tokens: 10_000,
          verdict: state === "blocked" ? "block" : "pass",
          conclusion: state === "blocked" ? "BLOCK" : "PASS",
          summary: state === "blocked" ? "存在阻断" : "通过",
          trigger: { kind: "push", ruleIndex: 1, reason: "默认", headSha: "aaaaaaa" },
          raised: [],
          resolved: [],
          sessionId: null,
          terminalHandle: null,
          sessionAlive: false,
        },
      ],
      findings: [],
    });

    const cases: Array<{ name: string; snap: V1PanelSnapshot; expectHeader: string; forbidRelease: boolean }> = [
      { name: "blocked current", snap: mkBaseSnap({ pipelines: [mkPipe("blocked")] }), expectHeader: "1 拦截", forbidRelease: true },
      { name: "empty current", snap: mkBaseSnap({ pipelines: [] }), expectHeader: "无记录", forbidRelease: true },
      { name: "pass current", snap: mkBaseSnap({ pipelines: [mkPipe("pass")] }), expectHeader: "放行", forbidRelease: false },
    ];

    for (const tc of cases) {
      for (const scope of ["project", "host"] as const) {
        const h = loadV1PanelHarness(
          {
            "v1.workspaceHost": () => ({
              hostId: "local",
              workspaceId: "loc::/repo/wt1",
              repoRoot: "/repo",
              worktreePath: "/repo/wt1",
              displayName: "wt1",
            }),
            "v1.snapshot": () => tc.snap,
            "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
          },
          { initialStorage: { activeHost: "local", panelTab: "timeline", listScope: scope, followWorkspace: false } },
        );
        h.setup({ subscriptions: [] });
        await flush();
        const tree = h.Panel();
        const txt = collectText(tree);
        expect(txt, `${tc.name} (${scope})`).toContain(tc.expectHeader);
        if (tc.forbidRelease) {
          const releaseNodes = findNodes(tree, (n) => n.type === "Text" && collectText(n) === "放行");
          expect(releaseNodes, `${tc.name} (${scope}) must not show 放行`).toHaveLength(0);
        }
      }
    }
  });

  it("F4: scopes expanded raised/resolved findings and arbitration rulings strictly by case ownership locally and after remote mapping", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f4-scope-"));
    let store: SqliteV1Store | null = null;
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const wtRaw = join(tmpDir, "wt-shared");
      mkdirSync(wtRaw, { recursive: true });
      const wt = realpathSync.native(wtRaw);
      store = new SqliteV1Store(dbPath);

      store.upsertCase({
        caseId: "plan-same-wt",
        role: "oracle",
        kind: "plan",
        repo: "matrix7095/owlgate",
        branch: "feat/shared-wt",
        worktreePath: wt,
        status: "approve",
        round: 1,
        baseSha: null,
        lastReviewedSha: null,
        planPath: "/tmp/p.md",
        planHash: "h1",
        createdAt: "2026-12-08T08:00:00.000Z",
        updatedAt: "2026-12-08T08:02:00.000Z",
      });
      store.upsertRound({
        caseId: "plan-same-wt",
        round: 1,
        headSha: null,
        trigger: "manual",
        ruleIndex: null,
        reason: "p.md",
        agent: "claude",
        model: "claude-opus-5-5",
        effort: "xhigh",
        family: "claude",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: "s-plan",
        result: JSON.stringify({ result: "APPROVE", summary: "方案通过" }),
        startedAt: "2026-12-08T08:00:00.000Z",
        endedAt: "2026-12-08T08:02:00.000Z",
      });
      store.upsertFinding({
        caseId: "plan-same-wt",
        findingId: "F1",
        firstRound: 1,
        lastRound: 1,
        severity: "major",
        file: "plan-doc.md",
        line: 12,
        claim: "PLAN_ONLY_CLAIM",
        status: "open",
        dispute: null,
        rulingReason: null,
      });

      store.upsertCase({
        caseId: "rev-target",
        role: "reviewer",
        kind: "review",
        repo: "matrix7095/owlgate",
        branch: "feat/shared-wt",
        worktreePath: wt,
        status: "block",
        round: 1,
        baseSha: "aaa",
        lastReviewedSha: "bbb",
        planPath: null,
        planHash: null,
        createdAt: "2026-12-08T08:05:00.000Z",
        updatedAt: "2026-12-08T08:10:00.000Z",
      });
      store.upsertRound({
        caseId: "rev-target",
        round: 1,
        headSha: "bbb",
        trigger: "push",
        ruleIndex: 2,
        reason: "src 变更",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: "s-rev",
        result: JSON.stringify({ verdict: "BLOCK", summary: "审查阻断" }),
        startedAt: "2026-12-08T08:05:00.000Z",
        endedAt: "2026-12-08T08:08:00.000Z",
      });
      store.upsertFinding({
        caseId: "rev-target",
        findingId: "F1",
        firstRound: 1,
        lastRound: 1,
        severity: "blocker",
        file: "src/target.ts",
        line: 99,
        claim: "REVIEW_ONLY_CLAIM",
        status: "upheld",
        dispute: "TARGET_DISPUTE",
        rulingReason: "TARGET_RULING",
      });

      store.upsertCase({
        caseId: "rev-unrelated",
        role: "reviewer",
        kind: "review",
        repo: "matrix7095/owlgate",
        branch: "feat/shared-wt",
        worktreePath: wt,
        status: "pass",
        round: 1,
        baseSha: "000",
        lastReviewedSha: "111",
        planPath: null,
        planHash: null,
        createdAt: "2026-12-08T07:50:00.000Z",
        updatedAt: "2026-12-08T07:55:00.000Z",
      });
      store.upsertRound({
        caseId: "rev-unrelated",
        round: 1,
        headSha: "111",
        trigger: "push",
        ruleIndex: 2,
        reason: "旧审查",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: "s-old",
        result: JSON.stringify({ verdict: "PASS", summary: "旧通过" }),
        startedAt: "2026-12-08T07:50:00.000Z",
        endedAt: "2026-12-08T07:55:00.000Z",
      });
      store.upsertFinding({
        caseId: "rev-unrelated",
        findingId: "F1",
        firstRound: 1,
        lastRound: 1,
        severity: "minor",
        file: "src/unrelated.ts",
        line: 7,
        claim: "UNRELATED_CLAIM",
        status: "overruled",
        dispute: "UNRELATED_DISPUTE",
        rulingReason: "UNRELATED_RULING",
      });

      store.upsertCase({
        caseId: "arb-target",
        role: "oracle",
        kind: "arbitrate",
        repo: "matrix7095/owlgate",
        branch: "feat/shared-wt",
        worktreePath: wt,
        status: "decided",
        round: 1,
        baseSha: "aaa",
        lastReviewedSha: "bbb",
        planPath: "rev-target",
        planHash: null,
        createdAt: "2026-12-08T08:09:00.000Z",
        updatedAt: "2026-12-08T08:10:00.000Z",
      });
      store.upsertRound({
        caseId: "arb-target",
        round: 1,
        headSha: "bbb",
        trigger: "auto_arbitrate",
        ruleIndex: null,
        reason: "Oracle arbitration for rev-target",
        agent: "claude",
        model: "claude-opus-5-5",
        effort: "xhigh",
        family: "claude",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: "s-arb",
        result: JSON.stringify({
          result: "RULED",
          rulings: [{ finding_id: "F1", ruling: "upheld", reason: "TARGET_RULING" }],
        }),
        startedAt: "2026-12-08T08:09:00.000Z",
        endedAt: "2026-12-08T08:10:00.000Z",
      });

      store.upsertCase({
        caseId: "arb-target-2",
        role: "oracle",
        kind: "arbitrate",
        repo: "matrix7095/owlgate",
        branch: "feat/shared-wt",
        worktreePath: wt,
        status: "running",
        round: 1,
        baseSha: "aaa",
        lastReviewedSha: "bbb",
        planPath: "rev-target",
        planHash: null,
        createdAt: "2026-12-08T08:11:00.000Z",
        updatedAt: "2026-12-08T08:11:00.000Z",
      });
      store.upsertRound({
        caseId: "arb-target-2",
        round: 1,
        headSha: "bbb",
        trigger: "auto_arbitrate",
        ruleIndex: null,
        reason: "Oracle arbitration for rev-target (2nd)",
        agent: "claude",
        model: "claude-opus-5-5",
        effort: "xhigh",
        family: "claude",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: "s-arb-2",
        result: null,
        startedAt: "2026-12-08T08:11:00.000Z",
        endedAt: null,
      });

      const buildBothSnaps = async () => {
        const fakeOrca = makeFakeOrcaApi(async () => ({ sessions: [], workspaces: [], projects: [] }));
        const localSnap = await buildV1PanelSnapshot(fakeOrca, { v1DbPath: dbPath, repoRoot: wt });
        const cliRes = handleV1Status(
          { flags: new Map([["all", true]]), positionals: [], json: false },
          { cwd: wt, v1DbPath: dbPath },
        );
        const cliData = cliRes.output.data as Record<string, unknown>;
        const remoteSnap = await buildPairedEnvSnapshot("Gcp", {
          hostId: "env:Gcp",
          hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
          ops: {
            listRepos: async () => [{ path: wt, name: "wt-shared" }],
            runRemote: async () => ({
              ok: true,
              output: { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: cliData },
            }),
          },
        });
        return [
          ["local", localSnap],
          ["remote", remoteSnap],
        ] as const;
      };

      const pendingSnaps = await buildBothSnaps();
      for (const [label, snap] of pendingSnaps) {
        const hostId = snap.hostId ?? "local";
        const h = loadV1PanelHarness(
          {
            "v1.workspaceHost": () => ({
              hostId,
              workspaceId: `${hostId}::${wt}`,
              repoRoot: wt,
              worktreePath: wt,
              displayName: "wt-shared",
            }),
            "v1.snapshot": () => snap,
            "v1.models.list": () => ({ ok: true, hostId, models: [] }),
          },
          { initialStorage: { activeHost: hostId, panelTab: "timeline", listScope: "worktree", followWorkspace: false } },
        );
        h.setup({ subscriptions: [] });
        for (let i = 0; i < 6; i += 1) await Promise.resolve();

        const getExpandedDetailText = (tree: unknown): string => {
          const box = findNodes(
            tree,
            (n) => n.type === "Box" && n.props["background"] === "muted" && collectText(n).includes("触发："),
          )[0];
          expect(box, `${label} expanded detail box`).toBeDefined();
          return collectText(box);
        };

        const revItem = findNodes(h.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("审查 R1") && collectText(n).includes("拦截"))[0]!;
        (revItem.props["onPress"] as () => void)();
        const revTxt = getExpandedDetailText(h.Panel());
        expect(revTxt, `${label} rev`).toContain("REVIEW_ONLY_CLAIM");
        expect(revTxt, `${label} rev`).toContain("src/target.ts:99");
        expect(revTxt, `${label} rev`).not.toContain("PLAN_ONLY_CLAIM");
        expect(revTxt, `${label} rev`).not.toContain("UNRELATED_CLAIM");

        const planItem = findNodes(h.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("方案"))[0]!;
        (planItem.props["onPress"] as () => void)();
        const planTxt = getExpandedDetailText(h.Panel());
        expect(planTxt, `${label} plan`).toContain("PLAN_ONLY_CLAIM");
        expect(planTxt, `${label} plan`).toContain("plan-doc.md:12");
        expect(planTxt, `${label} plan`).not.toContain("REVIEW_ONLY_CLAIM");

        const arbItems = findNodes(h.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("仲裁"));
        expect(arbItems).toHaveLength(2);
        (arbItems[0]!.props["onPress"] as () => void)();
        const pendingArbTxt = getExpandedDetailText(h.Panel());
        expect(pendingArbTxt, `${label} pending arb-2`).not.toContain("TARGET_RULING");
        expect(pendingArbTxt, `${label} pending arb-2`).not.toContain("UNRELATED_RULING");

        (arbItems[1]!.props["onPress"] as () => void)();
        const arb1Txt = getExpandedDetailText(h.Panel());
        expect(arb1Txt, `${label} arb-1`).toContain("TARGET_RULING");
        expect(arb1Txt, `${label} arb-1`).not.toContain("UNRELATED_DISPUTE");
        expect(arb1Txt, `${label} arb-1`).not.toContain("UNRELATED_RULING");
      }

      store.upsertFinding({
        caseId: "rev-target",
        findingId: "F1",
        firstRound: 1,
        lastRound: 1,
        severity: "blocker",
        file: "src/target.ts",
        line: 99,
        claim: "REVIEW_ONLY_CLAIM",
        status: "overruled",
        dispute: "TARGET_DISPUTE",
        rulingReason: "SECOND_ARB_RULING",
      });
      store.upsertRound({
        caseId: "arb-target-2",
        round: 1,
        headSha: "bbb",
        trigger: "auto_arbitrate",
        ruleIndex: null,
        reason: "Oracle arbitration for rev-target (2nd)",
        agent: "claude",
        model: "claude-opus-5-5",
        effort: "xhigh",
        family: "claude",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: "s-arb-2",
        result: JSON.stringify({
          result: "RULED",
          rulings: [{ finding_id: "F1", ruling: "overruled", reason: "SECOND_ARB_RULING" }],
        }),
        startedAt: "2026-12-08T08:11:00.000Z",
        endedAt: "2026-12-08T08:12:00.000Z",
      });
      store.upsertCase({
        caseId: "arb-target-2",
        role: "oracle",
        kind: "arbitrate",
        repo: "matrix7095/owlgate",
        branch: "feat/shared-wt",
        worktreePath: wt,
        status: "decided",
        round: 1,
        baseSha: "aaa",
        lastReviewedSha: "bbb",
        planPath: "rev-target",
        planHash: null,
        createdAt: "2026-12-08T08:11:00.000Z",
        updatedAt: "2026-12-08T08:12:00.000Z",
      });

      const settledSnaps = await buildBothSnaps();
      for (const [label, snap] of settledSnaps) {
        const hostId = snap.hostId ?? "local";
        const h = loadV1PanelHarness(
          {
            "v1.workspaceHost": () => ({
              hostId,
              workspaceId: `${hostId}::${wt}`,
              repoRoot: wt,
              worktreePath: wt,
              displayName: "wt-shared",
            }),
            "v1.snapshot": () => snap,
            "v1.models.list": () => ({ ok: true, hostId, models: [] }),
          },
          { initialStorage: { activeHost: hostId, panelTab: "timeline", listScope: "worktree", followWorkspace: false } },
        );
        h.setup({ subscriptions: [] });
        for (let i = 0; i < 6; i += 1) await Promise.resolve();

        const getExpandedDetailText = (tree: unknown): string => {
          const box = findNodes(
            tree,
            (n) => n.type === "Box" && n.props["background"] === "muted" && collectText(n).includes("触发："),
          )[0];
          expect(box, `${label} settled detail box`).toBeDefined();
          return collectText(box);
        };
        const arbItems = findNodes(h.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("仲裁"));
        expect(arbItems).toHaveLength(2);
        (arbItems[0]!.props["onPress"] as () => void)();
        const arb2Txt = getExpandedDetailText(h.Panel());
        expect(arb2Txt, `${label} settled arb-2`).toContain("SECOND_ARB_RULING");
        expect(arb2Txt, `${label} settled arb-2`).not.toContain("TARGET_RULING");
        (arbItems[1]!.props["onPress"] as () => void)();
        const arb1Txt = getExpandedDetailText(h.Panel());
        expect(arb1Txt, `${label} settled arb-1`).toContain("TARGET_RULING");
        expect(arb1Txt, `${label} settled arb-1`).not.toContain("SECOND_ARB_RULING");
      }

      store.close();
      store = null;
    } finally {
      store?.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("F5: jumpPairedEnvViaCli never starts an agent or focuses wrong terminals on open-only actions, and only resumes explicitly closed sessions", async () => {
    const emptyCalls: string[][] = [];
    const emptyRes = await jumpPairedEnvViaCli(
      "Gcp",
      { worktreePath: "/remote/wt", agent: "codex", sessionId: "sess-target", running: true },
      {
        orcaBin: "orca",
        runJson: async (_bin, args) => {
          emptyCalls.push([...args]);
          if (args[0] === "terminal" && args[1] === "list") return { ok: true, result: { terminals: [] } };
          if (args[0] === "worktree" && args[1] === "activate") return { ok: true, result: { hostWindow: "win-1" } };
          return { ok: false };
        },
      },
    );
    expect(emptyRes.ok).toBe(true);
    expect(emptyRes.mode).toBe("workspace_focused");
    expect(emptyCalls.some((a) => a[0] === "terminal" && a[1] === "create")).toBe(false);
    expect(emptyCalls.some((a) => a[0] === "terminal" && a[1] === "switch")).toBe(false);

    const mismatchCalls: string[][] = [];
    const mismatchRes = await jumpPairedEnvViaCli(
      "Gcp",
      { worktreePath: "/remote/wt", agent: "codex", sessionId: "sess-target", running: true },
      {
        orcaBin: "orca",
        runJson: async (_bin, args) => {
          mismatchCalls.push([...args]);
          if (args[0] === "terminal" && args[1] === "list") {
            return {
              ok: true,
              result: {
                terminals: [
                  { handle: "t-other", title: "codex", agentIdentity: "codex", sessionId: "sess-other", worktreePath: "/remote/wt" },
                ],
              },
            };
          }
          if (args[0] === "worktree" && args[1] === "activate") return { ok: true, result: { hostWindow: "win-1" } };
          return { ok: false };
        },
      },
    );
    expect(mismatchRes.mode).toBe("workspace_focused");
    expect(mismatchCalls.some((a) => a[0] === "terminal" && a[1] === "switch")).toBe(false);
    expect(mismatchCalls.some((a) => a[0] === "terminal" && a[1] === "create")).toBe(false);

    const ambigCalls: string[][] = [];
    const ambigRes = await jumpPairedEnvViaCli(
      "Gcp",
      { worktreePath: "/remote/wt", agent: "codex", running: true, allowResume: false },
      {
        orcaBin: "orca",
        runJson: async (_bin, args) => {
          ambigCalls.push([...args]);
          if (args[0] === "terminal" && args[1] === "list") {
            return {
              ok: true,
              result: {
                terminals: [
                  { handle: "t-1", title: "codex 1", agentIdentity: "codex", worktreePath: "/remote/wt" },
                  { handle: "t-2", title: "codex 2", agentIdentity: "codex", worktreePath: "/remote/wt" },
                ],
              },
            };
          }
          if (args[0] === "worktree" && args[1] === "activate") return { ok: true, result: { hostWindow: "none" } };
          return { ok: false };
        },
      },
    );
    expect(ambigRes.ok).toBe(false);
    expect(ambigRes.mode).toBe("workspace_fallback");
    expect(ambigCalls.some((a) => a[0] === "terminal" && a[1] === "switch")).toBe(false);
    expect(ambigCalls.some((a) => a[0] === "terminal" && a[1] === "create")).toBe(false);

    for (const agentVal of ["codex", null] as const) {
      const staleCalls: string[][] = [];
      const staleRes = await jumpPairedEnvViaCli(
        "Gcp",
        { worktreePath: "/remote/wt", agent: agentVal, sessionId: null, terminalHandle: "t-stale", running: true, allowResume: false },
        {
          orcaBin: "orca",
          runJson: async (_bin, args) => {
            staleCalls.push([...args]);
            if (args[0] === "terminal" && args[1] === "switch") return { ok: false, error: "not found" };
            if (args[0] === "terminal" && args[1] === "list") {
              return {
                ok: true,
                result: {
                  terminals: [{ handle: "t-author", title: "codex", agentIdentity: "codex", worktreePath: "/remote/wt" }],
                },
              };
            }
            if (args[0] === "worktree" && args[1] === "activate") return { ok: true, result: { hostWindow: "win-1" } };
            return { ok: false };
          },
        },
      );
      expect(staleRes.mode).toBe("workspace_focused");
      expect(staleCalls.some((a) => a[0] === "terminal" && a[1] === "switch" && a.includes("t-author"))).toBe(false);
      expect(staleCalls.some((a) => a[0] === "terminal" && a[1] === "create")).toBe(false);
    }

    const matchCalls: string[][] = [];
    const matchRes = await jumpPairedEnvViaCli(
      "Gcp",
      { worktreePath: "/remote/wt", agent: "codex", sessionId: "sess-target", terminalHandle: "t-exact", running: true },
      {
        orcaBin: "orca",
        runJson: async (_bin, args) => {
          matchCalls.push([...args]);
          if (args[0] === "terminal" && args[1] === "switch" && args.includes("t-exact")) {
            return { ok: true, result: { focus: { navigated: true } } };
          }
          return { ok: false };
        },
      },
    );
    expect(matchRes).toEqual({ ok: true, mode: "focused" });
    expect(matchCalls).toEqual([["terminal", "switch", "--environment", "Gcp", "--terminal", "t-exact"]]);

    for (const [agent, sess, expectedCmd] of [
      ["codex", "sess-codex-1", "codex resume sess-codex-1"],
      ["claude", "sess-claude-1", "claude --resume sess-claude-1"],
    ] as const) {
      const resumeCalls: string[][] = [];
      const res = await jumpPairedEnvViaCli(
        "Gcp",
        { worktreePath: "/remote/wt", agent, sessionId: sess, running: false, allowResume: true },
        {
          orcaBin: "orca",
          runJson: async (_bin, args) => {
            resumeCalls.push([...args]);
            if (args[0] === "terminal" && args[1] === "list") return { ok: true, result: { terminals: [] } };
            if (args[0] === "terminal" && args[1] === "create") {
              return { ok: true, result: { terminal: { handle: "t-resumed" } } };
            }
            if (args[0] === "terminal" && args[1] === "switch" && args.includes("t-resumed")) {
              return { ok: true, result: { focus: { navigated: true } } };
            }
            return { ok: false };
          },
        },
      );
      expect(res).toEqual({ ok: true, mode: "resumed" });
      const createCall = resumeCalls.find((a) => a[0] === "terminal" && a[1] === "create");
      expect(createCall).toBeDefined();
      expect(createCall).toContain(expectedCmd);
    }

    const jumpPayloads: Array<Record<string, unknown>> = [];
    const jumpSnap: V1PanelSnapshot = {
      hostId: "env:Gcp",
      hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
      repos: [{ path: "/remote/wt", name: "wt" }],
      repoRoot: "/remote/wt",
      pluginVersion: "1.10.5",
      cliVersion: "1.10.5",
      cliMissing: false,
      cliUpdateAvailable: false,
      localCliPath: null,
      connection: "配对环境 Gcp",
      presence: "online",
      paused: false,

      pipelines: [
        {
          worktreePath: "/remote/wt",
          repo: "/remote/wt",
          branch: "feat/jump",
          updatedAt: "2026-12-08T09:00:00.000Z",
          state: "running",
          totals: { durationMs: 60_000, tokens: 5000, findings: 0, resolved: 0, open: 0 },
          steps: [
            {
              key: "rev-run#2",
              caseId: "rev-run",
              role: "reviewer",
              kind: "review",
              label: "审查 R2",
              round: 2,
              agent: "codex",
              model: "gpt-6.2-astra",
              effort: "high",
              family: "openai",
              startedAt: "2026-12-08T08:59:00.000Z",
              endedAt: null,
              durationMs: 60_000,
              tokens: 5000,
              verdict: "running",
              conclusion: "RUNNING",
              summary: "审查运行中",
              trigger: { kind: "push", ruleIndex: 1, reason: "默认", headSha: "1111111" },
              raised: [],
              resolved: [],
              sessionId: "sess-live",
              terminalHandle: "t-live",
              sessionAlive: true,
            },
            {
              key: "rev-run#1",
              caseId: "rev-run",
              role: "reviewer",
              kind: "review",
              label: "审查 R1",
              round: 1,
              agent: "codex",
              model: "gpt-6.2-astra",
              effort: "high",
              family: "openai",
              startedAt: "2026-12-08T08:50:00.000Z",
              endedAt: "2026-12-08T08:55:00.000Z",
              durationMs: 300_000,
              tokens: 5000,
              verdict: "block",
              conclusion: "BLOCK",
              summary: "发现问题",
              trigger: { kind: "push", ruleIndex: 1, reason: "默认", headSha: "0000000" },
              raised: [],
              resolved: [],
              sessionId: "sess-closed",
              terminalHandle: null,
              sessionAlive: false,
            },
          ],
          findings: [],
        },
      ],
      policy: {
        source: "default",
        path: "policy/default.yaml",
        crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        reviewerCandidates: [],
        oracleCandidates: [],
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 10 },
        rules: [],
      },
      refreshedAt: "2026-12-08T09:00:00.000Z",
    };
    const hJump = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({
          hostId: "env:Gcp",
          workspaceId: "gcp::/remote/wt",
          repoRoot: "/remote/wt",
          worktreePath: "/remote/wt",
          displayName: "wt",
        }),
        "v1.snapshot": () => jumpSnap,
        "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
        "v1.jump": (p) => {
          jumpPayloads.push(p as Record<string, unknown>);
          return { ok: true, mode: "focused" };
        },
      },
      { initialStorage: { activeHost: "env:Gcp", panelTab: "timeline", listScope: "worktree", followWorkspace: false } },
    );
    hJump.setup({ subscriptions: [] });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();

    const collapsedOpen = findNodes(hJump.Panel(), (n) => n.type === "Button" && collectText(n) === "打开终端")[0]!;
    await (collapsedOpen.props["onPress"] as () => Promise<void>)();
    expect(jumpPayloads[0]).toMatchObject({ sessionId: "sess-live", running: true, allowResume: false });

    const r2Item = findNodes(hJump.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("审查 R2"))[0]!;
    (r2Item.props["onPress"] as () => void)();
    const expandedOpen = findNodes(hJump.Panel(), (n) => n.type === "Button" && collectText(n) === "打开终端")[0]!;
    await (expandedOpen.props["onPress"] as () => Promise<void>)();
    expect(jumpPayloads[1]).toMatchObject({ sessionId: "sess-live", running: true, allowResume: false });

    const r1Item = findNodes(hJump.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("审查 R1"))[0]!;
    (r1Item.props["onPress"] as () => void)();
    const restoreBtn = findNodes(hJump.Panel(), (n) => n.type === "Button" && collectText(n).includes("恢复会话"))[0]!;
    await (restoreBtn.props["onPress"] as () => Promise<void>)();
    expect(jumpPayloads[2]).toMatchObject({ sessionId: "sess-closed", running: false, allowResume: true });
  });

  it("F12: worktree, project, and machine scope summaries surface human escalation even after a prior plan revision", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f12-human-"));
    let store: SqliteV1Store | null = null;
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const wtRaw = join(tmpDir, "wt-f12");
      mkdirSync(wtRaw, { recursive: true });
      const wt = realpathSync.native(wtRaw);
      store = new SqliteV1Store(dbPath);
      store.upsertCase({
        caseId: "rev-f12",
        role: "reviewer",
        kind: "review",
        repo: "matrix7095/owlgate",
        branch: "feat/f12",
        worktreePath: wt,
        status: "pass",
        round: 1,
        baseSha: "aaa",
        lastReviewedSha: "bbb",
        planPath: null,
        planHash: null,
        createdAt: "2026-12-08T00:55:00.000Z",
        updatedAt: "2026-12-08T01:00:00.000Z",
      });
      store.upsertRound({
        caseId: "rev-f12",
        round: 1,
        headSha: "bbb",
        trigger: "push",
        ruleIndex: 1,
        reason: "默认",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: null,
        result: JSON.stringify({ verdict: "PASS", summary: "通过" }),
        startedAt: "2026-12-08T00:55:00.000Z",
        endedAt: "2026-12-08T01:00:00.000Z",
      });
      store.upsertCase({
        caseId: "plan-f12",
        role: "oracle",
        kind: "plan",
        repo: "matrix7095/owlgate",
        branch: "feat/f12",
        worktreePath: wt,
        status: "revise",
        round: 1,
        baseSha: null,
        lastReviewedSha: null,
        planPath: "/tmp/p.md",
        planHash: "h",
        createdAt: "2026-12-08T01:55:00.000Z",
        updatedAt: "2026-12-08T02:00:00.000Z",
      });
      store.upsertRound({
        caseId: "plan-f12",
        round: 1,
        headSha: null,
        trigger: "manual",
        ruleIndex: null,
        reason: "p.md",
        agent: "claude",
        model: "claude-opus-5-5",
        effort: "xhigh",
        family: "claude",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: null,
        result: JSON.stringify({ result: "REVISE", summary: "需修订" }),
        startedAt: "2026-12-08T01:55:00.000Z",
        endedAt: "2026-12-08T02:00:00.000Z",
      });
      store.upsertCase({
        caseId: "dec-f12",
        role: "oracle",
        kind: "decide",
        repo: "matrix7095/owlgate",
        branch: "feat/f12",
        worktreePath: wt,
        status: "human",
        round: 1,
        baseSha: null,
        lastReviewedSha: null,
        planPath: null,
        planHash: null,
        createdAt: "2026-12-08T02:55:00.000Z",
        updatedAt: "2026-12-08T03:00:00.000Z",
      });
      store.upsertRound({
        caseId: "dec-f12",
        round: 1,
        headSha: null,
        trigger: "manual",
        ruleIndex: null,
        reason: "options.yaml",
        agent: "claude",
        model: "claude-opus-5-5",
        effort: "xhigh",
        family: "claude",
        orcaRunId: null,
        orcaTaskId: null,
        orcaDispatchId: null,
        terminalHandle: null,
        sessionId: null,
        result: JSON.stringify({ result: "ESCALATE_HUMAN", summary: "转人工拍板" }),
        startedAt: "2026-12-08T02:55:00.000Z",
        endedAt: "2026-12-08T03:00:00.000Z",
      });

      const fakeOrca = makeFakeOrcaApi(async () => ({ sessions: [], workspaces: [], projects: [] }));
      const localSnap = await buildV1PanelSnapshot(fakeOrca, { v1DbPath: dbPath, repoRoot: wt });
      expect(localSnap.pipelines![0]!.state).toBe("human");

      for (const scope of ["worktree", "project", "host"] as const) {
        const h = loadV1PanelHarness(
          {
            "v1.workspaceHost": () => ({
              hostId: "local",
              workspaceId: `loc::${wt}`,
              repoRoot: wt,
              worktreePath: wt,
              displayName: "wt-f12",
            }),
            "v1.snapshot": () => localSnap,
            "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
          },
          { initialStorage: { activeHost: "local", panelTab: "timeline", listScope: scope, followWorkspace: false } },
        );
        h.setup({ subscriptions: [] });
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
        const txt = collectText(h.Panel());
        expect(txt, `scope=${scope}`).toContain("需人工");
      }

      store.close();
      store = null;
    } finally {
      store?.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rev-9d6941dc F4: opening panel and switching hosts with v1.11 persisted caches missing crossFamily (policy & globalPolicy) recovers via live refresh without crashing", async () => {
    const legacyPolicyMissingCrossFamily = {
      source: "default",
      path: "",
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [],
      reviewerCandidates: [],
      rules: [],
    };
    const makeLiveSnap = (hostId: string, repoRoot: string): V1PanelSnapshot => ({
      hostId,
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false, platform: "linux" },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false, platform: "linux" },
      ],
      repos: [{ path: repoRoot, name: "repo", hasOverride: false }],
      repoRoot,
      pluginVersion: "2.0.0",
      cliVersion: "2.0.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [],
      policy: {
        source: "default",
        path: "policy/default.yaml",
        crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
        reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        rules: [],
      },
      globalPolicy: {
        source: "default",
        path: "policy/default.yaml",
        crossFamily: { reviewer: "require_cross", oracle: "prefer_cross" },
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
        reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        rules: [],
      },
      lastSuccessAt: new Date().toISOString(),
      refreshedAt: new Date().toISOString(),
    });

    const v111LocalSnap = { ...makeLiveSnap("local", "/local/repo"), policy: legacyPolicyMissingCrossFamily, globalPolicy: legacyPolicyMissingCrossFamily };
    const v111GcpSnap = { ...makeLiveSnap("env:Gcp", "/gcp/repo"), policy: legacyPolicyMissingCrossFamily, globalPolicy: legacyPolicyMissingCrossFamily };
    const liveLocal = makeLiveSnap("local", "/local/repo");
    const liveGcp = makeLiveSnap("env:Gcp", "/gcp/repo");

    const liveSnapCalls: string[] = [];
    const pluginStore = new Map<string, unknown>([
      ["panel.snapshot", v111LocalSnap],
      [
        "panel.hostCache",
        {
          local: { snapshot: v111LocalSnap, liveAtMs: Date.now() },
          "env:Gcp": { snapshot: v111GcpSnap, liveAtMs: Date.now() },
        },
      ],
      [
        "panel.scopedPolicyCache",
        {
          "local\0__global__": { policy: legacyPolicyMissingCrossFamily, fetchedAtMs: Date.now() },
          "env:Gcp\0__global__": { policy: legacyPolicyMissingCrossFamily, fetchedAtMs: Date.now() },
        },
      ],
    ]);
    const storageStore = new Map<string, unknown>([
      ["activeHost", "local"],
      ["panelTab", "settings"],
      ["settingsTab", "review"],
      ["settingsScope", "__global__"],
      ["followWorkspace", false],
    ]);

    const h = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: null }),
        "v1.activeHost.set": () => ({ ok: true }),
        "v1.snapshot": (req) => {
          const r = (req ?? {}) as { hostId?: string; cachedOnly?: boolean };
          if (r.cachedOnly) return null;
          const hid = r.hostId ?? "local";
          liveSnapCalls.push(hid);
          return hid === "env:Gcp" ? liveGcp : liveLocal;
        },
        "v1.config.show": (req) => {
          const r = (req ?? {}) as { hostId?: string };
          return { ok: true, scope: "global", policy: (r.hostId === "env:Gcp" ? liveGcp : liveLocal).globalPolicy! };
        },
        "v1.models.list": (req) => ({ ok: true, hostId: ((req ?? {}) as { hostId?: string }).hostId ?? "local", models: [] }),
      },
      { pluginStore, storageStore },
    );

    const flush = async (n = 20) => { for (let i = 0; i < n; i += 1) await Promise.resolve(); };
    expect(() => h.Panel()).not.toThrow();
    h.setup({ subscriptions: [] });
    await flush(20);
    const assertSettingsUsable = () => {
      const tree = h.Panel();
      const txt = collectText(tree);
      expect(txt).toContain("gpt-6.2-astra");
      expect(txt).toContain("claude-opus-5-5");
      const revFamSelect = findNodes(tree, (n) => n.type === "Select" && n.props["label"] === "Reviewer 跨家族策略")[0];
      expect(revFamSelect?.props["value"]).toBe("require_cross");
      return tree;
    };

    expect(liveSnapCalls).toContain("local");
    assertSettingsUsable();

    pickHost(h.Panel, "env:Gcp");
    await flush(20);
    expect(liveSnapCalls).toContain("env:Gcp");
    assertSettingsUsable();
  });

  it("never renders 版本过旧 or vX → vX when cliVersion === pluginVersion, renders CLI 较新 when cliVersion > pluginVersion, and distinguishes sync vs channel timestamps", async () => {
    const basePolicy = {
      source: "default" as const,
      path: "policy/default.yaml",
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "any" as const },
      review: { arbitrateAfter: 3, maxRounds: 6, rotateAfterRounds: null, rotateAfterTokens: null },
      oracleCandidates: [],
      reviewerCandidates: [],
      rules: [],
      warnings: [],
    };
    const syncIso = "2026-12-09T06:11:00.000Z";
    const channelMs = Date.parse("2026-12-09T12:15:00.000Z");

    const sameVerSnap = {
      hostId: "env:Gcp",
      hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: false, stale: true }],
      pluginVersion: "1.10.4",
      cliVersion: "1.10.4",
      cliMissing: false,
      cliUpdateAvailable: true,
      localCliPath: null,
      connection: "配对环境 Gcp",
      refreshedAt: "2026-12-09T12:16:00.000Z",
      lastSuccessAt: syncIso,
      dataStale: true,
      hostError: "未收到远端 CLI 起始标记（输出可能已被截断）。",
      connectionStats: {
        transport: "orca_subprocess" as const,
        spawnsPerCall: 2,
        lastRoundTripMs: 6300,
        medianRoundTripMs: 10900,
        lastOkAt: channelMs,
        lastError: "未收到远端 CLI 起始标记（输出可能已被截断）。",
      },
      repos: [],
      repoRoot: "/remote/repo",
      presence: "online" as const,
      paused: false,
      pipelines: [],
      policy: basePolicy,
    };
    const hSame = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: null, repoRoot: "/remote/repo", worktreePath: null }),
        "v1.snapshot": () => sameVerSnap,
        "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
        "v1.guidance.status": () => ({ ok: true, hostId: "env:Gcp", status: { enabled: false, agents: [] } }),
      },
      { initialStorage: { activeHost: "env:Gcp", panelTab: "settings", settingsTab: "system", followWorkspace: false } },
    );
    hSame.setup({ subscriptions: [] });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    const sameTxt = collectText(hSame.Panel());
    expect(sameTxt).not.toContain("版本过旧");
    expect(sameTxt).not.toContain("v1.10.4 → v1.10.4");
    expect(sameTxt).toContain("最新");
    expect(sameTxt).toContain("最后同步");
    expect(sameTxt).toContain(m.system_conn_last_contact({}, { locale: "zh-CN" }));

    const newerCliSnap = {
      ...sameVerSnap,
      cliVersion: "1.11.0",
      cliUpdateAvailable: false,
      dataStale: false,
      hostError: null,
      hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false }],
    };
    const hNewer = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: null, repoRoot: "/remote/repo", worktreePath: null }),
        "v1.snapshot": () => newerCliSnap,
        "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
        "v1.guidance.status": () => ({ ok: true, hostId: "env:Gcp", status: { enabled: false, agents: [] } }),
      },
      { initialStorage: { activeHost: "env:Gcp", panelTab: "settings", settingsTab: "system", followWorkspace: false } },
    );
    hNewer.setup({ subscriptions: [] });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    const newerTxt = collectText(hNewer.Panel());
    expect(newerTxt).toContain("CLI 较新");
    expect(newerTxt).toContain("v1.11.0（高于插件 v1.10.4）");
    expect(newerTxt).not.toContain("版本过旧");
    expect(newerTxt).not.toContain("升级至 v1.10.4");
  });

  it("refreshes visible paired-host panel on v1.agentStatus.changed with rate-limit/deferral and adapts keep-alive polling for timeline, settings, and running gates", async () => {
    const basePolicy = {
      source: "global" as const,
      path: "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [],
      reviewerCandidates: [],
      rules: [],
    };
    const makeSnap = (hostId: string, pipelines: V1PanelSnapshot["pipelines"]): V1PanelSnapshot => ({
      hostId,
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
      ],
      pluginVersion: "2.0.0",
      cliVersion: "2.0.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      localCliPath: null,
      connection: hostId === "local" ? "本机 CLI" : "配对环境 Gcp",
      refreshedAt: new Date().toISOString(),
      lastSuccessAt: new Date().toISOString(),
      repos: [{ path: "/home/dev/harlequin", name: "harlequin" }],
      repoRoot: "/home/dev/harlequin",
      presence: "online",
      paused: false,
      pipelines,
      policy: basePolicy,
    });
    const runningOraclePipeline: V1PanelSnapshot["pipelines"][number] = {
      worktreePath: "/home/dev/harlequin",
      repo: "matrix7095/owlgate",
      branch: "matrix7095/remove-unused-feature",
      updatedAt: new Date().toISOString(),
      state: "running",
      totals: { durationMs: 3_000, tokens: null, findings: 0, resolved: 0, open: 0 },
      steps: [{
        key: "plan-run-1#1",
        caseId: "plan-run-1",
        role: "oracle",
        kind: "plan",
        label: "方案",
        round: 1,
        agent: "claude",
        model: "opus",
        effort: "high",
        family: "claude",
        startedAt: new Date().toISOString(),
        endedAt: null,
        durationMs: 3_000,
        tokens: null,
        verdict: "running",
        conclusion: "RUNNING",
        summary: null,
        trigger: { kind: "manual", ruleIndex: null, reason: "Oracle plan review", headSha: "abc1234" },
        raised: [],
        resolved: [],
        sessionId: null,
        terminalHandle: "term-oracle-1",
        sessionAlive: true,
      }],
      findings: [],
    };
    const passedOraclePipeline: V1PanelSnapshot["pipelines"][number] = {
      ...runningOraclePipeline,
      state: "pass",
      steps: [{
        ...runningOraclePipeline.steps[0]!,
        endedAt: new Date().toISOString(),
        verdict: "approve",
        conclusion: "APPROVE",
        sessionAlive: false,
      }],
    };

    const flush = async () => {
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    };

    vi.useFakeTimers();
    const subs: Array<{ dispose(): void }> = [];
    const localSubs: Array<{ dispose(): void }> = [];
    try {
      let currentRemotePipelines: V1PanelSnapshot["pipelines"] = [];
      let fastStatus = false;
      let liveSnaps = 0;
      let holdNextSnap = false;
      let releaseHeldSnap: (() => void) | null = null;
      const visibleAtom = { value: true };
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({
            hostId: "env:Gcp",
            workspaceId: "gcp::/home/dev/harlequin",
            repoRoot: "/home/dev/harlequin",
            worktreePath: "/home/dev/harlequin",
            displayName: "harlequin",
            branch: "matrix7095/remove-unused-feature",
          }),
          "v1.snapshot": (p) => {
            if ((p as { cachedOnly?: boolean })?.cachedOnly) return null;
            liveSnaps += 1;
            const snap = { ...makeSnap("env:Gcp", currentRemotePipelines), ...(fastStatus ? { statusSessionMs: 500 } : {}) };
            if (holdNextSnap) {
              holdNextSnap = false;
              return new Promise<V1PanelSnapshot>((resolve) => {
                releaseHeldSnap = () => resolve(snap);
              });
            }
            return snap;
          },
          "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
          "v1.guidance.status": () => ({ ok: true, hostId: "env:Gcp", status: { enabled: true, agents: [] } }),
          "v1.policyTest": () => ({ ok: false }),
        },
        { initialStorage: { activeHost: "env:Gcp", followWorkspace: true } },
      );
      (h.setup as (ctx: { visible: unknown; subscriptions: unknown[] }) => void)({ visible: visibleAtom, subscriptions: subs });
      await flush();
      h.Panel();
      expect(collectText(h.Panel())).toContain("还没有审查记录");

      const snapsAfterInit = liveSnaps;
      h.emit("v1.agentStatus.changed", { activeHostId: "env:Other" });
      await vi.advanceTimersByTimeAsync(7_000);
      await flush();
      expect(liveSnaps).toBe(snapsAfterInit);

      currentRemotePipelines = [runningOraclePipeline];
      h.emit("v1.agentStatus.changed", { activeHostId: "env:Gcp" });
      await vi.advanceTimersByTimeAsync(500);
      h.emit("v1.agentStatus.changed", { activeHostId: "env:Gcp" });
      await vi.advanceTimersByTimeAsync(1_100);
      await flush();
      expect(liveSnaps).toBe(snapsAfterInit + 1);
      expect(collectText(h.Panel())).toContain("方案");
      expect(collectText(h.Panel())).toContain("进行中");

      const snapsAtRunning = liveSnaps;
      fastStatus = true;
      await vi.advanceTimersByTimeAsync(7_000);
      await flush();
      expect(liveSnaps).toBe(snapsAtRunning);
      await vi.advanceTimersByTimeAsync(1_100);
      await flush();
      expect(liveSnaps).toBe(snapsAtRunning + 1);

      currentRemotePipelines = [passedOraclePipeline];
      await vi.advanceTimersByTimeAsync(1_750);
      expect(liveSnaps).toBe(snapsAtRunning + 1);
      await vi.advanceTimersByTimeAsync(250);
      expect(liveSnaps).toBe(snapsAtRunning + 2);
      await flush();
      const snapsAfterPass = liveSnaps;
      expect(collectText(h.Panel())).toContain("批准");
      h.Panel();
      await flush();
      expect(liveSnaps).toBe(snapsAfterPass);
      await vi.advanceTimersByTimeAsync(14_000);
      await flush();
      expect(liveSnaps).toBe(snapsAfterPass);
      await vi.advanceTimersByTimeAsync(1_100);
      await flush();
      expect(liveSnaps).toBe(snapsAfterPass + 1);

      const snapsBeforeSettings = liveSnaps;
      selectMainTab(h.Panel(), "settings");
      await flush();
      expect(liveSnaps).toBe(snapsBeforeSettings);
      await vi.advanceTimersByTimeAsync(59_000);
      await flush();
      expect(liveSnaps).toBe(snapsBeforeSettings);
      await vi.advanceTimersByTimeAsync(1_100);
      await flush();
      expect(liveSnaps).toBe(snapsBeforeSettings + 1);

      selectMainTab(h.Panel(), "timeline");
      await flush();
      await vi.advanceTimersByTimeAsync(2_000);
      holdNextSnap = true;
      currentRemotePipelines = [];
      const snapsBeforeInFlight = liveSnaps;
      h.emit("v1.agentStatus.changed", { activeHostId: "env:Gcp" });
      await vi.advanceTimersByTimeAsync(4_100);
      await flush();
      expect(liveSnaps).toBe(snapsBeforeInFlight + 1);
      expect(releaseHeldSnap).not.toBeNull();
      currentRemotePipelines = [runningOraclePipeline];
      h.emit("v1.agentStatus.changed", { activeHostId: "env:Gcp" });
      await vi.advanceTimersByTimeAsync(6_100);
      await flush();
      expect(liveSnaps).toBe(snapsBeforeInFlight + 1);
      releaseHeldSnap!();
      releaseHeldSnap = null;
      await flush();
      await vi.advanceTimersByTimeAsync(1_600);
      await flush();
      expect(liveSnaps).toBe(snapsBeforeInFlight + 2);
      expect(collectText(h.Panel())).toContain("进行中");

      visibleAtom.value = false;
      h.Panel();
      const snapsWhileHidden = liveSnaps;
      h.emit("v1.agentStatus.changed", { activeHostId: "env:Gcp" });
      await vi.advanceTimersByTimeAsync(120_000);
      await flush();
      expect(liveSnaps).toBe(snapsWhileHidden);

      let localPipelines: V1PanelSnapshot["pipelines"] = [];
      let localSnaps = 0;
      const localVisible = { value: true };
      const hLocal = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "loc::/home/dev/harlequin", repoRoot: "/home/dev/harlequin", worktreePath: "/home/dev/harlequin" }),
          "v1.snapshot": (p) => {
            if ((p as { cachedOnly?: boolean })?.cachedOnly) return null;
            localSnaps += 1;
            return makeSnap("local", localPipelines);
          },
          "v1.policyTest": () => ({ ok: false }),
        },
        { initialStorage: { activeHost: "local", followWorkspace: true } },
      );
      (hLocal.setup as (ctx: { visible: unknown; subscriptions: unknown[] }) => void)({ visible: localVisible, subscriptions: localSubs });
      await flush();
      hLocal.Panel();
      const localAfterInit = localSnaps;
      await vi.advanceTimersByTimeAsync(65_000);
      await flush();
      expect(localSnaps).toBe(localAfterInit);

      localPipelines = [runningOraclePipeline];
      hLocal.emit("v1.snapshot.updated", makeSnap("local", localPipelines));
      await flush();
      hLocal.Panel();
      expect(localSnaps).toBe(localAfterInit);
      await vi.advanceTimersByTimeAsync(4_000);
      await flush();
      expect(localSnaps).toBe(localAfterInit);
      await vi.advanceTimersByTimeAsync(1_100);
      await flush();
      expect(localSnaps).toBe(localAfterInit + 1);

      localPipelines = [passedOraclePipeline];
      await vi.advanceTimersByTimeAsync(5_000);
      await flush();
      const localAfterPass = localSnaps;
      await vi.advanceTimersByTimeAsync(65_000);
      await flush();
      expect(localSnaps).toBe(localAfterPass);
    } finally {
      for (const s of subs) s.dispose();
      for (const s of localSubs) s.dispose();
      vi.useRealTimers();
    }
  });

  it("renders inline reorder/delete buttons, per-agent dual-window quota reserve section, and low-quota candidate hints", async () => {
    const savedPatches: Array<Record<string, unknown>> = [];
    const basePol = {
      source: "global" as const,
      path: "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      quota: { agents: { claude: { session: 20, weekly: 20 } } },
      oracleCandidates: [
        { agent: "claude", model: "claude-opus-5-5", effort: "xhigh" },
        { agent: "antigravity", model: "gemini-4-carbon", effort: "xhigh" },
      ],
      reviewerCandidates: [
        { agent: "codex", model: "gpt-6.2-astra", effort: "high" },
        { agent: "claude", model: "claude-opus-5-5", effort: "high" },
      ],
      rules: [],
    };
    const snap = {
      hostId: "local",
      hosts: [{ hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false }],
      repos: [],
      repoRoot: "/repo",
      pluginVersion: "2.0.0",
      cliVersion: "2.0.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online" as const,
      paused: false,
      pipelines: [],
      policy: basePol,
      globalPolicy: basePol,
      refreshedAt: "2026-12-10T00:00:00.000Z",
    };
    const h = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: "/repo", worktreePath: "/repo" }),
        "v1.snapshot": () => snap,
        "v1.config.show": () => ({ ok: true, scope: "global", policy: basePol }),
        "v1.models.list": () => ({
          ok: true,
          hostId: "local",
          models: [
            { id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "claude", efforts: ["high", "xhigh"] },
            { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high", "xhigh"] },
            { id: "antigravity/gemini-4-carbon", agent: "antigravity", model: "gemini-4-carbon", family: "gemini", efforts: ["high", "xhigh"] },
            { id: "kimi/kimi-k2", agent: "kimi", model: "kimi-k2", family: "kimi", efforts: ["high"] },
          ],
        }),
        "v1.quotas.list": () => ({
          ok: true,
          hostId: "local",
          agents: [
            { agent: "claude", status: "ok", session: { remainingPct: 96, usedPercent: 4, windowMinutes: 300 }, weekly: { remainingPct: 13, usedPercent: 87, windowMinutes: 10080 } },
            {
              agent: "antigravity",
              status: "ok",
              pools: [
                { poolId: "gemini", label: "Gemini", session: { remainingPct: 97, usedPercent: 3, windowMinutes: 300 }, weekly: { remainingPct: 53, usedPercent: 47, windowMinutes: 10080 } },
                { poolId: "3p", label: "Claude/GPT", session: { remainingPct: 100, usedPercent: 0, windowMinutes: 300 }, weekly: { remainingPct: 100, usedPercent: 0, windowMinutes: 10080 } },
              ],
            },
            { agent: "codex", status: "ok", session: null, weekly: { remainingPct: 100, usedPercent: 0, windowMinutes: 10080 } },
            { agent: "kimi", status: "unavailable" },
          ],
        }),
        "v1.config.save": (req: unknown) => {
          const r = req as { patch: Record<string, unknown> };
          savedPatches.push(r.patch);
          return { ok: true, message: "策略配置已保存", policy: basePol, snapshot: snap };
        },
      },
      { initialStorage: { activeHost: "local", panelTab: "settings", settingsTab: "review", settingsScope: "__global__", followWorkspace: false } },
    );
    h.setup({ subscriptions: [] });
    for (let i = 0; i < 8; i += 1) await Promise.resolve();

    const tree = h.Panel();
    const txt = collectText(tree);
    expect(txt).toContain("额度保底");
    expect(txt).toContain("周剩 13%，优先跳过");
    expect(txt).toContain("Gemini 5h 剩 97% · 周剩 53%");
    expect(txt).toContain("Claude/GPT 5h 剩 100% · 周剩 100%");
    expect(txt).toContain("kimi");

    const revUp1 = findNodes(tree, (n) => n.type === "IconButton" && n.props["label"] === "上移 Reviewer 候选 1")[0]!;
    const revDown1 = findNodes(tree, (n) => n.type === "IconButton" && n.props["label"] === "下移 Reviewer 候选 1")[0]!;
    const revDown2 = findNodes(tree, (n) => n.type === "IconButton" && n.props["label"] === "下移 Reviewer 候选 2")[0]!;
    const revDel2 = findNodes(tree, (n) => n.type === "IconButton" && n.props["label"] === "删除 Reviewer 候选 2")[0]!;
    expect(revUp1.props["disabled"]).toBe(true);
    expect(revDown1.props["disabled"]).toBe(false);
    expect(revDown2.props["disabled"]).toBe(true);
    expect(revDel2.props["tone"]).not.toBe("danger");

    (revDown1.props["onPress"] as () => void)();
    const agySessionSel = findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Antigravity 5 小时额度阈值")[0]!;
    (agySessionSel.props["onChange"] as (v: string) => void)("20");
    const agyWeeklySel = findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Antigravity 周额度阈值")[0]!;
    (agyWeeklySel.props["onChange"] as (v: string) => void)("10");

    const saveBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    await (saveBtn.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect(savedPatches[0]).toEqual(
      expect.objectContaining({
        roles: {
          reviewer: [
            { agent: "claude", model: "claude-opus-5-5", effort: "high" },
            { agent: "codex", model: "gpt-6.2-astra", effort: "high" },
          ],
        },
        quota: {
          agents: {
            antigravity: { session: 20, weekly: 10 },
          },
        },
      }),
    );
  });

  it("F4: deferred repo quota reset does not restore Claude override when Codex is edited while reset is in-flight", async () => {
    const savedPatches: Array<Record<string, unknown>> = [];
    let resolveUnset!: (res: unknown) => void;
    const repoPol = {
      source: "repo" as const,
      path: "/repo/.owlgate/policy.yaml",
      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: "/repo/.owlgate/policy.yaml" },
      fieldSources: { "quota.agents.claude": "repo" as const, "roles.reviewer": "global" as const, "roles.oracle": "global" as const },
      hashes: { global: "g1", repo: "r1" },
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      quota: { agents: { claude: { session: 30, weekly: 0 } } },
      oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
      reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
      rules: [],
    };
    const afterResetPol = {
      ...repoPol,
      source: "global" as const,
      fieldSources: { "quota.agents.claude": "global" as const, "roles.reviewer": "global" as const, "roles.oracle": "global" as const },
      hashes: { global: "g1", repo: "r2" },
      quota: { agents: { claude: { session: 10, weekly: 0 } } },
    };
    const snap = {
      hostId: "local",
      hosts: [{ hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false }],
      repos: [{ path: "/repo", name: "owlgate", hasOverride: true }],
      repoRoot: "/repo",
      pluginVersion: "2.0.0",
      cliVersion: "2.0.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online" as const,
      paused: false,
      pipelines: [],
      policy: repoPol,
      refreshedAt: "2026-12-10T00:00:00.000Z",
    };
    const h = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: null, repoRoot: "/repo", worktreePath: "/repo" }),
        "v1.snapshot": () => snap,
        "v1.config.show": () => ({ ok: true, scope: "repo", policy: repoPol }),
        "v1.models.list": () => ({
          ok: true,
          hostId: "local",
          models: [
            { id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "claude", efforts: ["high"] },
            { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high"] },
          ],
        }),
        "v1.quotas.list": () => ({ ok: true, hostId: "local", agents: [], installedAgents: ["claude", "codex"] }),
        "v1.config.unset": () => new Promise((res) => { resolveUnset = res; }),
        "v1.config.save": (req: unknown) => {
          savedPatches.push((req as { patch: Record<string, unknown> }).patch);
          return { ok: true, message: "策略配置已保存", policy: afterResetPol, snapshot: snap };
        },
      },
      { initialStorage: { activeHost: "local", panelTab: "settings", settingsTab: "review", settingsScope: "/repo", followWorkspace: false } },
    );
    h.setup({ subscriptions: [] });
    for (let i = 0; i < 8; i += 1) await Promise.resolve();

    const resetBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n).includes("仓库覆盖"))[0]!;
    const resetPromise = (resetBtn.props["onPress"] as () => Promise<void>)();

    const codexWeekly = findNodes(h.Panel(), (n) => n.type === "Select" && n.props["label"] === "Codex 周额度阈值")[0]!;
    (codexWeekly.props["onChange"] as (v: string) => void)("15");

    resolveUnset({ ok: true, message: "已恢复继承全局设置", policy: afterResetPol, snapshot: { ...snap, policy: afterResetPol } });
    await resetPromise;
    for (let i = 0; i < 6; i += 1) await Promise.resolve();

    const saveBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
    await (saveBtn.props["onPress"] as () => Promise<void>)();
    await Promise.resolve();
    expect(savedPatches).toHaveLength(1);
    expect(savedPatches[0]).toEqual({ quota: { agents: { codex: { session: 0, weekly: 15 } } } });
  });

  it.each(["empty", "failed", "expired"])("keeps installed-only agent thresholds with %s quotas on local and paired hosts", async (scenario) => {
    const pluginStore = new Map<string, unknown>();
    for (const hostId of ["local", "env:Gcp"] as const) {
      let reads = 0;
      const started = Date.now();
      vi.setSystemTime(started);
      const savedPatches: Array<Record<string, unknown>> = [];
      const basePol = {
        source: "global" as const,
        path: "/home/dev/.config/owlgate/policy.yaml",
        crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        quota: { agents: { claude: { weekly: 20 } } },
        oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
        reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        rules: [],
      };
      const snap = {
        hostId,
        hosts: [
          { hostId: "local", label: "本地", kind: "local" as const, reachable: true, stale: false },
          { hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false },
        ],
        repos: [],
        repoRoot: "/repo",
        pluginVersion: "2.0.0",
        cliVersion: "2.0.0",
        cliMissing: false,
        cliUpdateAvailable: false,
        presence: "online" as const,
        paused: false,
        pipelines: [],
        policy: basePol,
        globalPolicy: basePol,
        refreshedAt: "2026-12-10T00:00:00.000Z",
      };
      const mount = () => loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({ hostId, workspaceId: null, repoRoot: "/repo", worktreePath: "/repo" }),
          "v1.snapshot": () => snap,
          "v1.config.show": () => ({ ok: true, scope: "global", policy: basePol }),
          "v1.models.list": () => ({
            ok: true,
            hostId,
            models: [
              { id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "claude", efforts: ["high"] },
              { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high"] },
            ],
          }),
          "v1.quotas.list": () => {
            reads++;
            const installedAgents = ["claude", "codex", "cursor", hostId === "local" ? "local-only" : "paired-only"];
            if (scenario === "failed") return { ok: false, hostId, installedAgents, agents: [], error: "offline" };
            if (scenario === "empty") return { ok: true, hostId, installedAgents, agents: hostId === "local" ? [] : [{ agent: "cursor", status: "unavailable" }] };
            if (reads === 2) return { ok: false, hostId, agents: [], error: "offline" };
            const remainingPct = reads === 1 ? 13 : 67;
            const sample = reads === 1 ? {} : { cached: true, fetchedAt: new Date(started + 100_000).toISOString() };
            return { ok: true, hostId, installedAgents, ...sample, agents: [{ agent: "claude", status: "ok", weekly: { remainingPct, usedPercent: 100 - remainingPct, windowMinutes: 10080 } }] };
          },
          "v1.config.save": (req: unknown) => {
            savedPatches.push((req as { patch: Record<string, unknown> }).patch);
            return { ok: true, message: "策略配置已保存", policy: basePol, snapshot: snap };
          },
        },
        { pluginStore, initialStorage: { activeHost: hostId, panelTab: "settings", settingsTab: "review", settingsScope: "__global__", followWorkspace: false } },
      );
      const h = mount();
      h.setup({ subscriptions: [] });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
      expect(collectText(h.Panel())).not.toContain(hostId === "local" ? "paired-only" : "local-only");

      if (scenario === "expired") {
        expect(collectText(h.Panel())).toContain("周剩 13%，优先跳过");
        const cached = pluginStore.get("panel.quotasCache");
        expect(cached).toMatchObject({ [hostId]: { fetchedAt: started } });
        vi.setSystemTime(started + 120_000);
        pickTab(h.Panel(), "review");
        expect(collectText(h.Panel())).not.toContain("13%");
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
        expect(collectText(h.Panel())).toContain(m.quota_unavailable({}, { locale: "zh-CN" }));
        expect(collectText(h.Panel())).not.toContain("13%");
        expect(collectText(h.Panel())).toContain("cursor");
        expect(pluginStore.get("panel.quotasCache")).toEqual(cached);
        const reopened = mount();
        reopened.setup({ subscriptions: [] });
        expect(collectText(reopened.Panel())).not.toContain("13%");
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
        expect(collectText(reopened.Panel())).toContain("67%");
        expect(pluginStore.get("panel.quotasCache")).toMatchObject({ [hostId]: { fetchedAt: started + 100_000 } });
        expect(reads).toBe(3);
        continue;
      }
      const tree = h.Panel();
      expect(collectText(tree)).toContain("cursor");
      expect(collectText(tree)).toContain((scenario === "failed" ? m.quota_unavailable : m.quota_no_data)({}, { locale: "zh-CN" }));
      const cursorWeekly = findNodes(tree, (n) => n.type === "Select" && n.props["label"] === "cursor 周额度阈值")[0]!;
      (cursorWeekly.props["onChange"] as (v: string) => void)("20");
      const saveBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n) === "保存")[0]!;
      await (saveBtn.props["onPress"] as () => Promise<void>)();
      await Promise.resolve();
      expect(savedPatches).toEqual([{ quota: { agents: { cursor: { session: 0, weekly: 20 } } } }]);
    }
  });

  it("avoids host discovery CLI spawns on warm paired v1.jump, preserves F3 on cold cache, optimizes closed-session CLI resume, and guards duplicate panel clicks", async () => {
    const tmpDir = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-fast-jump-")));
    const dbPath = join(tmpDir, "v1.sqlite");
    try {
      let discoverCalls = 0;
      const workerHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const hostCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
      const worker = createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => {
          discoverCalls += 1;
          return {
            hosts: [
              { hostId: "local", label: "本地", kind: "local" },
              { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", runtimeId: "rt-gcp-1" },
            ],
          };
        },
      });
      worker({
        log: () => {},
        host: {
          call: async (method, params) => {
            hostCalls.push({ method, ...(params ? { params } : {}) });
            if (method === "workspace.readContext") return { workspaceId: "ws-gcp-1", displayName: "opaleye-2", branch: "main", terminals: [] };
            if (method === "workspace.list") {
              return {
                workspaces: [
                  { id: "ws-ssh-gcp", path: "/home/dev/wt/opaleye-2", hostId: "ssh:Gcp" },
                  { id: "ws-gcp-1", path: "/home/dev/wt/opaleye-2", hostId: "runtime:rt-gcp-1" },
                ],
              };
            }
            if (method === "agent.resume") return { terminalId: "term-resumed-1", started: true };
            if (method === "terminal.focus") return { focused: true };
            return { ok: true };
          },
        },
        panels: {
          handle: (m, h) => {
            workerHandlers.set(m, h as (req?: unknown) => Promise<unknown>);
          },
          post: () => {},
        },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });

      const wsHost = await workerHandlers.get("v1.workspaceHost")!({});
      expect(wsHost).toEqual(expect.objectContaining({ hostId: "env:Gcp", workspaceId: "ws-gcp-1" }));
      await new Promise((r) => setTimeout(r, 20));
      const discoverCountAfterWarmup = discoverCalls;
      hostCalls.length = 0;

      const jumpRes = await workerHandlers.get("v1.jump")!({
        hostId: "env:Gcp",
        workspaceId: "ws-gcp-1",
        worktreePath: "/home/dev/wt/opaleye-2",
        agent: "claude",
        sessionId: "cc379512-79f7-4f7f-aba7-41d8eb99454a",
        running: false,
        allowResume: true,
      });
      expect(jumpRes).toEqual({ ok: true, mode: "resumed" });
      expect(discoverCalls).toBe(discoverCountAfterWarmup);
      expect(hostCalls.some((c) => c.method === "workspace.list")).toBe(false);
      expect(hostCalls.some((c) => c.method === "agent.resume" && c.params?.["workspaceId"] === "ws-gcp-1")).toBe(true);
      expect(hostCalls.some((c) => c.method === "agent.resume" && c.params?.["workspaceId"] === "ws-ssh-gcp")).toBe(false);

      let coldDiscoverCalls = 0;
      const coldHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const coldHostCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => {
          coldDiscoverCalls += 1;
          return {
            hosts: [
              { hostId: "local", label: "本地", kind: "local" },
              { hostId: "env:box", label: "box", kind: "environment", envName: "box", runtimeId: "rt-box-1" },
            ],
          };
        },
      })({
        log: () => {},
        host: {
          call: async (method, params) => {
            coldHostCalls.push({ method, ...(params ? { params } : {}) });
            if (method === "workspace.list") {
              return {
                workspaces: [
                  { id: "ws-ssh-box", path: "/srv/app", hostId: "ssh:box" },
                  { id: "ws-rt-box", path: "/srv/app", hostId: "runtime:rt-box-1" },
                ],
              };
            }
            if (method === "agent.resume") return { terminalId: "term-box", started: true };
            if (method === "terminal.focus") return { focused: true };
            return { ok: true };
          },
        },
        panels: {
          handle: (m, h) => {
            coldHandlers.set(m, h as (req?: unknown) => Promise<unknown>);
          },
          post: () => {},
        },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });
      const coldRes = await coldHandlers.get("v1.jump")!({
        hostId: "env:box",
        workspaceId: "ws-ssh-box",
        worktreePath: "/srv/app",
        agent: "claude",
        sessionId: "cc379512-79f7-4f7f-aba7-41d8eb99454a",
        running: false,
        allowResume: true,
      });
      expect(coldRes).toEqual({ ok: true, mode: "resumed" });
      expect(coldDiscoverCalls).toBeGreaterThanOrEqual(1);
      expect(coldHostCalls.some((c) => c.method === "agent.resume" && c.params?.["workspaceId"] === "ws-rt-box")).toBe(true);
      expect(coldHostCalls.some((c) => c.method === "agent.resume" && c.params?.["workspaceId"] === "ws-ssh-box")).toBe(false);

      for (const [agent, sess, expectedCmd] of [
        ["claude", "cc379512-79f7-4f7f-aba7-41d8eb99454a", "claude --resume cc379512-79f7-4f7f-aba7-41d8eb99454a"],
        ["codex", "01a25e00-27d6-7353-853a-4f809239d633", "codex resume 01a25e00-27d6-7353-853a-4f809239d633"],
        ["antigravity", "f0869f26-c86a-4470-b92e-907a5147d371", "agy --resume f0869f26-c86a-4470-b92e-907a5147d371"],
        ["opencode", "ses_01abc_xyz", "opencode --session ses_01abc_xyz"],
      ] as const) {
        const calls: string[][] = [];
        const r = await jumpPairedEnvViaCli(
          "Gcp",
          { worktreePath: "/remote/wt", agent, sessionId: sess, terminalHandle: "term-dead", running: false, allowResume: true },
          {
            orcaBin: "orca",
            runJson: async (_bin, args) => {
              calls.push([...args]);
              if (args[0] === "terminal" && args[1] === "create") {
                return { ok: true, result: { terminal: { handle: "t-new" }, focus: { navigated: true } } };
              }
              return { ok: false };
            },
          },
        );
        expect(r).toEqual({ ok: true, mode: "resumed" });
        expect(calls.length).toBe(1);
        expect(calls[0]!.slice(0, 2)).toEqual(["terminal", "create"]);
        expect(calls[0]).toContain("--focus");
        expect(calls[0]).toContain(expectedCmd);
        expect(calls.some((a) => a[0] === "terminal" && (a[1] === "list" || a[1] === "switch"))).toBe(false);
      }

      let releaseJump: ((res: V1JumpResult) => void) | null = null;
      const jumpPayloads: Array<Record<string, unknown>> = [];
      const snap: V1PanelSnapshot = {
        hostId: "env:Gcp",
        hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
        repos: [{ path: "/home/dev/wt/opaleye-2", name: "owlgate" }],
        repoRoot: "/home/dev/wt/opaleye-2",
        pluginVersion: "2.0.0",
        cliVersion: "2.0.0",
        cliMissing: false,
        cliUpdateAvailable: false,
        presence: "online",
        paused: false,
        pipelines: [
          {
            worktreePath: "/home/dev/wt/opaleye-2",
            repo: "owlgate",
            branch: "feat-fix",
            updatedAt: "2026-12-10T03:25:05.004Z",
            state: "pass",
            totals: { durationMs: 56_000, tokens: 5_200, findings: 0, resolved: 0, open: 0 },
            findings: [],
            steps: [
              {
                key: "plan-a94e1a48#1",
                caseId: "plan-a94e1a48",
                role: "oracle",
                kind: "plan",
                label: "方案",
                round: 1,
                agent: "claude",
                model: "opus",
                effort: "high",
                family: "claude",
                startedAt: "2026-12-10T03:24:08.383Z",
                endedAt: "2026-12-10T03:25:05.004Z",
                durationMs: 56_000,
                tokens: 5_200,
                verdict: "approve",
                conclusion: "APPROVE",
                summary: "ok",
                trigger: { kind: "manual", ruleIndex: null, reason: "plan", headSha: null },
                raised: [],
                resolved: [],
                sessionId: "cc379512-79f7-4f7f-aba7-41d8eb99454a",
                terminalHandle: "term_0c12ba35",
                sessionAlive: false,
              },
            ],
          },
        ],
        policy: {
          source: "default",
          path: "policy/default.yaml",
          crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
          review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
          oracleCandidates: [],
          reviewerCandidates: [],
          rules: [],
        },
        refreshedAt: "2026-12-10T03:25:05.004Z",
      };
      const h = loadV1PanelHarness(
        {
          "v1.workspaceHost": () => ({
            hostId: "env:Gcp",
            workspaceId: "ws-gcp-1",
            repoRoot: "/home/dev/wt/opaleye-2",
            worktreePath: "/home/dev/wt/opaleye-2",
            displayName: "opaleye-2",
            branch: "feat-fix",
          }),
          "v1.snapshot": () => snap,
          "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
          "v1.jump": (p) => {
            jumpPayloads.push(p as Record<string, unknown>);
            return new Promise<V1JumpResult>((resolve) => {
              releaseJump = resolve;
            });
          },
        },
        { initialStorage: { activeHost: "env:Gcp", followWorkspace: true } },
      );
      const panelSubs: Array<{ dispose(): void }> = [];
      try {
        (h.setup as (ctx: { visible: unknown; subscriptions: unknown[] }) => void)({ visible: { value: true }, subscriptions: panelSubs });
        await new Promise((r) => setTimeout(r, 20));
        const stepRow = findNodes(h.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("方案"))[0]!;
        (stepRow.props["onPress"] as () => void)();
        const restoreBtn = findNodes(h.Panel(), (n) => n.type === "Button" && collectText(n).includes("恢复会话"))[0]!;
        (restoreBtn.props["onPress"] as () => void)();
        (restoreBtn.props["onPress"] as () => void)();
        expect(jumpPayloads.length).toBe(1);
        expect(jumpPayloads[0]?.["workspaceId"]).toBe("ws-gcp-1");
        const busyTree = h.Panel();
        expect(collectText(busyTree)).toContain("正在恢复…");
        const busyBtn = findNodes(busyTree, (n) => n.type === "Button" && collectText(n).includes("正在恢复…"))[0]!;
        expect(busyBtn.props["disabled"]).toBe(true);

        releaseJump!({ ok: true, mode: "resumed" });
        await new Promise((r) => setTimeout(r, 10));
        expect(collectText(h.Panel())).toContain("恢复会话 · 会重启 agent");
      } finally {
        for (const s of panelSubs) s.dispose();
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("renders Option 1 blocker-first metrics across all 4 states, tags approved plan findings as 参考, and omits sibling worktrees in worktree scope", async () => {
    const nowIso = new Date().toISOString();
    const basePolicy = {
      source: "global" as const,
      path: "/home/dev/.config/owlgate/policy.yaml",
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      oracleCandidates: [],
      reviewerCandidates: [],
      rules: [],
    };
    const mkStep = (over: Partial<V1PanelSnapshot["pipelines"][number]["steps"][number]>): V1PanelSnapshot["pipelines"][number]["steps"][number] => ({
      key: "step-1#1",
      caseId: "step-1",
      role: "reviewer",
      kind: "review",
      label: "审查 R1",
      round: 1,
      agent: "codex",
      model: "gpt-6.2-astra",
      effort: "high",
      family: "openai",
      startedAt: nowIso,
      endedAt: nowIso,
      durationMs: 60_000,
      tokens: 100_000,
      verdict: "pass",
      conclusion: "PASS",
      summary: null,
      trigger: { kind: "manual", ruleIndex: null, reason: "review", headSha: "abc1234" },
      raised: [],
      resolved: [],
      sessionId: "sess-1",
      terminalHandle: null,
      sessionAlive: false,
      ...over,
    });
    const pipelines: V1PanelSnapshot["pipelines"] = [
      {
        worktreePath: "/home/dev/wt/advisory-only",
        repo: "matrix7095/owlgate",
        branch: "feat/advisory",
        updatedAt: nowIso,
        state: "pass",
        totals: { durationMs: 393_000, tokens: 685_100, findings: 5, resolved: 0, open: 5 },
        steps: [
          mkStep({ key: "rev-adv#1", caseId: "rev-adv", label: "审查 R1", verdict: "pass", summary: "ok" }),
          mkStep({
            key: "plan-adv#1",
            caseId: "plan-adv",
            role: "oracle",
            kind: "plan",
            label: "方案",
            agent: "claude",
            model: "opus",
            verdict: "approve",
            conclusion: "APPROVE",
            summary: null,
            raised: ["P1", "P2", "P3", "P4", "P5"],
          }),
        ],
        findings: [
          { caseId: "plan-adv", id: "P1", severity: "blocker", claim: "软着陆观察点", file: "plan.md", line: null, acceptanceCriteria: null, status: "open", firstRound: 1, lastRound: 1, dispute: null, rulingReason: null },
          { caseId: "plan-adv", id: "P2", severity: "major", claim: "补充变更说明", file: "plan.md", line: null, acceptanceCriteria: null, status: "open", firstRound: 1, lastRound: 1, dispute: null, rulingReason: null },
          { caseId: "plan-adv", id: "P3", severity: "major", claim: "补充边界测试", file: "plan.md", line: null, acceptanceCriteria: null, status: "open", firstRound: 1, lastRound: 1, dispute: null, rulingReason: null },
          { caseId: "plan-adv", id: "P4", severity: "minor", claim: "注释写明竞态", file: "plan.md", line: null, acceptanceCriteria: null, status: "open", firstRound: 1, lastRound: 1, dispute: null, rulingReason: null },
          { caseId: "plan-adv", id: "P5", severity: "minor", claim: "同步构建产物", file: "plan.md", line: null, acceptanceCriteria: null, status: "open", firstRound: 1, lastRound: 1, dispute: null, rulingReason: null },
        ],
      },
      {
        worktreePath: "/home/dev/wt/blocking",
        repo: "matrix7095/owlgate",
        branch: "feat/blocking",
        updatedAt: nowIso,
        state: "blocked",
        totals: { durationMs: 252_000, tokens: 412_000, findings: 3, resolved: 1, open: 2, blockers: 3, blockersResolved: 1, blockersOpen: 2, advisories: 0 },
        steps: [mkStep({ key: "rev-blk#2", caseId: "rev-blk", label: "审查 R2", round: 2, verdict: "block", conclusion: "BLOCK" })],
        findings: [],
      },
      {
        worktreePath: "/home/dev/wt/all-fixed",
        repo: "matrix7095/owlgate",
        branch: "feat/all-fixed",
        updatedAt: nowIso,
        state: "pass",
        totals: { durationMs: 318_000, tokens: 520_400, findings: 3, resolved: 3, open: 0, blockers: 3, blockersResolved: 3, blockersOpen: 0, advisories: 0 },
        steps: [mkStep({ key: "rev-fix#3", caseId: "rev-fix", label: "审查 R3", round: 3, verdict: "pass" })],
        findings: [],
      },
      {
        worktreePath: "/home/dev/wt/clean-pass",
        repo: "matrix7095/owlgate",
        branch: "feat/clean",
        updatedAt: nowIso,
        state: "pass",
        totals: { durationMs: 105_000, tokens: 180_200, findings: 0, resolved: 0, open: 0, blockers: 0, blockersResolved: 0, blockersOpen: 0, advisories: 0 },
        steps: [mkStep({ key: "rev-ok#1", caseId: "rev-ok", label: "审查 R1", verdict: "pass" })],
        findings: [],
      },
    ];

    const snap: V1PanelSnapshot = {
      hostId: "env:Gcp",
      hosts: [
        { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
        { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
      ],
      pluginVersion: "2.0.0",
      cliVersion: "2.0.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      localCliPath: null,
      connection: "配对环境 Gcp",
      refreshedAt: nowIso,
      lastSuccessAt: nowIso,
      repos: [{ path: "/home/dev/wt/advisory-only", name: "owlgate", aliasPaths: pipelines.map((p) => p.worktreePath) }],
      repoRoot: "/home/dev/wt/advisory-only",
      presence: "online",
      paused: false,
      pipelines,
      policy: basePolicy,
    };

    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    const h = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({
          hostId: "env:Gcp",
          workspaceId: "gcp::/home/dev/wt/advisory-only",
          repoRoot: "/home/dev/wt/advisory-only",
          worktreePath: "/home/dev/wt/advisory-only",
          displayName: "advisory-only",
          branch: "feat/advisory",
        }),
        "v1.snapshot": (p) => ((p as { cachedOnly?: boolean })?.cachedOnly ? null : snap),
      },
      { initialStorage: { activeHost: "env:Gcp", followWorkspace: false, listScope: "worktree" } },
    );
    h.setup({ subscriptions: [] });
    await flush();

    const s1Tree = h.Panel();
    const s1Text = collectText(s1Tree);
    expect(s1Text).toContain("无阻断 · 5 建议");
    expect(s1Text).toContain("5 条建议");
    expect(s1Text).not.toContain("5 · 修 0");
    expect(s1Text).not.toContain("同项目其他 worktree");

    const planStepItem = findNodes(s1Tree, (n) => n.type === "ListItem" && collectText(n).includes("方案"))[0]!;
    (planStepItem.props["onPress"] as () => void)();
    await flush();
    const expandedText = collectText(h.Panel());
    expect(expandedText).toContain("软着陆观察点");
    expect(expandedText).toContain("参考");

    selectTimelineScope(h.Panel(), "project");
    await flush();
    const projText = collectText(h.Panel());
    expect(projText).toContain("无阻断 · 5 建议");
    expect(projText).toContain(m.timeline_inline_open_fixed({ open: 2, resolved: 1 }, { locale: "zh-CN" }));
    expect(projText).toContain(m.timeline_inline_all_fixed({ count: 3 }, { locale: "zh-CN" }));

    selectTimelineScope(h.Panel(), "host");
    await flush();
    const hostText = collectText(h.Panel());
    expect(hostText).toContain(m.timeline_brief_pass_fixed({ count: 3 }, { locale: "zh-CN" }));
    expect(hostText).toContain("审查 R2 · 拦截 · 2 待修");
    expect(hostText).not.toContain("5 待修");

    const selectWt = (name: string) => {
      selectTimelineScope(h.Panel(), "project");
      const item = findNodes(h.Panel(), (n) => n.type === "ListItem" && collectText(n).includes(name))[0]!;
      (item.props["onPress"] as () => void)();
    };
    selectWt("blocking");
    await flush();
    expect(collectText(h.Panel())).toContain("问题 剩 2 · 已修复 1");

    selectWt("all-fixed");
    await flush();
    expect(collectText(h.Panel())).toContain("问题 已修复 3");

    selectWt("clean-pass");
    await flush();
    expect(collectText(h.Panel())).toContain("问题 无");
  });

  it("renders expanded finding file:line as a ghost accent button invoking v1.openFile and surfaces warning notice on error", async () => {
    const openFilePayloads: Array<Record<string, unknown>> = [];
    let openFileResponse: { readonly ok: boolean; readonly message?: string } = { ok: true };
    const snapWithFinding: V1PanelSnapshot = {
      hostId: "local",
      hosts: [{ hostId: "local", label: "本地", kind: "local", reachable: true, stale: false }],
      repos: [{ path: "/repo", name: "owlgate" }],
      repoRoot: "/repo",
      pluginVersion: "3.0.0",
      cliVersion: "3.0.0",
      cliMissing: false,
      cliUpdateAvailable: false,
      presence: "online",
      paused: false,
      pipelines: [
        {
          worktreePath: "/repo/wt",
          repo: "/repo",
          branch: "feat/open-file",
          updatedAt: "2026-12-09T09:00:00.000Z",
          state: "blocked",
          totals: { durationMs: 30_000, tokens: 12_000, findings: 1, resolved: 0, open: 1 },
          steps: [
            {
              key: "rev-of#1",
              caseId: "rev-of",
              role: "reviewer",
              kind: "review",
              label: "审查 R1",
              round: 1,
              agent: "codex",
              model: "gpt-6.2-astra",
              effort: "high",
              family: "openai",
              startedAt: "2026-12-09T08:59:00.000Z",
              endedAt: "2026-12-09T09:00:00.000Z",
              durationMs: 30_000,
              tokens: 12_000,
              verdict: "block",
              conclusion: "BLOCK",
              summary: "发现 1 项问题",
              trigger: { kind: "push", ruleIndex: 2, reason: "默认审查", headSha: "1234567" },
              raised: ["F1"],
              resolved: [],
              sessionId: "sess-of",
              terminalHandle: null,
              sessionAlive: false,
            },
          ],
          findings: [
            {
              caseId: "rev-of",
              id: "F1",
              severity: "major",
              claim: "缺少路径校验",
              file: "src/apps/plugin/panel.tsx",
              line: 42,
              acceptanceCriteria: null,
              status: "open",
              firstRound: 1,
              lastRound: 1,
              dispute: null,
              rulingReason: null,
            },
          ],
        },
      ],
      policy: {
        source: "default",
        path: "policy/default.yaml",
        crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        reviewerCandidates: [],
        oracleCandidates: [],
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 10 },
        rules: [],
      },
      refreshedAt: "2026-12-09T09:00:00.000Z",
    };

    const hOpen = loadV1PanelHarness(
      {
        "v1.workspaceHost": () => ({
          hostId: "local",
          workspaceId: "loc::/repo/wt",
          repoRoot: "/repo",
          worktreePath: "/repo/wt",
          displayName: "wt",
        }),
        "v1.snapshot": () => snapWithFinding,
        "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
        "v1.openFile": (p) => {
          openFilePayloads.push(p as Record<string, unknown>);
          return openFileResponse;
        },
      },
      { initialStorage: { activeHost: "local", panelTab: "timeline", listScope: "worktree", followWorkspace: false } },
    );
    hOpen.setup({ subscriptions: [] });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();

    const r1Item = findNodes(hOpen.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("审查 R1"))[0]!;
    (r1Item.props["onPress"] as () => void)();

    const fileBtn = findNodes(
      hOpen.Panel(),
      (n) => n.type === "Button" && collectText(n) === "src/apps/plugin/panel.tsx:42",
    )[0];
    expect(fileBtn).toBeDefined();
    expect(fileBtn?.props["variant"]).toBe("ghost");
    expect(fileBtn?.props["tone"]).toBe("accent");
    expect(fileBtn?.props["size"]).toBe("xs");

    await (fileBtn!.props["onPress"] as () => Promise<void>)();
    expect(openFilePayloads).toEqual([
      expect.objectContaining({ hostId: "local", worktreePath: "/repo/wt", file: "src/apps/plugin/panel.tsx", line: 42, locale: "zh-CN" }),
    ]);

    openFileResponse = { ok: false, message: "未找到对应的 Orca 工作区" };
    await (fileBtn!.props["onPress"] as () => Promise<void>)();
    const notices = findNodes(
      hOpen.Panel(),
      (n) => n.type === "Callout" && n.props["tone"] === "warning" && collectText(n).includes("未找到对应的 Orca 工作区"),
    );
    expect(notices.length).toBeGreaterThanOrEqual(1);
  });

  it("shows actionable login-renewal, cached-catalog, and picker hints on partial Claude catalog failures without false positives when catalog loads cleanly", async () => {
    const basePolicy = {
      source: "global" as const,
      path: "/home/u/.config/owlgate/policy.yaml",
      hashes: { global: "h-g", repo: null },
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      reviewerCandidates: [
        { agent: "codex", model: "gpt-6.2-astra", effort: "high" as const },
        { agent: "claude", model: "opus", effort: "high" as const },
      ],
      oracleCandidates: [{ agent: "claude", model: "opus", effort: "high" as const }],
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 10 },
      rules: [],
    };
    const baseSnap = {
      hostId: "local",
      hostLabel: "本地",
      hosts: [{ hostId: "local", label: "本地", kind: "local" as const }],
      repoRoot: "/repo",
      repoName: "repo",
      repos: [{ path: "/repo", name: "repo", hasOverride: false }],
      presence: { mode: "active" as const, source: "default" },
      activeWorktreePath: "/repo/wt",
      worktrees: [],
      policy: basePolicy,
      globalPolicy: basePolicy,
      refreshedAt: "2026-12-10T09:00:00.000Z",
    };
    const codexOpt = { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", label: "GPT-6.2-Astra", efforts: ["high" as const] };
    const claudeOpt = { id: "claude/opus", agent: "claude", model: "opus", family: "claude", label: "Opus", efforts: ["high" as const] };

    const hStaleCold = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo" }),
      "v1.snapshot": () => baseSnap,
      "v1.models.list": () => ({
        ok: true,
        hostId: "local",
        models: [codexOpt],
        warnings: ["claude: The provider did not return a model listing for this host and workspace."],
        error: "claude: The provider did not return a model listing for this host and workspace.",
      }),
      "v1.quotas.list": () => ({
        ok: true,
        hostId: "local",
        agents: [{ agent: "claude", status: "error", failureKind: "stale-token" }],
        installedAgents: ["claude", "codex"],
      }),
      "v1.config.show": () => ({ ok: true, scope: "global", policy: basePolicy }),
    });
    hStaleCold.setup({ subscriptions: [] });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    selectMainTab(hStaleCold.Panel(), "settings");
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    const coldText = collectText(hStaleCold.Panel());
    expect(coldText).toContain("登录凭证需刷新");
    expect(coldText).toContain(m.quota_stale_token({}, { locale: "zh-CN" }));
    const claudeItem = findNodes(hStaleCold.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("opus"))[0]!;
    (claudeItem.props["onPress"] as () => void)();
    const pickerText = collectText(hStaleCold.Panel());
    expect(pickerText).toContain("在终端运行一次 claude 后点刷新即可恢复");
    expect(pickerText).not.toContain("无匹配模型");

    const hStaleCached = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo" }),
      "v1.snapshot": () => baseSnap,
      "v1.models.list": () => ({
        ok: true,
        hostId: "local",
        models: [codexOpt, claudeOpt],
        warnings: ["claude: The provider did not return a model listing for this host and workspace."],
        error: "claude: The provider did not return a model listing for this host and workspace.",
      }),
      "v1.quotas.list": () => ({
        ok: true,
        hostId: "local",
        agents: [{ agent: "claude", status: "error", failureKind: "stale-token" }],
        installedAgents: ["claude", "codex"],
      }),
      "v1.config.show": () => ({ ok: true, scope: "global", policy: basePolicy }),
    });
    hStaleCached.setup({ subscriptions: [] });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    selectMainTab(hStaleCached.Panel(), "settings");
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    const cachedText = collectText(hStaleCached.Panel());
    expect(cachedText).toContain("Opus");
    expect(cachedText).toContain("登录凭证需刷新");
    expect(cachedText).not.toContain("模型目录暂不可用");

    const hGenericCached = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo" }),
      "v1.snapshot": () => baseSnap,
      "v1.models.list": () => ({
        ok: true,
        hostId: "local",
        models: [codexOpt, claudeOpt],
        warnings: ["claude: timeout"],
        error: "claude: timeout",
      }),
      "v1.quotas.list": () => ({ ok: true, hostId: "local", agents: [], installedAgents: ["claude", "codex"] }),
      "v1.config.show": () => ({ ok: true, scope: "global", policy: basePolicy }),
    });
    hGenericCached.setup({ subscriptions: [] });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    selectMainTab(hGenericCached.Panel(), "settings");
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(collectText(hGenericCached.Panel())).toContain("已用缓存目录");
    const cachedItem = findNodes(hGenericCached.Panel(), (n) => n.type === "ListItem" && collectText(n).includes("Opus"))[0]!;
    (cachedItem.props["onPress"] as () => void)();
    expect(collectText(hGenericCached.Panel())).toContain("已沿用上次缓存的模型；点刷新重试");

    const hHealthyCatalog = loadV1PanelHarness({
      "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo" }),
      "v1.snapshot": () => baseSnap,
      "v1.models.list": () => ({ ok: true, hostId: "local", models: [codexOpt, claudeOpt] }),
      "v1.quotas.list": () => ({
        ok: true,
        hostId: "local",
        agents: [{ agent: "claude", status: "error", failureKind: "stale-token" }],
        installedAgents: ["claude", "codex"],
      }),
      "v1.config.show": () => ({ ok: true, scope: "global", policy: basePolicy }),
    });
    hHealthyCatalog.setup({ subscriptions: [] });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    selectMainTab(hHealthyCatalog.Panel(), "settings");
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(collectText(hHealthyCatalog.Panel())).not.toContain("登录凭证需刷新");
    expect(collectText(hHealthyCatalog.Panel())).toContain(m.quota_stale_token({}, { locale: "zh-CN" }));

    for (const cliMsg of ["claude: The agent CLI is not installed.", "claude: Agent CLI not found."]) {
      const hCliMissing = loadV1PanelHarness({
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws", repoRoot: "/repo" }),
        "v1.snapshot": () => baseSnap,
        "v1.models.list": () => ({ ok: true, hostId: "local", models: [codexOpt], warnings: [cliMsg], error: cliMsg }),
        "v1.quotas.list": () => ({ ok: true, hostId: "local", agents: [], installedAgents: ["codex"] }),
        "v1.config.show": () => ({ ok: true, scope: "global", policy: basePolicy }),
      });
      hCliMissing.setup({ subscriptions: [] });
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      selectMainTab(hCliMissing.Panel(), "settings");
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      const missingText = collectText(hCliMissing.Panel());
      expect(missingText).toContain("当前主机未安装");
      expect(missingText).not.toContain("模型目录暂不可用");
    }
  });

  it("unifies verified project quality reports across primary, linked, and removed worktrees in both input orders while keeping same-name local/* roots separate", async () => {
    const rawTmpDir = mkdtempSync(join(tmpdir(), "owlgate-f3-unify-"));
    const tmpDir = realpathSync.native(rawTmpDir);
    const primaryDir = join(tmpDir, "work", "demo");
    const linkedDir = join(tmpDir, "work", "demo-link");
    const aliasBaseDir = join(tmpDir, "symlink-alias");
    const localA = join(tmpDir, "loc-a", "sandbox");
    const localB = join(tmpDir, "loc-b", "sandbox");
    try {
      for (const dir of [primaryDir, localA, localB]) {
        mkdirSync(dir, { recursive: true });
        runGit(dir, ["init", "-b", "main"]);
        runGit(dir, ["config", "user.name", "Tester"]);
        runGit(dir, ["config", "user.email", "test@owlgate.local"]);
        writeFileSync(join(dir, "index.ts"), "export const x = 1;\n", "utf8");
        runGit(dir, ["add", "."]);
        runGit(dir, ["commit", "-m", "init"]);
      }
      runGit(primaryDir, ["remote", "add", "origin", "https://github.com/owner/demo.git"]);
      runGit(primaryDir, ["worktree", "add", "-b", "feat/link", linkedDir]);
      let symlinkPrimaryDir: string | null = null;
      if (process.platform !== "win32") {
        symlinkSync(join(tmpDir, "work"), aliasBaseDir, "dir");
        symlinkPrimaryDir = join(aliasBaseDir, "demo");
      }

      const runOrderScenario = async (order: "primary-first" | "linked-first") => {
        const dbPath = join(tmpDir, `owlgate-${order}.sqlite`);
        const nowMs = Date.now();
        const isoAgo = (secAgo: number) => new Date(nowMs - secAgo * 1000).toISOString();
        const primaryUpdated = order === "primary-first" ? isoAgo(60) : isoAgo(180);
        const linkedUpdated = order === "linked-first" ? isoAgo(60) : isoAgo(180);
        const store = new SqliteV1Store(dbPath);
        try {
          store.upsertCase({
            caseId: "rev-prim", role: "reviewer", kind: "review", repo: "owner/demo", branch: "main",
            worktreePath: primaryDir, status: "pass", round: 1, baseSha: "111", lastReviewedSha: "222",
            planPath: null, planHash: null, createdAt: isoAgo(300), updatedAt: primaryUpdated,
          });
          store.upsertRound({
            caseId: "rev-prim", round: 1, headSha: "222", trigger: "manual", ruleIndex: 1, reason: "r1",
            agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai",
            orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
            result: JSON.stringify({ verdict: "PASS", summary: "primary pass" }),
            startedAt: isoAgo(300), endedAt: isoAgo(280),
          });
          store.upsertFinding({
            caseId: "rev-prim", findingId: "P1", firstRound: 1, lastRound: 1, severity: "minor",
            file: "src/hotspot.ts", line: 10, claim: "minor note", acceptanceCriteria: null,
            rubricId: "owlgate/reviewer-lean-diff", status: "open", dispute: null, rulingReason: null,
          });

          store.upsertCase({
            caseId: "rev-link", role: "reviewer", kind: "review", repo: "owner/demo", branch: "feat/link",
            worktreePath: linkedDir, status: "block", round: 1, baseSha: "111", lastReviewedSha: "333",
            planPath: null, planHash: null, createdAt: isoAgo(260), updatedAt: linkedUpdated,
          });
          store.upsertRound({
            caseId: "rev-link", round: 1, headSha: "333", trigger: "manual", ruleIndex: 1, reason: "r1",
            agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai",
            orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
            result: JSON.stringify({ verdict: "BLOCK", summary: "linked block" }),
            startedAt: isoAgo(260), endedAt: isoAgo(200),
          });
          store.upsertFinding({
            caseId: "rev-link", findingId: "L1", firstRound: 1, lastRound: 1, severity: "blocker",
            file: "src/hotspot.ts", line: 42, claim: "blocking defect", acceptanceCriteria: "fix defect",
            rubricId: "owlgate/reviewer-lean-diff", status: "open", dispute: null, rulingReason: null,
          });

          for (const [cid, wt, durSec] of [["rev-loc-a", localA, 15], ["rev-loc-b", localB, 45]] as const) {
            store.upsertCase({
              caseId: cid, role: "reviewer", kind: "review", repo: "local/sandbox", branch: "main",
              worktreePath: wt, status: cid === "rev-loc-a" ? "pass" : "block", round: 1, baseSha: "aaa", lastReviewedSha: "bbb",
              planPath: null, planHash: null, createdAt: isoAgo(500), updatedAt: isoAgo(500 - durSec),
            });
            store.upsertRound({
              caseId: cid, round: 1, headSha: "bbb", trigger: "manual", ruleIndex: 1, reason: "r1",
              agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai",
              orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
              result: JSON.stringify({ verdict: cid === "rev-loc-a" ? "PASS" : "BLOCK", summary: cid }),
              startedAt: isoAgo(500), endedAt: isoAgo(500 - durSec),
            });
          }

          const entries = store.readReviewerCasesHistory({ sinceIso: isoAgo(86_400) });
          const directViews = buildProjectQualityReportViews(entries, {
            resolveEffectivePrimary: resolveEffectivePrimaryRoot,
            registeredPrimaryByWorktreeKey: new Map(
              readRegisteredLinkedWorktreePaths(primaryDir).map((p) => [canonicalProjectPathKey(p), resolveEffectivePrimaryRoot(primaryDir) ?? primaryDir]),
            ),
          });
          const verifiedDirect = directViews.filter((v) => v.repo === "owner/demo");
          expect(verifiedDirect).toHaveLength(1);
          expect(verifiedDirect[0]).toMatchObject({
            reviewedCases: 2,
            firstPassCount: 1,
            averageRounds: 1,
            medianRoundDurationMs: 40_000,
            hotspotFiles: [{ file: "src/hotspot.ts", casesCount: 2, findingsCount: 2, blockerCount: 1 }],
          });
          const localDirect = directViews.filter((v) => v.repo === "local/sandbox");
          expect(localDirect).toHaveLength(2);
        } finally {
          store.close();
        }

        const cliProjectReport = handleV1Report(
          parseCliArgs(["report", "--project"]),
          { cwd: linkedDir, v1DbPath: dbPath },
        );
        expect(cliProjectReport.exitCode).toBe(0);
        const expectedQuality = {
          reviewedCases: 2,
          firstPassCount: 1,
          averageRounds: 1,
          medianRoundDurationMs: 40_000,
          multiRoundBlockers: 0,
          hotspotFiles: [{ file: "src/hotspot.ts", casesCount: 2, findingsCount: 2, blockerCount: 1 }],
          rubricStats: [{ rubricId: "owlgate/reviewer-lean-diff", total: 2, overruled: 0, effectiveFalsePositiveRate: 0 }],
        };
        expect(cliProjectReport.output.data?.["quality"]).toEqual(expectedQuality);

        const fakeOrca = makeFakeOrcaApi(async () => ({ workspaces: [], projects: [], sessions: [] }));
        const localPrimaryInput = symlinkPrimaryDir ?? primaryDir;
        const localSnap = await buildV1PanelSnapshot(fakeOrca, {
          v1DbPath: dbPath,
          repoRoot: localPrimaryInput,
          repos: [
            { path: localPrimaryInput, name: "demo" },
            { path: localA, name: "sandbox-a" },
            { path: localB, name: "sandbox-b" },
          ],
          nowMs,
        });
        const localOwnerReports = (localSnap.projectReports ?? []).filter((r) => r.repo === "owner/demo");
        expect(localOwnerReports).toHaveLength(1);
        expect(localOwnerReports[0]).toMatchObject(expectedQuality);
        expect((localSnap.projectReports ?? []).filter((r) => r.repo === "local/sandbox")).toHaveLength(2);

        const statusRes = handleV1Status(
          parseCliArgs(["status", "--all", "--compact", "--include-policy"]),
          { cwd: primaryDir, v1DbPath: dbPath },
        );
        expect(statusRes.exitCode).toBe(0);
        const pairedSnap = await buildPairedEnvSnapshot("Gcp", {
          hostId: "env:Gcp",
          hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
          ops: {
            listRepos: async () => [
              { path: primaryDir, name: "demo" },
              { path: localA, name: "sandbox-a" },
              { path: localB, name: "sandbox-b" },
            ],
            runRemote: async () => ({ ok: true, output: statusRes.output }),
          },
        });
        const pairedOwnerReports = (pairedSnap.projectReports ?? []).filter((r) => r.repo === "owner/demo");
        expect(pairedOwnerReports).toHaveLength(1);
        expect(pairedOwnerReports[0]).toMatchObject(expectedQuality);
        expect((pairedSnap.projectReports ?? []).filter((r) => r.repo === "local/sandbox")).toHaveLength(2);

        for (const [snap, hostPrimary] of [[localSnap, localPrimaryInput], [pairedSnap, primaryDir]] as const) {
          for (const activePath of [hostPrimary, linkedDir]) {
            const h = loadV1PanelHarness({
              "v1.workspaceHost": () => ({
                hostId: snap.hostId,
                workspaceId: `ws::${activePath}`,
                repoRoot: hostPrimary,
                worktreePath: activePath,
                displayName: "demo",
              }),
              "v1.snapshot": () => snap,
              "v1.models.list": () => ({ ok: true, hostId: snap.hostId, models: [] }),
              "v1.quotas.list": () => ({ ok: true, hostId: snap.hostId, agents: [], installedAgents: [] }),
            });
            h.setup({ subscriptions: [] });
            for (let i = 0; i < 6; i += 1) await Promise.resolve();
            selectTimelineScope(h.Panel(), "project");
            const collapsibles = findNodes(h.Panel(), (n) => n.type === "Collapsible" && n.props["title"] === "近 30 天审查");
            expect(collapsibles).toHaveLength(1);
            expect(collapsibles[0]!.props["description"]).toBe("首轮通过 1/2");
            const sectionText = collectText(collapsibles[0]!);
            expect(sectionText).toContain("1 / 2");
            expect(sectionText).toContain("40s");
            expect(sectionText).toContain("src/hotspot.ts");
          }

          for (const [locPath, expectedDesc, expectedMedian] of [[localA, "首轮通过 1/1", "15s"], [localB, "首轮通过 0/1", "45s"]] as const) {
            const hLoc = loadV1PanelHarness({
              "v1.workspaceHost": () => ({
                hostId: snap.hostId,
                workspaceId: `ws::${locPath}`,
                repoRoot: locPath,
                worktreePath: locPath,
                displayName: "sandbox",
              }),
              "v1.snapshot": () => snap,
              "v1.models.list": () => ({ ok: true, hostId: snap.hostId, models: [] }),
              "v1.quotas.list": () => ({ ok: true, hostId: snap.hostId, agents: [], installedAgents: [] }),
            });
            hLoc.setup({ subscriptions: [] });
            for (let i = 0; i < 6; i += 1) await Promise.resolve();
            selectTimelineScope(hLoc.Panel(), "project");
            const coll = findNodes(hLoc.Panel(), (n) => n.type === "Collapsible" && n.props["title"] === "近 30 天审查");
            expect(coll).toHaveLength(1);
            expect(coll[0]!.props["description"]).toBe(expectedDesc);
            expect(collectText(coll[0]!)).toContain(expectedMedian);
          }
        }
      };

      await runOrderScenario("primary-first");
      await runOrderScenario("linked-first");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("counts the full 30-day reviewer window beyond 300 cases in buildV1PanelSnapshot, handleV1Status, and buildPairedEnvSnapshot", async () => {
    const tmpDir = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-f4-window-")));
    const projADir = join(tmpDir, "proj-a");
    const projBDir = join(tmpDir, "proj-b");
    const dbPath = join(tmpDir, "owlgate.sqlite");
    try {
      for (const [dir, slug] of [[projADir, "owner/proj-a"], [projBDir, "owner/proj-b"]] as const) {
        mkdirSync(dir, { recursive: true });
        runGit(dir, ["init", "-b", "main"]);
        runGit(dir, ["config", "user.name", "Tester"]);
        runGit(dir, ["config", "user.email", "test@owlgate.local"]);
        writeFileSync(join(dir, "index.ts"), "export const v = 1;\n", "utf8");
        runGit(dir, ["add", "."]);
        runGit(dir, ["commit", "-m", "init"]);
        runGit(dir, ["remote", "add", "origin", `https://github.com/${slug}.git`]);
      }

      const nowMs = Date.now();
      const store = new SqliteV1Store(dbPath);
      try {
        store.db.exec("BEGIN");
        for (let i = 1; i <= 301; i += 1) {
          const cid = `rev-a-${i}`;
          const startIso = new Date(nowMs - (3600_000 + i * 10_000)).toISOString();
          const endIso = new Date(nowMs - (3600_000 + i * 10_000) + 5_000).toISOString();
          store.upsertCase({
            caseId: cid, role: "reviewer", kind: "review", repo: "owner/proj-a", branch: `feat/${i}`,
            worktreePath: projADir, status: "pass", round: 1, baseSha: "111", lastReviewedSha: "222",
            planPath: null, planHash: null, createdAt: startIso, updatedAt: endIso,
          });
          store.upsertRound({
            caseId: cid, round: 1, headSha: "222", trigger: "manual", ruleIndex: 1, reason: "r1",
            agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai",
            orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
            result: JSON.stringify({ verdict: "PASS", summary: "ok" }),
            startedAt: startIso, endedAt: endIso,
          });
        }

        const olderInWindowStart = new Date(nowMs - 25 * 86_400_000).toISOString();
        const olderInWindowEnd = new Date(nowMs - 25 * 86_400_000 + 8_000).toISOString();
        store.upsertCase({
          caseId: "rev-b-in-window", role: "reviewer", kind: "review", repo: "owner/proj-b", branch: "feat/old-in",
          worktreePath: projBDir, status: "pass", round: 1, baseSha: "111", lastReviewedSha: "222",
          planPath: null, planHash: null, createdAt: olderInWindowStart, updatedAt: olderInWindowEnd,
        });
        store.upsertRound({
          caseId: "rev-b-in-window", round: 1, headSha: "222", trigger: "manual", ruleIndex: 1, reason: "r1",
          agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai",
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
          result: JSON.stringify({ verdict: "PASS", summary: "in window" }),
          startedAt: olderInWindowStart, endedAt: olderInWindowEnd,
        });

        const outOfWindowStart = new Date(nowMs - 45 * 86_400_000).toISOString();
        const outOfWindowEnd = new Date(nowMs - 45 * 86_400_000 + 8_000).toISOString();
        store.upsertCase({
          caseId: "rev-b-out-of-window", role: "reviewer", kind: "review", repo: "owner/proj-b", branch: "feat/out",
          worktreePath: projBDir, status: "pass", round: 1, baseSha: "111", lastReviewedSha: "222",
          planPath: null, planHash: null, createdAt: outOfWindowStart, updatedAt: outOfWindowEnd,
        });
        store.upsertRound({
          caseId: "rev-b-out-of-window", round: 1, headSha: "222", trigger: "manual", ruleIndex: 1, reason: "r1",
          agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai",
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
          result: JSON.stringify({ verdict: "PASS", summary: "out of window" }),
          startedAt: outOfWindowStart, endedAt: outOfWindowEnd,
        });
        store.db.exec("COMMIT");
      } finally {
        store.close();
      }

      const cliA = handleV1Report(parseCliArgs(["report", "--repo-root", projADir]), { cwd: tmpDir, v1DbPath: dbPath });
      const cliB = handleV1Report(parseCliArgs(["report", "--repo-root", projBDir]), { cwd: tmpDir, v1DbPath: dbPath });
      expect((cliA.output.data?.["quality"] as { reviewedCases: number; firstPassCount: number })).toMatchObject({ reviewedCases: 301, firstPassCount: 301 });
      expect((cliB.output.data?.["quality"] as { reviewedCases: number; firstPassCount: number })).toMatchObject({ reviewedCases: 1, firstPassCount: 1 });

      const fakeOrca = makeFakeOrcaApi(async () => ({ workspaces: [], projects: [], sessions: [] }));
      const localSnap = await buildV1PanelSnapshot(fakeOrca, {
        v1DbPath: dbPath,
        repoRoot: projADir,
        repos: [{ path: projADir, name: "proj-a" }, { path: projBDir, name: "proj-b" }],
        nowMs,
      });
      const localA = localSnap.projectReports?.find((r) => r.repo === "owner/proj-a");
      const localB = localSnap.projectReports?.find((r) => r.repo === "owner/proj-b");
      expect(localA).toMatchObject({ reviewedCases: 301, firstPassCount: 301 });
      expect(localB).toMatchObject({ reviewedCases: 1, firstPassCount: 1 });

      const statusAllCompact = handleV1Status(
        parseCliArgs(["status", "--all", "--compact", "--include-policy"]),
        { cwd: projADir, v1DbPath: dbPath },
      );
      expect(statusAllCompact.exitCode).toBe(0);
      const pairedSnap = await buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp",
        hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
        ops: {
          listRepos: async () => [{ path: projADir, name: "proj-a" }, { path: projBDir, name: "proj-b" }],
          runRemote: async () => ({ ok: true, output: statusAllCompact.output }),
        },
      });
      const pairedA = pairedSnap.projectReports?.find((r) => r.repo === "owner/proj-a");
      const pairedB = pairedSnap.projectReports?.find((r) => r.repo === "owner/proj-b");
      expect(pairedA).toMatchObject({ reviewedCases: 301, firstPassCount: 301 });
      expect(pairedB).toMatchObject({ reviewedCases: 1, firstPassCount: 1 });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
