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
      if (
        combined.includes("Cannot find module") &&
        (combined.includes("orca-test-hooks.mjs") || combined.includes("orca-test-register.mjs"))
      ) {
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
      (parsed.error.message.includes("orca-test-hooks.mjs") ||
        parsed.error.message.includes("orca-test-register.mjs"))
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
        "settings_models",
        "settings_policy",
        "settings_system",
        "settings_global_scope",
        "settings_repo_override",
        "settings_remote_host",
        "remote_host",
        "cli_missing",
        "jump_missing",
      ]),
    );
    for (const p of parsed.result?.panels ?? []) {
      expect(p.errors ?? [], `scenario ${p.scenario}`).toHaveLength(0);
    }
  });

  it("renders 2 main tabs + 2 Settings sub-tabs via `orca plugin test` with zero refusals or warnings", () => {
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
      expect(checkSrc).toContain("settings_models");
      writeFileSync(
        join(base, "panel-interactive.test.ts"),
        `import test from "node:test";
import assert from "node:assert/strict";
import { mount, mockHost } from "orca/testing";
import * as panel from "./panel.tsx";

const snap = {
  hostId: "local",
  hosts: [
    { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
    { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
  ],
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
    review: {
      reviewer_family: "prefer_cross", arbitrate_after: 3, max_rounds: 6,
      rotate_after_rounds: 3, rotate_after_tokens: 400000, timeout_minutes: 30,
    },
    oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
    reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
    rules: [{ index: 0, when: "default", then: "review", title: "其余代码改动（兜底）", actionLabel: "标准审查", actionTone: "success" }],
  },
  refreshedAt: "2026-12-08T02:30:00.000Z",
};

test("main 2 tabs and 2 settings tabs pass Orca runtime layout validation", async () => {
  const host = mockHost({
    capabilities: ["storage:own"],
    requests: {
      "v1.workspaceHost": { hostId: "local", workspaceId: null, repoRoot: "/repo" },
      "v1.snapshot": snap,
      "v1.models.list": {
        ok: true,
        hostId: "local",
        models: [
          { id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "claude", efforts: ["low", "medium", "high", "xhigh"] },
          { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["low", "medium", "high", "xhigh"] },
        ],
      },
      "v1.config.show": { ok: true, scope: "global", policy: snap.policy },
      "v1.config.save": { ok: true, message: "配置已保存", policy: snap.policy, snapshot: snap },
      "v1.config.unset": { ok: true, message: "已恢复继承全局设置", policy: snap.policy, snapshot: snap },
      "v1.config.promote": { ok: true, message: "已设为全局默认并清理仓库覆盖", policy: snap.policy, snapshot: snap },
      "v1.ping": { ok: true, roundTripMs: 100 },
      "v1.presence.set": { ok: true, message: "已切换托管模式", snapshot: snap },
      "v1.pause.set": { ok: true, message: "已更新派发状态", snapshot: snap },
      "v1.installCli": { ok: true, message: "CLI 已更新", snapshot: snap },
      "v1.checkUpdate": { ok: true, message: "当前已是最新版本", snapshot: snap },
      "diagnostics.list": { entries: [], reportText: "=== OwlGate Diagnostics ===\\n" },
      "diagnostics.copy": { ok: true },
      "diagnostics.export": { ok: true, path: "/tmp/diag.log" },
      "diagnostics.clear": { ok: true },
      "v1.jump": { ok: false, mode: "workspace_fallback", message: "会话已不在 Orca 历史中" },
      "v1.guidance.status": {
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
              configPaths: [{ path: "/home/dev/.claude/settings.json", exists: true, installed: true, validJson: true, trusted: null }],
            },
          ],
        },
      },
      "v1.guidance.action": { ok: true, hostId: "local", message: "已更新", status: { enabled: true, agents: [] } },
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
    const gearBtn = p.find({ type: "IconButton", label: "设置" });
    assert.ok(gearBtn);
    await p.press(gearBtn);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(p.errors, [], "settings review errors");
    assert.deepEqual(p.warnings, [], "settings review warnings");
    await p.select({ type: "Select", label: "作用范围" }, "/repo");
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(p.errors, [], "settings repo scope errors");
    const sysBtn = p.find({ type: "Button", text: /^系统$/ });
    assert.ok(sysBtn);
    await p.press(sysBtn);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(p.errors, [], "settings system errors");
    assert.deepEqual(p.warnings, [], "settings system warnings");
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
        if (combined.includes("Cannot find module") && combined.includes("orca-test-")) {
          return;
        }
        throw err;
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
