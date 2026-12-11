import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { resolvePrimaryRepoName } from "../../src/adapters/git/index.js";
import { assertCleanMountedPanel } from "../../tools/orca-smoke-assert.mjs";

const REQUIRE_ORCA_CHECK = process.env["OWLGATE_REQUIRE_ORCA_CHECK"] === "1";

const KNOWN_BASELINE_SCENARIOS: readonly string[] = [
  "timeline_worktree",
  "timeline_worktree_en",
  "timeline_worktree_empty",
  "timeline_worktree_empty_en",
  "timeline_project",
  "timeline_project_en",
  "timeline_host",
  "timeline_host_en",
  "settings_policy",
  "settings_policy_en",
  "settings_system",
  "settings_system_en",
  "cli_missing",
  "offline",
  "delegation_active",
  "delegation_active_en",
];

type OrcaCheckPanelEntry = {
  readonly panel?: string;
  readonly scenario?: string;
  readonly issues?: readonly unknown[];
  readonly errors?: readonly unknown[];
  readonly warnings?: readonly unknown[];
};

type OrcaCheckJson = {
  readonly ok?: boolean;
  readonly error?: { readonly message?: string };
  readonly result?: { readonly panels?: readonly OrcaCheckPanelEntry[] };
};

function isMissingOrcaTestRuntime(text: string): boolean {
  return (
    text.includes("Cannot find module") &&
    (text.includes("orca-test-hooks.mjs") ||
      text.includes("orca-test-register.mjs") ||
      text.includes("orca-test-"))
  );
}

function checkOrcaCliAvailable(): boolean {
  try {
    execFileSync("orca", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    if (REQUIRE_ORCA_CHECK) {
      throw new Error(
        'OWLGATE_REQUIRE_ORCA_CHECK=1 requires the Orca CLI, but "orca --version" failed (not found on PATH).',
      );
    }
    return false;
  }
}

function handleMissingOrcaTestRuntime(context: string, detail: string): boolean {
  if (!isMissingOrcaTestRuntime(detail)) {
    return false;
  }
  if (REQUIRE_ORCA_CHECK) {
    throw new Error(
      `OWLGATE_REQUIRE_ORCA_CHECK=1 requires Orca Desktop test runtime hooks (orca-test-register.mjs / orca-test-hooks.mjs), which are missing on this host during ${context}. Run on WinNAS or via "npm run plugin:check:win".`,
    );
  }
  return true;
}

function extractExportedPanelCheckScenarios(checkFilePath: string): string[] {
  const sourceText = readFileSync(checkFilePath, "utf8");
  const sf = ts.createSourceFile(checkFilePath, sourceText, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);
  const scenarios: string[] = [];

  for (const stmt of sf.statements) {
    if (!ts.isExportAssignment(stmt) || stmt.isExportEquals) continue;
    let expr: ts.Expression = stmt.expression;
    if (ts.isCallExpression(expr) && expr.arguments.length > 0) {
      expr = expr.arguments[0]!;
    }
    if (!ts.isObjectLiteralExpression(expr)) continue;
    for (const prop of expr.properties) {
      if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) continue;
      if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) || ts.isNumericLiteral(prop.name)) {
        scenarios.push(prop.name.text);
      }
    }
  }
  return scenarios;
}

