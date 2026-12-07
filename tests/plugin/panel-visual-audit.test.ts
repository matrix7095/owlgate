import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";
import { resolvePrimaryRepoName } from "../../src/adapters/git/index.js";

function loadPanelModule(colorScheme: "dark" | "light" = "dark"): Record<string, unknown> {
  const src = readFileSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), "utf8");
  const { code } = transformSync(src, {
    loader: "tsx",
    format: "cjs",
    jsxFactory: "h",
    jsxFragment: "Fragment",
    target: "es2022",
  });
  const mk = (name: string) => (props: Record<string, unknown>) => ({ type: name, props });
  const fakeOrca = {
    atom: <T,>(kOrInit: unknown, init?: T) => ({ value: init === undefined ? kOrInit : init }),
    read: <T,>(a: { value: T }) => a.value,
    set: <T,>(a: { value: T }, v: T) => { a.value = v; },
    env: { locale: "zh-CN", theme: { colorScheme }, client: "desktop" },
    plugin: { request: () => Promise.resolve({ ok: true }), on: () => ({ dispose() {} }) },
    files: { saveAs: () => Promise.resolve({ status: "cancelled" }) },
    Badge: mk("Badge"), Box: mk("Box"), Button: mk("Button"), Callout: mk("Callout"),
    Code: mk("Code"), CodeView: mk("CodeView"), Collapsible: mk("Collapsible"), EmptyState: mk("EmptyState"),
    Grid: mk("Grid"), Heading: mk("Heading"), IconButton: mk("IconButton"), Image: mk("Image"),
    Input: mk("Input"), KeyValue: mk("KeyValue"), List: mk("List"), ListItem: mk("ListItem"),
    Row: mk("Row"), Select: mk("Select"), Separator: mk("Separator"), Slider: mk("Slider"),
    Spinner: mk("Spinner"), Stack: mk("Stack"), Switch: mk("Switch"), Tab: mk("Tab"),
    Tabs: mk("Tabs"), Text: mk("Text"),
  };
  const mod = { exports: {} as Record<string, unknown> };
  const fn = new Function("require", "module", "exports", "h", "Fragment", code);
  fn(
    (id: string) => {
      if (id === "orca") return fakeOrca;
      throw new Error(`Unexpected runtime import in panel.tsx: ${id}`);
    },
    mod,
    mod.exports,
    (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    Symbol.for("Fragment"),
  );
  return mod.exports;
}

