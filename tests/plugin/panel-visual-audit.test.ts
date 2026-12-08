import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolvePrimaryRepoName } from "../../src/adapters/git/index.js";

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

  it("passes `orca plugin check .` across all v1 panel.check.ts scenarios when Orca CLI supports it", () => {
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
      out = execFileSync("orca", ["plugin", "check", ".", "--json"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      const stdout = typeof (err as { stdout?: unknown })?.stdout === "string" ? (err as { stdout: string }).stdout : "";
      const stderr = typeof (err as { stderr?: unknown })?.stderr === "string" ? (err as { stderr: string }).stderr : "";
      const combined = `${stdout}\n${stderr}`;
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
    expect(scenarios).toEqual(
      expect.arrayContaining([
        "reviewer_empty",
        "reviewer_data",
        "oracle_empty",
        "oracle_data",
        "policy_data",
        "jump_missing",
      ]),
    );
    for (const p of parsed.result?.panels ?? []) {
      expect(p.errors ?? [], `scenario ${p.scenario}`).toHaveLength(0);
    }
  });

  it("renders Reviewer, Oracle, and Policy tabs via `orca plugin test` with zero refusals or warnings", () => {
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
      const checkSrc = readFileSync(join(process.cwd(), "src/apps/plugin/panel.check.ts"), "utf8");
      expect(checkSrc).toContain("reviewer_empty");
      writeFileSync(
        join(base, "panel-interactive.test.ts"),
        `import test from "node:test";
import assert from "node:assert/strict";
import { mount, mockHost } from "orca/testing";
import * as panel from "./panel.tsx";

const snap = {
  repoRoot: "/repo",
  reviewers: [
    {
      caseId: "rev-1", repo: "matrix7095/owlgate", branch: "feat/v1", worktreePath: "/repo",
      status: "pass", verdictLabel: "PASS", round: 1, arbitrated: false, sameFamily: false,
      userSkipped: false, modelLabel: "codex/gpt-6.2-astra", agent: "codex", totalTokens: 18420,
      running: false, sessionId: "sess-1", terminalHandle: "term-1",
      startedAt: "2026-12-07T09:00:00Z", updatedAt: "2026-12-07T09:05:00Z",
    },
  ],
  oracles: [
    {
      caseId: "plan-1", title: "v1-oracle-reviewer.md", kind: "plan", kindLabel: "方案",
      conclusion: "APPROVE", status: "approve", worktreePath: "/repo",
      modelLabel: "claude/claude-opus-5-5", agent: "claude", totalTokens: 25600,
      running: false, sessionId: "sess-2", terminalHandle: "term-2",
      startedAt: "2026-12-07T09:00:00Z", updatedAt: "2026-12-07T09:05:00Z",
    },
  ],
  policy: {
    source: "default", path: "/repo/policy/default.yaml", enforce: true, reviewerFamily: "prefer_cross",
    oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
    reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
    rules: [{ index: 0, when: "default", then: "review" }],
  },
  refreshedAt: "2026-12-07T09:50:30.000Z",
};

test("all 3 v1 tabs pass Orca runtime layout validation", async () => {
  const host = mockHost({
    capabilities: ["storage:own"],
    requests: {
      "v1.snapshot": snap,
      "v1.jump": { ok: false, mode: "workspace_fallback", message: "会话已不在 Orca 历史中" },
      "v1.policyTest": { ok: true, action: "review", ruleIndex: 0, reason: "default", agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai", crossFamily: true },
    },
  });
  const p = await mount(panel, { host });
  try {
    assert.deepEqual(p.errors, [], "reviewer errors");
    assert.deepEqual(p.warnings, [], "reviewer warnings");
    await p.select({ type: "Tabs", label: "OwlGate 视图" }, "oracle");
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(p.errors, [], "oracle errors");
    await p.select({ type: "Tabs", label: "OwlGate 视图" }, "policy");
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(p.errors, [], "policy errors");
    const runBtn = p.find({ type: "Button", text: /用当前改动试跑/ });
    assert.ok(runBtn);
    await p.press(runBtn);
    assert.deepEqual(p.errors, [], "policy test errors");
  } finally {
    await p.unmount();
  }
});
`,
        "utf8",
      );
      execFileSync("orca", ["plugin", "test", base], { encoding: "utf8", stdio: "pipe" });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