describe("Orca plugin visual & UX contracts", () => {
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

  it("passes `orca plugin check .` across all exported panel.check.ts scenarios when Orca CLI supports it", () => {
    const checkFilePath = join(process.cwd(), "src/apps/plugin/panel.check.ts");
    const exportedScenarios = extractExportedPanelCheckScenarios(checkFilePath);
    expect(exportedScenarios).toEqual(expect.arrayContaining([...KNOWN_BASELINE_SCENARIOS]));

    if (!checkOrcaCliAvailable()) return;

    let out = "";
    try {
      out = execFileSync("orca", ["plugin", "check", ".", "--json"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 10 * 1024 * 1024,
      });
    } catch (err) {
      const stdout = typeof (err as { stdout?: unknown })?.stdout === "string" ? (err as { stdout: string }).stdout : "";
      const stderr = typeof (err as { stderr?: unknown })?.stderr === "string" ? (err as { stderr: string }).stderr : "";
      const combined = `${stdout}\n${stderr}`;
      if (handleMissingOrcaTestRuntime("orca plugin check . --json", combined)) {
        return;
      }
      throw err;
    }

    const parsed = JSON.parse(out) as OrcaCheckJson;
    if (
      parsed.ok === false &&
      typeof parsed.error?.message === "string" &&
      handleMissingOrcaTestRuntime("orca plugin check . --json", parsed.error.message)
    ) {
      return;
    }

    expect(parsed.ok).toBe(true);
    const panels = parsed.result?.panels ?? [];
    expect(panels.length).toBeGreaterThan(0);

    const renderedScenarios = panels
      .map((p) => p.scenario)
      .filter((name): name is string => typeof name === "string" && name.length > 0);
    expect(renderedScenarios).toEqual(expect.arrayContaining([...KNOWN_BASELINE_SCENARIOS]));
    expect(renderedScenarios).toEqual(expect.arrayContaining(exportedScenarios));

    for (const p of panels) {
      const label = `scenario ${p.scenario ?? p.panel ?? "unknown"}`;
      expect(p.issues ?? [], `${label} issues`).toHaveLength(0);
      expect(p.errors ?? [], `${label} errors`).toHaveLength(0);
      expect(p.warnings ?? [], `${label} warnings`).toHaveLength(0);
    }
  }, 45_000);

  it("rejects non-empty mounted.refusals even when errors and warnings are empty", () => {
    expect(() =>
      assertCleanMountedPanel(
        {
          errors: [],
          warnings: [],
          refusals: [
            {
              method: "shell.openExternal",
              code: "not_permitted",
              message: "requires user gesture",
            },
          ],
        },
        "settings policy",
      ),
    ).toThrow(/expected zero host refusals/);

    expect(() =>
      assertCleanMountedPanel(
        {
          errors: [],
          warnings: [],
          refusals: [],
        },
        "settings policy",
      ),
    ).not.toThrow();
  });

  it("renders Timeline scopes and Settings views via `orca plugin test` with zero refusals or warnings", () => {
    if (!checkOrcaCliAvailable()) return;

    const base = mkdtempSync(join(tmpdir(), "owlgate-orca-panel-test-"));
    try {
      const pluginDir = join(base, "src", "apps", "plugin");
      const sharedDir = join(base, "src", "apps", "shared");
      const kernelDir = join(base, "src", "kernel");
      mkdirSync(pluginDir, { recursive: true });
      mkdirSync(sharedDir, { recursive: true });
      mkdirSync(kernelDir, { recursive: true });

      cpSync(join(process.cwd(), "orca-plugin.json"), join(base, "orca-plugin.json"));
      writeFileSync(join(base, "package.json"), JSON.stringify({ type: "module" }), "utf8");
      cpSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), join(pluginDir, "panel.tsx"));
      cpSync(join(process.cwd(), "src/apps/plugin/worktree-path.ts"), join(pluginDir, "worktree-path.ts"));
      cpSync(join(process.cwd(), "src/apps/plugin/panel"), join(pluginDir, "panel"), { recursive: true });
      cpSync(join(process.cwd(), "src/apps/plugin/i18n"), join(pluginDir, "i18n"), { recursive: true });
      cpSync(join(process.cwd(), "src/apps/shared/pipeline-view.ts"), join(sharedDir, "pipeline-view.ts"));
      cpSync(join(process.cwd(), "src/kernel/case-summary.ts"), join(kernelDir, "case-summary.ts"));
      cpSync(join(process.cwd(), "tools/orca-panel-smoke.mjs"), join(base, "panel-smoke.test.mjs"));
      cpSync(join(process.cwd(), "tools/orca-smoke-assert.mjs"), join(base, "orca-smoke-assert.mjs"));

      try {
        execFileSync("orca", ["plugin", "test", base], { encoding: "utf8", stdio: "pipe" });
      } catch (err) {
        const stdout = typeof (err as { stdout?: unknown })?.stdout === "string" ? (err as { stdout: string }).stdout : "";
        const stderr = typeof (err as { stderr?: unknown })?.stderr === "string" ? (err as { stderr: string }).stderr : "";
        const combined = `${stdout}\n${stderr}`;
        if (handleMissingOrcaTestRuntime("orca plugin test", combined)) {
          return;
        }
        throw err;
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
