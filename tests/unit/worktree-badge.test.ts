import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildWorkerStartArgs } from "../../src/adapters/orca-cli/receipt.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { dispatchCli } from "../../src/apps/cli/dispatch.js";
import type { CommitStatusInput, ForgePort } from "../../src/ports/forge.js";
import {
  acquireWorktreeBadge, leaseKeyForWorktree, loadWorktreeBadgeConfig, reconcileWorktreeBadges,
  refreshActiveWorktreeBadgesForStyle, saveWorktreeBadgeConfig, settleWorktreeBadge,
} from "../../src/apps/cli/worktree-badge-service.js";
import {
  applyWorktreeBadgePrefix, computeRestoredWorktreeDisplay, formatWorkerTerminalTitle,
  formatWorktreeBadgePrefix, parseWorktreeBadgeConfig, stripManagedWorktreeBadgePrefix,
  type WorktreeBadgeLease,
} from "../../src/kernel/worktree-badge.js";
import type { OrcaPort, OrcaWorktreeDisplayInfo, OrcaWorktreeDisplayUpdateRequest } from "../../src/ports/orca.js";
import type { CaseRecord } from "../../src/ports/store.js";

function makeCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  const now = new Date().toISOString();
  return {
    caseId: "rev-1",
    role: "reviewer",
    kind: "review",
    repo: "owner/repo",
    branch: "feat/live",
    worktreePath: "/repo/wt-a",
    status: "running",
    round: 1,
    baseSha: "aaa1111",
    lastReviewedSha: null,
    planPath: null,
    planHash: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createFakeWorktreeOrca(initial: Record<string, OrcaWorktreeDisplayInfo>) {
  const state = new Map<string, OrcaWorktreeDisplayInfo>();
  for (const info of Object.values(initial)) state.set(info.path, { ...info });
  const setCalls: OrcaWorktreeDisplayUpdateRequest[] = [];
  const renameCalls: Array<{ readonly terminal: string; readonly title: string }> = [];

  const findBySelector = (selector: string, cwd?: string): OrcaWorktreeDisplayInfo | null => {
    if (selector === "current" && cwd) return state.get(cwd) ?? null;
    const rawId = selector.startsWith("id:") ? selector.slice(3) : selector;
    const rawPath = selector.startsWith("path:") ? selector.slice(5) : null;
    for (const info of state.values()) {
      if (info.id === rawId || (rawPath && info.path === rawPath)) return info;
    }
    return cwd ? (state.get(cwd) ?? null) : null;
  };

  const orca: OrcaPort = {
    version: async () => "1.4.301",
    listInstalledAgents: async () => [],
    listModels: async () => [],
    listAgents: async () => [],
    workerStart: async () => ({ status: "ready", recoverableStartUnknown: false, notes: [] }),
    workerRead: async () => ({ ok: true, dispatchId: "d1", attention: [] }),
    sendMessage: async () => ({ ok: true }),
    readInbox: async () => [],
    showTerminal: async () => null,
    closeTerminal: async (handle) => ({ ok: true, handle }),
    renameTerminal: async (terminal, title) => {
      renameCalls.push({ terminal, title });
      return true;
    },
    getWorktreeInfo: async (worktree, cwd) => {
      const found = findBySelector(worktree, cwd);
      return found ? { ...found } : null;
    },
    setWorktreeDisplay: async (req) => {
      setCalls.push(req);
      const found = findBySelector(req.worktree, req.cwd);
      if (!found) return false;
      const next: OrcaWorktreeDisplayInfo = {
        ...found,
        ...(req.displayName !== undefined
          ? req.displayName === ""
            ? { displayName: found.path.split("/").pop() ?? found.displayName, displayNameMode: "auto" as const }
            : { displayName: req.displayName, displayNameMode: "fixed" as const }
          : {}),
        ...(req.unread !== undefined ? { isUnread: req.unread } : {}),
      };
      state.set(found.path, next);
      return true;
    },
  };

  return { orca, state, setCalls, renameCalls };
}

describe("worktree badge kernel & lease lifecycle", () => {
  it("formats prefixes across emoji, minimal, and text styles and strips idempotently", () => {
    expect(formatWorktreeBadgePrefix("plan", "emoji")).toBe("💡");
    expect(formatWorktreeBadgePrefix("review", "emoji", 2)).toBe("🔦");
    expect(formatWorktreeBadgePrefix("decide", "emoji")).toBe("🧭");
    expect(formatWorktreeBadgePrefix("arbitrate", "emoji")).toBe("🧭");
    expect(formatWorktreeBadgePrefix("human", "emoji")).toBe("❗");

    expect(formatWorktreeBadgePrefix("plan", "minimal")).toBe("◇");
    expect(formatWorktreeBadgePrefix("review", "minimal")).toBe("◎");
    expect(formatWorktreeBadgePrefix("arbitrate", "minimal")).toBe("◈");
    expect(formatWorktreeBadgePrefix("human", "minimal")).toBe("❗");

    expect(formatWorktreeBadgePrefix("plan", "text", 1)).toBe("[方案]");
    expect(formatWorktreeBadgePrefix("plan", "text", 2)).toBe("[方案R2]");
    expect(formatWorktreeBadgePrefix("review", "text", 3)).toBe("[审R3]");
    expect(formatWorktreeBadgePrefix("decide", "text")).toBe("[决策]");
    expect(formatWorktreeBadgePrefix("arbitrate", "text")).toBe("[仲裁]");
    expect(formatWorktreeBadgePrefix("human", "text")).toBe("[人工]");

    expect(stripManagedWorktreeBadgePrefix("💡 Feat live")).toBe("Feat live");
    expect(stripManagedWorktreeBadgePrefix("🔦 💡 [审R2] ◎ Feat live")).toBe("Feat live");
    expect(applyWorktreeBadgePrefix("💡 Feat live", "review", "emoji", 2)).toBe("🔦 Feat live");
    expect(parseWorktreeBadgeConfig(null)).toEqual({ enabled: true, style: "emoji" });
    expect(parseWorktreeBadgeConfig("{bad json")).toEqual({ enabled: true, style: "emoji" });

    expect(formatWorkerTerminalTitle("plan", 1)).toBe("OwlGate · 方案中");
    expect(formatWorkerTerminalTitle("plan", 2)).toBe("OwlGate · 方案中 R2");
    expect(formatWorkerTerminalTitle("review", 2)).toBe("OwlGate · 审核中 R2");
    expect(formatWorkerTerminalTitle("review", 1, "block")).toBe("OwlGate · 审核拦截 R1");
    expect(formatWorkerTerminalTitle("review", 1, "human")).toBe("OwlGate · 需人工");
    expect(formatWorkerTerminalTitle("decide", 1)).toBe("OwlGate · 决策中");
    expect(formatWorkerTerminalTitle("arbitrate", 1)).toBe("OwlGate · 仲裁中");
  });

  it("restores auto/fixed display names and preserves manual user renames", () => {
    const autoLease: WorktreeBadgeLease = {
      worktreePath: "/repo/wt-a",
      worktreeId: "repo::/repo/wt-a",
      caseId: "rev-1",
      stage: "review",
      round: 1,
      originalDisplayName: "feat-auto",
      originalDisplayNameMode: "auto",
      decoratedDisplayName: "🔦 feat-auto",
      markedUnread: false,
      updatedAt: "2026-12-09T00:00:00.000Z",
      expiresAt: "2026-12-09T01:00:00.000Z",
    };
    expect(computeRestoredWorktreeDisplay("🔦 feat-auto", autoLease)).toEqual({ action: "restore_auto", displayName: "" });

    const fixedLease: WorktreeBadgeLease = {
      ...autoLease,
      originalDisplayName: "My Custom Name",
      originalDisplayNameMode: "fixed",
      decoratedDisplayName: "🔦 My Custom Name",
    };
    expect(computeRestoredWorktreeDisplay("🔦 My Custom Name", fixedLease)).toEqual({
      action: "restore_fixed",
      displayName: "My Custom Name",
    });
    // User manually renamed while keeping prefix -> strip prefix only, keep user's new text
    expect(computeRestoredWorktreeDisplay("🔦 Renamed By User", fixedLease)).toEqual({
      action: "restore_fixed",
      displayName: "Renamed By User",
    });
    // User manually replaced whole name without prefix -> noop
    expect(computeRestoredWorktreeDisplay("Brand New Name", fixedLease)).toEqual({ action: "noop" });
  });

  it("escapes LIKE wildcards ('_' and '%') in SqliteV1Store.listSettingsByPrefix", () => {
    const store = new SqliteV1Store(":memory:");
    try {
      store.setSetting("worktree_badge_lease:/repo/a_b%c", "v1");
      store.setSetting("worktree_badge_lease:/repo/axbZZc", "v2");
      store.setSetting("other_key", "v3");

      const exactPrefix = store.listSettingsByPrefix("worktree_badge_lease:/repo/a_b%c");
      expect(exactPrefix).toEqual([{ key: "worktree_badge_lease:/repo/a_b%c", value: "v1" }]);

      store.deleteSetting("worktree_badge_lease:/repo/a_b%c");
      expect(store.getSetting("worktree_badge_lease:/repo/a_b%c")).toBeNull();
      expect(store.getSetting("worktree_badge_lease:/repo/axbZZc")).toBe("v2");
    } finally {
      store.close();
    }
  });

  it("keeps per-worktree lease rows isolated when two worktrees interleave acquire and settle", async () => {
    const store = new SqliteV1Store(":memory:");
    const { orca, state, setCalls } = createFakeWorktreeOrca({
      a: { id: "r1::/repo/wt-a", path: "/repo/wt-a", displayName: "Branch A", displayNameMode: "auto" },
      b: { id: "r1::/repo/wt-b", path: "/repo/wt-b", displayName: "Custom B", displayNameMode: "fixed" },
    });
    try {
      const t0 = Date.parse("2026-12-09T10:00:00.000Z");
      store.upsertCase(makeCase({ caseId: "plan-a", role: "oracle", kind: "plan", worktreePath: "/repo/wt-a", status: "running" }));
      store.upsertCase(makeCase({ caseId: "rev-b", role: "reviewer", kind: "review", worktreePath: "/repo/wt-b", status: "running", round: 2 }));

      // Interleave: acquire A -> acquire B -> settle A -> settle B
      await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-a", worktreePath: "/repo/wt-a", caseId: "plan-a", stage: "plan", round: 1, nowMs: t0 });
      await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-b", worktreePath: "/repo/wt-b", caseId: "rev-b", stage: "review", round: 2, nowMs: t0 + 1000 });

      expect(state.get("/repo/wt-a")?.displayName).toBe("💡 Branch A");
      expect(state.get("/repo/wt-b")?.displayName).toBe("🔦 Custom B");
      // Always uses stable id: selector, never name:
      expect(setCalls.every((c) => c.worktree.startsWith("id:"))).toBe(true);

      // Both per-worktree lease rows coexist independently
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).not.toBeNull();
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-b"))).not.toBeNull();

      // Transition B from review -> arbitrate preserves original "Custom B"
      store.upsertCase(makeCase({ caseId: "arb-b", role: "oracle", kind: "arbitrate", worktreePath: "/repo/wt-b", status: "running" }));
      await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-b", worktreePath: "/repo/wt-b", caseId: "arb-b", stage: "arbitrate", round: 1, nowMs: t0 + 2000 });
      expect(state.get("/repo/wt-b")?.displayName).toBe("🧭 Custom B");

      // Settle A (auto mode -> restored with "")
      store.upsertCase(makeCase({ caseId: "plan-a", role: "oracle", kind: "plan", worktreePath: "/repo/wt-a", status: "approve" }));
      await settleWorktreeBadge(store, orca, { repoRoot: "/repo/wt-a", worktreePath: "/repo/wt-a", caseId: "plan-a", outcome: "clear" });
      expect(state.get("/repo/wt-a")?.displayNameMode).toBe("auto");
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).toBeNull();
      // B's lease is completely unaffected
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-b"))).not.toBeNull();
      expect(state.get("/repo/wt-b")?.displayName).toBe("🧭 Custom B");

      // Settle B -> human (sets ❗ and unread=true), then clear -> restores "Custom B" and unread=false
      store.upsertCase(makeCase({ caseId: "rev-b", role: "reviewer", kind: "review", worktreePath: "/repo/wt-b", status: "human" }));
      await settleWorktreeBadge(store, orca, { repoRoot: "/repo/wt-b", worktreePath: "/repo/wt-b", caseId: "rev-b", outcome: "human", round: 2, nowMs: t0 + 3000 });
      expect(state.get("/repo/wt-b")?.displayName).toBe("❗ Custom B");
      expect(state.get("/repo/wt-b")?.isUnread).toBe(true);

      await settleWorktreeBadge(store, orca, { repoRoot: "/repo/wt-b", worktreePath: "/repo/wt-b", caseId: "rev-b", outcome: "clear" });
      expect(state.get("/repo/wt-b")?.displayName).toBe("Custom B");
      expect(state.get("/repo/wt-b")?.isUnread).toBe(false);
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-b"))).toBeNull();
    } finally {
      store.close();
    }
  });

  it("reconciles expired crash leases, respects 10s grace window, and skips deleting concurrently rewritten rows", async () => {
    const store = new SqliteV1Store(":memory:");
    const { orca, state } = createFakeWorktreeOrca({
      a: { id: "r1::/repo/wt-a", path: "/repo/wt-a", displayName: "Alpha", displayNameMode: "fixed" },
    });
    try {
      const t0 = Date.parse("2026-12-09T10:00:00.000Z");
      store.upsertCase(makeCase({ caseId: "rev-1", worktreePath: "/repo/wt-a", status: "running" }));
      await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-a", worktreePath: "/repo/wt-a", caseId: "rev-1", stage: "review", round: 1, timeoutMinutes: 15, nowMs: t0 });
      expect(state.get("/repo/wt-a")?.displayName).toBe("🔦 Alpha");

      // Case transitions to pass, but within 10s grace window reconcile skips it
      store.upsertCase(makeCase({ caseId: "rev-1", worktreePath: "/repo/wt-a", status: "pass" }));
      expect(await reconcileWorktreeBadges(store, orca, { nowMs: t0 + 5_000 })).toBe(0);
      expect(state.get("/repo/wt-a")?.displayName).toBe("🔦 Alpha");

      // After grace window, reconcile restores and removes the lease
      expect(await reconcileWorktreeBadges(store, orca, { nowMs: t0 + 15_000 })).toBe(1);
      expect(state.get("/repo/wt-a")?.displayName).toBe("Alpha");
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).toBeNull();

      // Re-read guard ([P10]): if owner rewrites row mid-reconcile, reconciler does NOT delete the new lease
      store.upsertCase(makeCase({ caseId: "rev-2", worktreePath: "/repo/wt-a", status: "running" }));
      await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-a", worktreePath: "/repo/wt-a", caseId: "rev-2", stage: "review", round: 1, timeoutMinutes: 15, nowMs: t0 + 20_000 });
      store.upsertCase(makeCase({ caseId: "rev-2", worktreePath: "/repo/wt-a", status: "block" }));
      const racingOrca: OrcaPort = {
        ...orca,
        getWorktreeInfo: async (wt, cwd) => {
          // Simulate concurrent owner rewriting lease row while reconciler awaits Orca
          store.setSetting(leaseKeyForWorktree("/repo/wt-a"), JSON.stringify({
            worktreePath: "/repo/wt-a", worktreeId: "r1::/repo/wt-a", caseId: "arb-2", stage: "arbitrate",
            round: 1, originalDisplayName: "Alpha", originalDisplayNameMode: "fixed", decoratedDisplayName: "🧭 Alpha",
            markedUnread: false, updatedAt: new Date(t0 + 40_000).toISOString(), expiresAt: new Date(t0 + 999_000).toISOString(),
          }));
          return orca.getWorktreeInfo!(wt, cwd);
        },
      };
      expect(await reconcileWorktreeBadges(store, racingOrca, { nowMs: t0 + 35_000 })).toBe(0);
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).toContain("arb-2");
    } finally {
      store.close();
    }
  });

  it("supports style refresh, owlgate badge CLI subcommands, and --task-title in buildWorkerStartArgs", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-badge-cli-"));
    const dbPath = join(tmpDir, "v1.sqlite");
    try {
      const { orca, state } = createFakeWorktreeOrca({
        a: { id: "r1::/repo/wt-a", path: "/repo/wt-a", displayName: "Alpha", displayNameMode: "fixed" },
      });
      const store = new SqliteV1Store(dbPath);
      store.upsertCase(makeCase({ caseId: "rev-1", worktreePath: "/repo/wt-a", status: "running", round: 2 }));
      await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-a", worktreePath: "/repo/wt-a", caseId: "rev-1", stage: "review", round: 2 });
      expect(state.get("/repo/wt-a")?.displayName).toBe("🔦 Alpha");

      expect(await refreshActiveWorktreeBadgesForStyle(store, orca, "text")).toBe(1);
      expect(state.get("/repo/wt-a")?.displayName).toBe("[审R2] Alpha");
      expect(saveWorktreeBadgeConfig(store, { style: "minimal" })).toEqual({ enabled: true, style: "minimal" });
      expect(loadWorktreeBadgeConfig(store)).toEqual({ enabled: true, style: "minimal" });
      store.close();

      // CLI dispatch: status, off (force-clears active lease), style, set, invalid
      const st1 = await dispatchCli(["badge", "status", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(st1.exitCode).toBe(0);
      expect(st1.output.data).toMatchObject({ enabled: true, style: "minimal", activeLeases: 1 });

      const offRes = await dispatchCli(["badge", "off", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(offRes.exitCode).toBe(0);
      expect(offRes.output.data).toMatchObject({ enabled: false, activeLeases: 0, cleared: 1 });
      expect(state.get("/repo/wt-a")?.displayName).toBe("Alpha");

      const setRes = await dispatchCli(["badge", "set", "--enabled", "on", "--style", "emoji", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(setRes.exitCode).toBe(0);
      expect(setRes.output.data).toMatchObject({ enabled: true, style: "emoji" });

      const badStyle = await dispatchCli(["badge", "style", "nope", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(badStyle.exitCode).toBe(2);

      // buildWorkerStartArgs includes --task-title when provided
      const args = buildWorkerStartArgs({
        specPath: "/tmp/spec.md",
        agent: "claude",
        taskTitle: "OwlGate · 审核中 R2",
      });
      expect(args).toContain("--task-title");
      expect(args[args.indexOf("--task-title") + 1]).toBe("OwlGate · 审核中 R2");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("wires review lifecycle: pending forge status, badge acquire/settle, worker taskTitle + renameTerminal, and failure final status", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-review-badge-"));
    const dbPath = join(tmpDir, "v1.sqlite");
    const stateDir = join(tmpDir, "state");
    const repoDir = join(tmpDir, "repo");
    try {
      execFileSync("git", ["init", "-b", "main", repoDir], { stdio: "ignore" });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@owlgate.local"], { cwd: repoDir, stdio: "ignore" });
      writeFileSync(join(repoDir, "a.ts"), "export const a = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["checkout", "-b", "feat/badge"], { cwd: repoDir, stdio: "ignore" });
      writeFileSync(join(repoDir, "a.ts"), "export const a = 2;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "feat: change a"], { cwd: repoDir, stdio: "ignore" });
      const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, encoding: "utf8" }).trim();

      const forgeWrites: CommitStatusInput[] = [];
      const forge: ForgePort = {
        kind: "github",
        setCommitStatus: async (input) => {
          forgeWrites.push(input);
          return { ok: true };
        },
        getCommitStatus: async () => null,
        requireStatus: async () => ({ configured: false, manualSteps: [] }),
        getPullRequest: async () => null,
      };

      const { orca: baseOrca, state, renameCalls } = createFakeWorktreeOrca({
        repo: { id: "r1::" + repoDir, path: repoDir, displayName: "Feat badge", displayNameMode: "fixed" },
      });
      const startTaskTitles: Array<string | undefined> = [];
      let mode: "block" | "dispatch_fail" = "block";
      const orca: OrcaPort = {
        ...baseOrca,
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }, { id: "claude", name: "Claude" }],
        listModels: async (agent) => agent === "codex"
          ? [{ agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high"] }]
          : [{ agent: "claude", model: "claude-opus-5-5", family: "anthropic", efforts: ["high"] }],
        workerStart: async (req) => {
          startTaskTitles.push(req.taskTitle);
          if (mode === "dispatch_fail") {
            return { status: "failed", recoverableStartUnknown: false, errorMessage: "boom", notes: [] };
          }
          // While running, badge must already be set to 🔦 Feat badge
          expect(state.get(repoDir)?.displayName).toBe("🔦 Feat badge");
          const spec = readFileSync(req.specPath, "utf8");
          const m = /conclusion\.json/.test(spec) ? spec.match(/(\/[^\s`"]+conclusion\.json)/) : null;
          if (m?.[1]) {
            writeFileSync(m[1], JSON.stringify({
              verdict: "BLOCK",
              head_sha: headSha,
              summary: "Need fix",
              findings: [{ id: "F1", severity: "blocker", file: "a.ts", line: 1, claim: "bad value", evidence: "a.ts:1 changed to 2", repro: null, acceptance_criteria: "fix it", prior_id: null }],
              resolved_prior_ids: [],
            }), "utf8");
          }
          return { status: "ready", recoverableStartUnknown: false, runId: "run-1", taskId: "task-1", dispatchId: "disp-1", terminal: "term-rev-1", notes: [] };
        },
        workerRead: async () => ({ ok: true, dispatchId: "disp-1", workerState: "completed", outcome: "succeeded", attention: [] }),
      };

      // 1. BLOCK flow: emits pending -> failure, acquires 🔦 then restores "Feat badge", names & renames terminal
      const blockRes = await dispatchCli(["review", "--json"], {
        cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1,
        env: { ...process.env, ORCA_TERMINAL_HANDLE: "term-caller" },
      });
      expect(blockRes.exitCode).toBe(1);
      expect(startTaskTitles).toEqual(["OwlGate · 审核中 R1"]);
      expect(renameCalls).toEqual([
        { terminal: "term-rev-1", title: "OwlGate · 审核中 R1" },
        { terminal: "term-rev-1", title: "OwlGate · 审核拦截 R1" },
      ]);
      expect(state.get(repoDir)?.displayName).toBe("Feat badge");
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "failure"]);

      // 2. dispatch_failed flow: clears badge and overwrites pending with failure so GitHub doesn't stay stuck
      forgeWrites.length = 0;
      mode = "dispatch_fail";
      const failRes = await dispatchCli(["review", "--force", "--json"], {
        cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1,
        env: { ...process.env, ORCA_TERMINAL_HANDLE: "term-caller" },
      });
      expect(failRes.exitCode).toBe(10);
      expect(state.get(repoDir)?.displayName).toBe("Feat badge");
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "failure"]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