describe("Orca plugin visual & UX contracts", () => {
  it("bundles valid theme-aware official brand PNG icons (with SVG sources without currentColor)", () => {
    const panel = loadPanelModule("dark");
    const modelIconPath = panel["modelIconPath"] as (agent: string, model: string, isDark: boolean) => string | null;
    const cases: Array<[string, string]> = [
      ["claude", "claude-opus-5-5"],
      ["codex", "gpt-6.2-astra"],
      ["antigravity", "gemini-4-neon"],
      ["opencode", "deepseek-r1"],
      ["opencode", "qwen-2.5-coder"],
      ["opencode", "grok-3"],
      ["opencode", "custom-model"],
      ["custom", "gemini-2.5-pro"],
    ];
    for (const [agent, model] of cases) {
      for (const isDark of [true, false]) {
        const rel = modelIconPath(agent, model, isDark);
        expect(rel, `${agent}/${model} dark=${isDark}`).toBeTruthy();
        expect(rel, `${agent}/${model} dark=${isDark} must be PNG for Orca Image`).toMatch(/\.png$/i);
        const abs = join(process.cwd(), rel!);
        expect(existsSync(abs), `missing icon asset ${rel}`).toBe(true);
        const png = readFileSync(abs);
        expect(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
        const svgAbs = abs.replace(/\.png$/i, ".svg");
        expect(existsSync(svgAbs), `missing SVG source ${svgAbs}`).toBe(true);
        const svg = readFileSync(svgAbs, "utf8");
        expect(svg).toContain("<svg");
        expect(svg).not.toContain("currentColor");
      }
    }
    expect(modelIconPath("codex", "gpt-6.2-astra", true)).not.toBe(modelIconPath("codex", "gpt-6.2-astra", false));
    expect(modelIconPath("opencode", "custom", true)).not.toBe(modelIconPath("opencode", "custom", false));
  });

  it("formats timestamps in local timezone with seconds and prioritizes outcome/repo/branch in runTitle", () => {
    const panel = loadPanelModule("dark");
    const formatShortTime = panel["formatShortTime"] as (iso: string) => string;
    const formatFullTime = panel["formatFullTime"] as (iso: string) => string;
    const formatLocalClock = panel["formatLocalClock"] as (iso: string, includeSeconds?: boolean) => string;
    const runTitle = panel["runTitle"] as (run: Record<string, unknown>) => string;
    const runSummaryLine = panel["runSummaryLine"] as (run: Record<string, unknown>) => string;

    const iso = "2026-12-07T09:50:30.000Z";
    const expected = new Date(iso);
    const p2 = (n: number) => String(n).padStart(2, "0");
    const expectedShort = `${p2(expected.getMonth() + 1)}-${p2(expected.getDate())} ${p2(expected.getHours())}:${p2(expected.getMinutes())}:${p2(expected.getSeconds())}`;
    expect(formatShortTime(iso)).toBe(expectedShort);
    expect(formatFullTime(iso)).toContain(`${expected.getFullYear()}-${expectedShort}`);
    expect(formatFullTime(iso)).toMatch(/\(UTC([+-]\d+(?::\d{2})?)?\)$/);
    expect(formatLocalClock(iso, true)).toBe(`${p2(expected.getHours())}:${p2(expected.getMinutes())}:${p2(expected.getSeconds())}`);
    expect(formatLocalClock(iso, false)).toBe(`${p2(expected.getHours())}:${p2(expected.getMinutes())}`);

    const run = {
      runId: "r-1",
      repo: "local/angelfish",
      repoDisplay: "owlgate",
      branch: "feat/panel-ux",
      gate: "release-qa",
      decision: "REJECTED",
      status: "completed",
      model: "gpt-6.2-astra",
      findings: 2,
      tokens: 18200,
      durationMs: 84_000,
      updatedAt: iso,
    };
    expect(runTitle(run)).toBe("驳回(2) · owlgate / feat/panel-ux");
    expect(runSummaryLine(run)).toContain("发布审查");
    expect(runSummaryLine(run)).toContain("1m 24s");
    expect(runSummaryLine(run)).toContain(expectedShort);
  });

  it("resolves primary repo name instead of worktree folder name when origin is absent", () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-wt-name-"));
    try {
      const mainRepo = join(base, "my-real-repo");
      const wtDir = join(base, "worktrees", "angelfish");
      const wtGitDir = join(mainRepo, ".git", "worktrees", "angelfish");
      mkdirSync(wtGitDir, { recursive: true });
      mkdirSync(wtDir, { recursive: true });
      writeFileSync(join(wtGitDir, "commondir"), "../..\n", "utf8");
      writeFileSync(join(wtDir, ".git"), `gitdir: ${wtGitDir}\n`, "utf8");
      expect(resolvePrimaryRepoName(wtDir)).toBe("my-real-repo");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("passes `orca plugin check .` across all panel.check.ts scenarios when Orca CLI is installed", () => {
    let hasOrca = false;
    try {
      execFileSync("orca", ["--version"], { stdio: "ignore" });
      hasOrca = true;
    } catch {
      hasOrca = false;
    }
    if (!hasOrca) return;
    let out = "";
    try {
      out = execFileSync("orca", ["plugin", "check", ".", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      const stdout = typeof (err as { stdout?: unknown })?.stdout === "string" ? (err as { stdout: string }).stdout : "";
      const stderr = typeof (err as { stderr?: unknown })?.stderr === "string" ? (err as { stderr: string }).stderr : "";
      const combined = `${stdout}\n${stderr}`;
      // Headless Linux orca-server distributions omit the desktop declarative panel test harness (`orca-test-hooks.mjs`).
      if (combined.includes("Cannot find module") && combined.includes("orca-test-hooks.mjs")) {
        return;
      }
      throw err;
    }
    const parsed = JSON.parse(out) as {
      ok?: boolean;
      error?: { message?: string };
      result?: { panels?: Array<{ scenario?: string; errors?: unknown[] }> };
    };
    if (
      parsed.ok === false &&
      typeof parsed.error?.message === "string" &&
      parsed.error.message.includes("Cannot find module") &&
      parsed.error.message.includes("orca-test-hooks.mjs")
    ) {
      return;
    }
    expect(parsed.ok).toBe(true);
    const scenarios = (parsed.result?.panels ?? []).map((p) => p.scenario);
    expect(scenarios).toEqual(expect.arrayContaining(["idle", "needs_you", "history", "resting_scheduled", "resting_manual"]));
    for (const p of parsed.result?.panels ?? []) {
      expect(p.errors ?? [], `scenario ${p.scenario}`).toHaveLength(0);
    }
  });

  it("renders Settings, model picker, Defense, System, and Verdict Detail with zero Orca refusals or warnings", () => {
    let hasOrca = false;
    try {
      execFileSync("orca", ["--version"], { stdio: "ignore" });
      hasOrca = true;
    } catch {
      hasOrca = false;
    }
    if (!hasOrca) return;
    const base = mkdtempSync(join(tmpdir(), "owlgate-orca-panel-test-"));
    try {
      cpSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), join(base, "panel.tsx"));
      cpSync(join(process.cwd(), "assets"), join(base, "assets"), { recursive: true });
      writeFileSync(
        join(base, "panel-interactive.test.ts"),
        `import test from "node:test";
import assert from "node:assert/strict";
import { mount, mockHost } from "orca/testing";
import * as panel from "./panel.tsx";

const local = { hostId: "local", label: "本地", reachable: true, stale: false, lastSuccessIso: "2026-12-07T09:50:30.000Z", errorMessage: null };
const sampleModels = [
  { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", label: "GPT-6.2-Astra", efforts: ["low", "medium", "high", "xhigh"] },
  { id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "anthropic", label: "Opus 5.5", efforts: ["low", "medium", "high"] },
  { id: "antigravity/gemini-4-neon", agent: "antigravity", model: "gemini-4-neon", family: "google", label: "Gemini 4 Neon" },
  { id: "opencode/deepseek-r1", agent: "opencode", model: "deepseek-r1", family: "deepseek", label: "DeepSeek R1" },
];
const baseSnap = {
  hostId: "local",
  hosts: [local],
  repos: [{ path: "/repo", name: "matrix7095/owlgate" }],
  selectedRepo: "/repo",
  repoSlug: "matrix7095/owlgate",
  repoInitialized: true,
  configLoaded: true,
  protocolCompatible: true,
  protocolNotice: null,
  cliMissing: false,
  cliVersion: "0.4.0",
  pluginVersion: "0.4.0",
  localCliPath: "/usr/local/bin/owlgate",
  connection: "本机 CLI",
  discoverySummary: "1 host",
  refreshedAt: "2026-12-07T09:50:30.000Z",
  presenceMode: "online",
  presenceSource: "manual",
  presenceExpiresAt: null,
  paused: false,
  firstRoundPassRate7d: 0.86,
  unauditedMergedCount: 1,
  ketchupBanner: { mergedPrs: 4, delegatedDecisions: 2, pendingEscalations: 1 },
  pendingEscalations: [
    { id: "r-42", repo: "matrix7095/owlgate", tier: "L2", summary: "Needs human decision", runId: "r-42", orchestrationTaskId: null, branch: "feat/x", headSha: "abcdef12", gate: "release-qa", updatedAt: "2026-12-07T09:49:12.000Z", workspaceId: "ws-1", terminalId: "term-1" },
  ],
  activeRuns: [
    { runId: "r-43", role: "Reviewer", gateLabel: "release-qa R1", agentModel: "auto", crossVendor: true, elapsedSec: 95, terminalId: "term-1", workspaceId: "ws-1", repo: "matrix7095/owlgate", branch: "feat/x" },
  ],
  recentRuns: [
    { runId: "r-41", repo: "matrix7095/owlgate", branch: "feat/panel-ux", gate: "release-qa", decision: "REJECTED", status: "completed", model: "gpt-6.2-astra", findings: 1, tokens: 18200, durationMs: 84000, updatedAt: "2026-12-07T09:42:08.000Z" },
  ],
  overnightWindow: { enabled: true, start: "23:00", end: "09:00", timezone: "Asia/Shanghai", progressPct: 0 },
  roleChains: {
    reviewer: { crossFamily: true, chain: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }] },
    oracle: { crossFamily: true, chain: [] },
  },
  defense: { prePushHookInstalled: true, keyExists: true, keyModeOk: true, forgeTokenPresent: true, forgeType: "github" },
  availableModels: sampleModels,
};
const sampleVerdict = {
  ok: true,
  detail: {
    runId: "r-41", repo: "matrix7095/owlgate", gate: "release-qa", decision: "REJECTED", status: "completed",
    branch: "feat/panel-ux", headSha: "abcdef123456", summary: "Found layout bug", updatedAt: "2026-12-07T09:42:08.000Z",
    findings: [{ id: "F1", title: "Bad nesting", severity: "P1", location: "src/apps/plugin/panel.tsx:925", trace: ["ListItem outside List"], reproCmd: "orca plugin test", reproExpect: "no errors", reproFiles: [{ path: "repro.ts", content: "console.log(1);" }] }],
    safetyFacts: [{ fact: "Verified", proofLevel: 5, ref: "panel.tsx:925" }],
    followUps: [{ title: "Add test", category: "test", location: "tests/plugin", details: "Cover settings" }],
    events: [{ seq: 1, at: "2026-12-07T09:42:08.000Z", kind: "verdict", decision: "REJECTED", reason: "Layout refused", evidenceRef: "panel.tsx:925", rollbackPlan: "revert" }],
  },
};

test("all interactive views pass Orca runtime layout validation", async () => {
  const host = mockHost({
    capabilities: ["storage:own"],
    requests: {
      "snapshot.cached": { snapshot: baseSnap, hosts: baseSnap.hosts, models: sampleModels },
      "snapshot.get": baseSnap,
      "models.list": { ok: true, models: sampleModels, source: "orca" },
      "diagnostics.list": { entries: [], reportText: "diag ok" },
      "diagnostics.record": { ok: true },
      "verdict.get": sampleVerdict,
      "config.update": { ok: true },
    },
  });
  const p = await mount(panel, { host });
  try {
    assert.deepEqual(p.errors, [], "overview errors");
    assert.deepEqual(p.warnings, [], "overview warnings");
    await p.press({ label: "设置" });
    assert.deepEqual(p.errors, [], "settings errors");
    assert.deepEqual(p.warnings, [], "settings warnings");
    const addBtns = p.findAll({ type: "Button", text: /添加候选/ });
    assert.equal(addBtns.length, 2);
    await p.press(addBtns[0]!);
    assert.deepEqual(p.errors, [], "add candidate picker errors");
    assert.deepEqual(p.warnings, [], "add candidate picker warnings");
    const claudeBtn = p.find({ type: "Button", text: /Claude/ });
    assert.ok(claudeBtn);
    await p.press(claudeBtn);
    assert.deepEqual(p.errors, [], "agent filter errors");
    assert.deepEqual(p.warnings, [], "agent filter warnings");
    const searchInput = p.find({ type: "Input", label: /搜索模型/ });
    assert.ok(searchInput);
    await p.type(searchInput, "opus");
    assert.deepEqual(p.errors, [], "search errors");
    assert.deepEqual(p.warnings, [], "search warnings");
    await p.select({ type: "Tabs", label: "设置项" }, "defense");
    assert.deepEqual(p.errors, [], "defense errors");
    assert.deepEqual(p.warnings, [], "defense warnings");
    await p.select({ type: "Tabs", label: "设置项" }, "system");
    assert.deepEqual(p.errors, [], "system errors");
    assert.deepEqual(p.warnings, [], "system warnings");
    await p.press({ type: "Button", text: /← 设置/ });
    await p.select({ type: "Tabs", label: "视图" }, "history");
    const firstRun = p.find({ type: "ListItem", label: /驳回/ });
    assert.ok(firstRun);
    await p.press(firstRun);
    assert.deepEqual(p.errors, [], "verdict detail errors");
    assert.deepEqual(p.warnings, [], "verdict detail warnings");
  } finally {
    await p.unmount();
  }
});
`,
        "utf8",
      );
      try {
        execFileSync("orca", ["plugin", "test", base], { encoding: "utf8", stdio: "pipe" });
      } catch (err) {
        const stdout = typeof (err as { stdout?: unknown })?.stdout === "string" ? (err as { stdout: string }).stdout : "";
        const stderr = typeof (err as { stderr?: unknown })?.stderr === "string" ? (err as { stderr: string }).stderr : "";
        const combined = `${stdout}\n${stderr}`;
        // Headless Linux orca-server distributions omit the desktop declarative panel test harness (`orca-test-register.mjs`).
        if (combined.includes("Cannot find module") && combined.includes("orca-test-register.mjs")) {
          return;
        }
        throw err;
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
