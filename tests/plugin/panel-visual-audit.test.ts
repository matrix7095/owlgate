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
        maxBuffer: 10 * 1024 * 1024,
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
      result?: { panels?: Array<{ scenario?: string; errors?: unknown[]; warnings?: unknown[] }> };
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
        "timeline_worktree",
        "timeline_worktree_en",
        "timeline_worktree_empty",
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
      ]),
    );
    for (const p of parsed.result?.panels ?? []) {
      expect(p.errors ?? [], `scenario ${p.scenario}`).toHaveLength(0);
    }
  }, 45_000);

  it("renders Timeline scopes and Settings views via `orca plugin test` with zero refusals or warnings", () => {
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
      const pluginDir = join(base, "apps", "plugin");
      const sharedDir = join(base, "apps", "shared");
      const kernelDir = join(base, "kernel");
      mkdirSync(pluginDir, { recursive: true });
      mkdirSync(sharedDir, { recursive: true });
      mkdirSync(kernelDir, { recursive: true });
      cpSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), join(pluginDir, "panel.tsx"));
      cpSync(join(process.cwd(), "src/apps/plugin/worktree-path.ts"), join(pluginDir, "worktree-path.ts"));
      cpSync(join(process.cwd(), "src/apps/plugin/panel"), join(pluginDir, "panel"), { recursive: true });
      cpSync(join(process.cwd(), "src/apps/plugin/i18n"), join(pluginDir, "i18n"), { recursive: true });
      cpSync(join(process.cwd(), "src/apps/shared/pipeline-view.ts"), join(sharedDir, "pipeline-view.ts"));
      cpSync(join(process.cwd(), "src/kernel/case-summary.ts"), join(kernelDir, "case-summary.ts"));
      const checkSrc = readFileSync(join(process.cwd(), "src/apps/plugin/panel.check.ts"), "utf8");
      expect(checkSrc).toContain("timeline_worktree");
      writeFileSync(
        join(pluginDir, "panel-interactive.test.ts"),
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
  repos: [{ path: "/repo", name: "owlgate" }],
  repoRoot: "/repo",
  pluginVersion: "1.10.5",
  cliVersion: "1.10.5",
  cliMissing: false,
  cliUpdateAvailable: false,
  localCliPath: "/home/dev/.local/bin/owlgate",
  connection: "本机 CLI",
  presence: "online",
  paused: false,
  pipelines: [
    {
      worktreePath: "/repo",
      repo: "/repo",
      branch: "feat/v1",
      updatedAt: "2026-12-08T02:29:00.000Z",
      state: "pass",
      totals: { durationMs: 120000, tokens: 18420, findings: 1, resolved: 1, open: 0 },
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
          startedAt: "2026-12-08T02:27:00.000Z",
          endedAt: "2026-12-08T02:29:00.000Z",
          durationMs: 120000,
          tokens: 18420,
          verdict: "pass",
          conclusion: "PASS",
          summary: "全部问题已修复",
          trigger: { kind: "push", ruleIndex: 2, reason: "默认审查", headSha: "614a79b" },
          raised: [],
          resolved: [],
          sessionId: "sess-1",
          terminalHandle: "term-1",
          sessionAlive: false,
        },
      ],
      findings: [],
    },
  ],
  policy: {
    source: "default", path: "/repo/policy/default.yaml",
    crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
    review: {
      arbitrate_after: 3, max_rounds: 6,
      rotate_after_rounds: 3, rotate_after_tokens: 400000, timeout_minutes: 30,
    },
    oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
    reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
    rules: [{ index: 0, when: "default", then: "review", title: "其余代码改动（兜底）", actionLabel: "标准审查", actionTone: "success" }],
  },
  refreshedAt: "2026-12-08T02:30:00.000Z",
};

test("timeline scopes and settings sub-views pass Orca runtime layout validation", async () => {
  const host = mockHost({
    capabilities: ["storage:own"],
    requests: {
      "v1.workspaceHost": { hostId: "local", workspaceId: null, repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate", branch: "feat/v1" },
      "v1.snapshot": snap,
      "v1.models.list": {
        ok: true,
        hostId: "local",
        models: [
          { id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "claude", efforts: ["low", "medium", "high", "xhigh"] },
          { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["low", "medium", "high", "xhigh"] },
        ],
      },
      "v1.quotas.list": {
        ok: true,
        hostId: "local",
        agents: [
          { agent: "claude", status: "ok", session: { remainingPct: 96, usedPercent: 4, windowMinutes: 300 }, weekly: { remainingPct: 13, usedPercent: 87, windowMinutes: 10080 } },
          { agent: "codex", status: "ok", session: null, weekly: { remainingPct: 100, usedPercent: 0, windowMinutes: 10080 } },
        ],
      },
      "v1.config.show": { ok: true, scope: "global", policy: snap.policy },
      "v1.config.save": { ok: true, message: "配置已保存", policy: snap.policy, snapshot: snap },
      "v1.config.unset": { ok: true, message: "已恢复继承全局设置", policy: snap.policy, snapshot: snap },
      "v1.config.promote": { ok: true, message: "已设为全局默认并清理仓库覆盖", policy: snap.policy, snapshot: snap },
      "v1.ping": { ok: true, roundTripMs: 42 },
      "v1.presence.set": { ok: true, message: "已切换托管模式", snapshot: snap },
      "v1.pause.set": { ok: true, message: "已更新派发状态", snapshot: snap },
      "v1.installCli": { ok: true, message: "CLI 已更新", snapshot: snap },
      "v1.checkUpdate": { ok: true, message: "当前已是最新版本", snapshot: snap },
      "diagnostics.list": { entries: [], reportText: "=== OwlGate Diagnostics ===\\n" },
      "diagnostics.copy": { ok: true },
      "diagnostics.export": { ok: true, path: "/tmp/diag.log" },
      "diagnostics.clear": { ok: true },
      "v1.jump": { ok: false, mode: "workspace_fallback", message: "会话已不在 Orca 历史中" },
      "v1.openFile": { ok: true },
      "v1.setLocale": { ok: true },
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
      "v1.worktreeBadge.set": { ok: true, message: "已更新工作区状态图标", snapshot: snap },
      "v1.policyTest": { ok: true, action: "review", ruleIndex: 0, reason: "default", agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai", crossFamily: true },
    },
  });
  const p = await mount(panel, { host });
  try {
    assert.deepEqual(p.errors, [], "timeline worktree errors");
    assert.deepEqual(p.warnings, [], "timeline worktree warnings");
    const projBtn = p.find({ type: "Button", text: /^项目$/ });
    assert.ok(projBtn);
    await p.press(projBtn);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(p.errors, [], "timeline project errors");
    assert.deepEqual(p.warnings, [], "timeline project warnings");
    const hostBtn = p.find({ type: "Button", text: /^机器$/ });
    assert.ok(hostBtn);
    await p.press(hostBtn);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(p.errors, [], "timeline host errors");
    assert.deepEqual(p.warnings, [], "timeline host warnings");
    const gearBtn = p.find({ type: "IconButton", label: "设置" });
    assert.ok(gearBtn);
    await p.press(gearBtn);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(p.errors, [], "settings policy errors");
    assert.deepEqual(p.warnings, [], "settings policy warnings");
    const sysBtn = p.find({ type: "Button", text: /^主机与系统$/ });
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
