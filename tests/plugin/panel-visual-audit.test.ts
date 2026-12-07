import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  it("bundles valid theme-aware official brand SVG icons without currentColor", () => {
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
        const abs = join(process.cwd(), rel!);
        expect(existsSync(abs), `missing icon asset ${rel}`).toBe(true);
        const svg = readFileSync(abs, "utf8");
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
});
