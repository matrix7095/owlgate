import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { GitLabForgePort } from "../../src/adapters/forge/status-port.js";
import { buildWorkerStartArgs } from "../../src/adapters/orca-cli/receipt.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { dispatchCli } from "../../src/apps/cli/dispatch.js";
import type { CommitStatusInput, ForgePort } from "../../src/ports/forge.js";
import {
  acquireWorktreeBadge, leaseKeyForWorktree, loadWorktreeBadgeConfig, reconcileWorktreeBadges,
  refreshActiveWorktreeBadgesForStyle, saveWorktreeBadgeConfig, settleWorktreeBadge,
} from "../../src/apps/cli/worktree-badge-service.js";
import {
  applyWorktreeBadgePrefix, computeRestoredWorktreeDisplay, extractUserBaselineFromCurrent,
  formatWorkerTerminalTitle, formatWorktreeBadgePrefix, parseWorktreeBadgeConfig,
  stripManagedWorktreeBadgePrefix, type WorktreeBadgeLease,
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

function extractConclusionPath(specPath: string): string {
  const text = readFileSync(specPath, "utf8");
  const m = /conclusion_path:\s*`([^`]+)`/.exec(text);
  if (!m?.[1]) throw new Error(`conclusion_path missing in spec: ${specPath}`);
  return m[1];
}

function normTestPath(p: string): string {
  return p.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

function createFakeWorktreeOrca(initial: Record<string, OrcaWorktreeDisplayInfo>) {
  const state = new Map<string, OrcaWorktreeDisplayInfo>();
  for (const info of Object.values(initial)) state.set(info.path, { ...info });
  const setCalls: OrcaWorktreeDisplayUpdateRequest[] = [];
  const renameCalls: Array<{ readonly terminal: string; readonly title: string }> = [];

  const findByPath = (targetPath: string): OrcaWorktreeDisplayInfo | null => {
    const exact = state.get(targetPath);
    if (exact) return exact;
    const targetNorm = normTestPath(targetPath);
    for (const info of state.values()) {
      if (normTestPath(info.path) === targetNorm) return info;
    }
    return null;
  };

  const findBySelector = (selector: string, cwd?: string): OrcaWorktreeDisplayInfo | null => {
    if (selector === "current" && cwd) return findByPath(cwd);
    const rawId = selector.startsWith("id:") ? selector.slice(3) : selector;
    const rawPath = selector.startsWith("path:") ? selector.slice(5) : null;
    for (const info of state.values()) {
      if (info.id === rawId || (rawPath && normTestPath(info.path) === normTestPath(rawPath))) return info;
    }
    return cwd ? findByPath(cwd) : null;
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
            ? { displayName: found.path.split(/[\\/]/).pop() ?? found.displayName, displayNameMode: "auto" as const }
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

    expect(formatWorktreeBadgePrefix("plan", "text", 1)).toBe("[Plan]");
    expect(formatWorktreeBadgePrefix("plan", "text", 2)).toBe("[Plan R2]");
    expect(formatWorktreeBadgePrefix("review", "text", 3)).toBe("[Rev R3]");
    expect(formatWorktreeBadgePrefix("decide", "text")).toBe("[Decide]");
    expect(formatWorktreeBadgePrefix("arbitrate", "text")).toBe("[Arb]");
    expect(formatWorktreeBadgePrefix("human", "text")).toBe("[Human]");

    expect(stripManagedWorktreeBadgePrefix("💡 Feat live")).toBe("Feat live");
    expect(stripManagedWorktreeBadgePrefix("🔦 💡 [审R2] [Rev R2] ◎ Feat live")).toBe("Feat live");
    expect(stripManagedWorktreeBadgePrefix("[方案] [Plan] [决策] [人工] Alpha")).toBe("Alpha");
    expect(applyWorktreeBadgePrefix("💡 Feat live", "review", "emoji", 2)).toBe("🔦 Feat live");
    expect(parseWorktreeBadgeConfig(null)).toEqual({ enabled: true, style: "emoji" });
    expect(parseWorktreeBadgeConfig("{bad json")).toEqual({ enabled: true, style: "emoji" });

    expect(formatWorkerTerminalTitle("plan", 1)).toBe("OwlGate · Plan");
    expect(formatWorkerTerminalTitle("plan", 2)).toBe("OwlGate · Plan R2");
    expect(formatWorkerTerminalTitle("review", 2)).toBe("OwlGate · Reviewing R2");
    expect(formatWorkerTerminalTitle("review", 1, "block")).toBe("OwlGate · Review blocked R1");
    expect(formatWorkerTerminalTitle("review", 1, "human")).toBe("OwlGate · Human");
    expect(formatWorkerTerminalTitle("decide", 1)).toBe("OwlGate · Deciding");
    expect(formatWorkerTerminalTitle("arbitrate", 1)).toBe("OwlGate · Arbitrating");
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
      expect(state.get("/repo/wt-a")?.displayName).toBe("[Rev R2] Alpha");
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
        taskTitle: "OwlGate · Reviewing R2",
      });
      expect(args).toContain("--task-title");
      expect(args[args.indexOf("--task-title") + 1]).toBe("OwlGate · Reviewing R2");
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
          writeFileSync(extractConclusionPath(req.specPath), JSON.stringify({
            verdict: "BLOCK",
            head_sha: headSha,
            summary: "Need fix",
            findings: [{ id: "F1", severity: "blocker", file: "a.ts", line: 1, claim: "bad value", evidence: "a.ts:1 changed to 2", repro: null, acceptance_criteria: "fix it", prior_id: null }],
            resolved_prior_ids: [],
          }), "utf8");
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
      expect(startTaskTitles).toEqual(["OwlGate · Reviewing R1"]);
      expect(renameCalls).toEqual([
        { terminal: "term-rev-1", title: "OwlGate · Reviewing R1" },
        { terminal: "term-rev-1", title: "OwlGate · Review blocked R1" },
      ]);
      expect(state.get(repoDir)?.displayName).toBe("Feat badge");
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "failure"]);

      // 2. dispatch_failed flow: clears badge and overwrites pending with error so GitHub doesn't stay stuck
      forgeWrites.length = 0;
      mode = "dispatch_fail";
      const failRes = await dispatchCli(["review", "--force", "--json"], {
        cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1,
        env: { ...process.env, ORCA_TERMINAL_HANDLE: "term-caller" },
      });
      expect(failRes.exitCode).toBe(10);
      expect(state.get(repoDir)?.displayName).toBe("Feat badge");
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "error"]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("[F1] retains lease on failed Orca read/write during settle, reconcile, and badge off, then recovers on retry", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-badge-f1-"));
    const dbPath = join(tmpDir, "v1.sqlite");
    try {
      const { orca: baseOrca, state } = createFakeWorktreeOrca({
        a: { id: "r1::/repo/wt-a", path: "/repo/wt-a", displayName: "Alpha", displayNameMode: "fixed" },
      });
      let failGet = false;
      let failSet = false;
      const flakyOrca: OrcaPort = {
        ...baseOrca,
        getWorktreeInfo: async (wt, cwd) => (failGet ? null : baseOrca.getWorktreeInfo!(wt, cwd)),
        setWorktreeDisplay: async (req) => (failSet ? false : baseOrca.setWorktreeDisplay!(req)),
      };

      const t0 = Date.parse("2026-12-09T10:00:00.000Z");
      const store = new SqliteV1Store(dbPath);
      store.upsertCase(makeCase({ caseId: "rev-f1", worktreePath: "/repo/wt-a", status: "running" }));
      await acquireWorktreeBadge(store, flakyOrca, { repoRoot: "/repo/wt-a", worktreePath: "/repo/wt-a", caseId: "rev-f1", stage: "review", round: 1, nowMs: t0 });
      expect(state.get("/repo/wt-a")?.displayName).toBe("🔦 Alpha");
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).not.toBeNull();

      // Failed getWorktreeInfo during settle retains lease
      store.upsertCase(makeCase({ caseId: "rev-f1", worktreePath: "/repo/wt-a", status: "pass" }));
      failGet = true;
      await settleWorktreeBadge(store, flakyOrca, { repoRoot: "/repo/wt-a", worktreePath: "/repo/wt-a", caseId: "rev-f1", outcome: "clear" });
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).not.toBeNull();
      expect(state.get("/repo/wt-a")?.displayName).toBe("🔦 Alpha");

      // Failed setWorktreeDisplay during settle retains lease
      failGet = false;
      failSet = true;
      await settleWorktreeBadge(store, flakyOrca, { repoRoot: "/repo/wt-a", worktreePath: "/repo/wt-a", caseId: "rev-f1", outcome: "clear" });
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).not.toBeNull();
      expect(state.get("/repo/wt-a")?.displayName).toBe("🔦 Alpha");

      // Failed reconcile (write or read) returns 0 and retains lease
      expect(await reconcileWorktreeBadges(store, flakyOrca, { nowMs: t0 + 30_000 })).toBe(0);
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).not.toBeNull();
      failSet = false;
      failGet = true;
      expect(await reconcileWorktreeBadges(store, flakyOrca, { nowMs: t0 + 30_000 })).toBe(0);
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).not.toBeNull();
      store.close();

      // Failed `badge off` and `badge set --enabled off` report cleared=0 and retain lease
      failGet = false;
      failSet = true;
      const offFail = await dispatchCli(["badge", "off", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca: flakyOrca });
      expect(offFail.exitCode).toBe(0);
      expect(offFail.output.data).toMatchObject({ enabled: false, cleared: 0, activeLeases: 1 });

      const setOffFail = await dispatchCli(["badge", "set", "--enabled", "off", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca: flakyOrca });
      expect(setOffFail.exitCode).toBe(0);
      expect(setOffFail.output.data).toMatchObject({ enabled: false, cleared: 0, activeLeases: 1 });

      // Once Orca recovers, reconcile restores exact original displayName + mode and deletes lease
      failSet = false;
      const store2 = new SqliteV1Store(dbPath);
      try {
        expect(await reconcileWorktreeBadges(store2, flakyOrca, { nowMs: t0 + 30_000 })).toBe(1);
        expect(state.get("/repo/wt-a")?.displayName).toBe("Alpha");
        expect(state.get("/repo/wt-a")?.displayNameMode).toBe("fixed");
        expect(store2.getSetting(leaseKeyForWorktree("/repo/wt-a"))).toBeNull();
      } finally {
        store2.close();
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("[F2] preserves user-owned badge-like prefixes and manual renames across style refresh, stage transitions, settle, off, and expiry", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-badge-f2-"));
    const dbPath = join(tmpDir, "v1.sqlite");
    try {
      const { orca, state } = createFakeWorktreeOrca({
        ideas: { id: "r1::/repo/wt-ideas", path: "/repo/wt-ideas", displayName: "💡 Ideas", displayNameMode: "fixed" },
        autoWt: { id: "r1::/repo/wt-auto", path: "/repo/wt-auto", displayName: "wt-auto", displayNameMode: "auto" },
        fixedWt: { id: "r1::/repo/wt-fixed", path: "/repo/wt-fixed", displayName: "Alpha", displayNameMode: "fixed" },
      });
      const t0 = Date.parse("2026-12-09T10:00:00.000Z");

      // (a) Fixed title starting with 💡 with no prior lease
      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase(makeCase({ caseId: "rev-ideas", worktreePath: "/repo/wt-ideas", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-ideas", worktreePath: "/repo/wt-ideas", caseId: "rev-ideas", stage: "review", round: 1, nowMs: t0 });
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("🔦 💡 Ideas");

        await refreshActiveWorktreeBadgesForStyle(store, orca, "minimal", { nowMs: t0 + 500 });
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("◎ 💡 Ideas");

        // Normal settle restores exact "💡 Ideas" (fixed)
        store.upsertCase(makeCase({ caseId: "rev-ideas", worktreePath: "/repo/wt-ideas", status: "pass" }));
        await settleWorktreeBadge(store, orca, { repoRoot: "/repo/wt-ideas", worktreePath: "/repo/wt-ideas", caseId: "rev-ideas", outcome: "clear" });
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("💡 Ideas");
        expect(state.get("/repo/wt-ideas")?.displayNameMode).toBe("fixed");

        // Re-acquire and verify expiry reconcile also restores exact "💡 Ideas" (fixed)
        store.upsertCase(makeCase({ caseId: "rev-ideas-2", worktreePath: "/repo/wt-ideas", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-ideas", worktreePath: "/repo/wt-ideas", caseId: "rev-ideas-2", stage: "plan", round: 1, nowMs: t0 + 1000 });
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("💡 💡 Ideas");
        store.upsertCase(makeCase({ caseId: "rev-ideas-2", worktreePath: "/repo/wt-ideas", status: "approve" }));
        expect(await reconcileWorktreeBadges(store, orca, { nowMs: t0 + 30_000 })).toBe(1);
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("💡 Ideas");
        expect(state.get("/repo/wt-ideas")?.displayNameMode).toBe("fixed");

        // (b) Initially auto worktree manually renamed before style refresh + stage transition
        store.upsertCase(makeCase({ caseId: "rev-auto", worktreePath: "/repo/wt-auto", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-auto", worktreePath: "/repo/wt-auto", caseId: "rev-auto", stage: "review", round: 1, nowMs: t0 });
        expect(state.get("/repo/wt-auto")?.displayName).toBe("🔦 wt-auto");
        // User renames to "🔦 BetaAuto"
        state.set("/repo/wt-auto", { ...state.get("/repo/wt-auto")!, displayName: "🔦 BetaAuto", displayNameMode: "fixed" });
        await refreshActiveWorktreeBadgesForStyle(store, orca, "text", { nowMs: t0 + 500 });
        expect(state.get("/repo/wt-auto")?.displayName).toBe("[Rev R1] BetaAuto");
        // Stage transition to arbitrate preserves BetaAuto
        saveWorktreeBadgeConfig(store, { enabled: true, style: "text" });
        store.upsertCase(makeCase({ caseId: "arb-auto", role: "oracle", kind: "arbitrate", worktreePath: "/repo/wt-auto", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-auto", worktreePath: "/repo/wt-auto", caseId: "arb-auto", stage: "arbitrate", round: 1, nowMs: t0 + 2000 });
        expect(state.get("/repo/wt-auto")?.displayName).toBe("[Arb] BetaAuto");
        // Settle restores BetaAuto (fixed), never wt-auto / auto
        await settleWorktreeBadge(store, orca, { repoRoot: "/repo/wt-auto", worktreePath: "/repo/wt-auto", caseId: "arb-auto", outcome: "clear" });
        expect(state.get("/repo/wt-auto")?.displayName).toBe("BetaAuto");
        expect(state.get("/repo/wt-auto")?.displayNameMode).toBe("fixed");

        // (c) Initially fixed worktree manually renamed without prefix before style refresh + stage transition
        saveWorktreeBadgeConfig(store, { enabled: true, style: "emoji" });
        store.upsertCase(makeCase({ caseId: "rev-fixed", worktreePath: "/repo/wt-fixed", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-fixed", worktreePath: "/repo/wt-fixed", caseId: "rev-fixed", stage: "review", round: 1, nowMs: t0 });
        expect(state.get("/repo/wt-fixed")?.displayName).toBe("🔦 Alpha");
        // User renames to "BetaFixed" (dropped prefix entirely)
        state.set("/repo/wt-fixed", { ...state.get("/repo/wt-fixed")!, displayName: "BetaFixed", displayNameMode: "fixed" });
        await refreshActiveWorktreeBadgesForStyle(store, orca, "minimal", { nowMs: t0 + 500 });
        expect(state.get("/repo/wt-fixed")?.displayName).toBe("◎ BetaFixed");
        saveWorktreeBadgeConfig(store, { enabled: true, style: "minimal" });
        store.upsertCase(makeCase({ caseId: "arb-fixed", role: "oracle", kind: "arbitrate", worktreePath: "/repo/wt-fixed", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-fixed", worktreePath: "/repo/wt-fixed", caseId: "arb-fixed", stage: "arbitrate", round: 1, nowMs: t0 + 2000 });
        expect(state.get("/repo/wt-fixed")?.displayName).toBe("◈ BetaFixed");
        // Re-acquire 💡 Ideas so `badge off` also proves exact restoration
        store.upsertCase(makeCase({ caseId: "rev-ideas-3", worktreePath: "/repo/wt-ideas", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-ideas", worktreePath: "/repo/wt-ideas", caseId: "rev-ideas-3", stage: "review", round: 1, nowMs: Date.now() });
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("◎ 💡 Ideas");
      } finally {
        store.close();
      }

      // `badge off` restores BetaFixed (fixed) and 💡 Ideas (fixed), never Alpha or stripped Ideas
      const offRes = await dispatchCli(["badge", "off", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(offRes.exitCode).toBe(0);
      expect(state.get("/repo/wt-fixed")?.displayName).toBe("BetaFixed");
      expect(state.get("/repo/wt-fixed")?.displayNameMode).toBe("fixed");
      expect(state.get("/repo/wt-ideas")?.displayName).toBe("💡 Ideas");
      expect(state.get("/repo/wt-ideas")?.displayNameMode).toBe("fixed");

      // (d) Operator resets a fixed worktree title back to auto during an active lease:
      // style refresh, stage transitions (arbitrate/human), settlement, badge off, and expiry must all restore auto mode.
      expect(extractUserBaselineFromCurrent("feature/alpha", "auto", {
        worktreePath: "/repo/wt-reset", worktreeId: "r1::/repo/wt-reset", caseId: "rev-r", stage: "review", round: 1,
        originalDisplayName: "My label", originalDisplayNameMode: "fixed", decoratedDisplayName: "🔦 My label",
        appliedPrefix: "🔦 ", markedUnread: false, updatedAt: "2026-12-09T00:00:00.000Z", expiresAt: "2026-12-09T01:00:00.000Z",
      })).toEqual({ originalDisplayName: "feature/alpha", originalDisplayNameMode: "auto" });

      const resetState = createFakeWorktreeOrca({
        reset: { id: "r1::/repo/wt-reset", path: "/repo/wt-reset", displayName: "My label", displayNameMode: "fixed" },
      });
      const storeReset = new SqliteV1Store(dbPath);
      try {
        saveWorktreeBadgeConfig(storeReset, { enabled: true, style: "emoji" });
        // Sub-case 1: clear fixed title to auto -> style refresh -> normal settle restores auto mode
        storeReset.upsertCase(makeCase({ caseId: "rev-reset-1", worktreePath: "/repo/wt-reset", status: "running" }));
        await acquireWorktreeBadge(storeReset, resetState.orca, { repoRoot: "/repo/wt-reset", worktreePath: "/repo/wt-reset", caseId: "rev-reset-1", stage: "review", round: 1, nowMs: t0 });
        expect(resetState.state.get("/repo/wt-reset")?.displayName).toBe("🔦 My label");
        resetState.state.set("/repo/wt-reset", { ...resetState.state.get("/repo/wt-reset")!, displayName: "feature/alpha", displayNameMode: "auto" });
        await refreshActiveWorktreeBadgesForStyle(storeReset, resetState.orca, "minimal", { nowMs: t0 + 500 });
        expect(resetState.state.get("/repo/wt-reset")?.displayName).toBe("◎ feature/alpha");
        await settleWorktreeBadge(storeReset, resetState.orca, { repoRoot: "/repo/wt-reset", worktreePath: "/repo/wt-reset", caseId: "rev-reset-1", outcome: "clear" });
        expect(resetState.state.get("/repo/wt-reset")?.displayNameMode).toBe("auto");

        // Sub-case 2: clear fixed title to auto -> review-to-arbitration -> human handoff -> badge off restores auto mode
        resetState.state.set("/repo/wt-reset", { ...resetState.state.get("/repo/wt-reset")!, displayName: "My label", displayNameMode: "fixed" });
        storeReset.upsertCase(makeCase({ caseId: "rev-reset-2", worktreePath: "/repo/wt-reset", status: "running" }));
        await acquireWorktreeBadge(storeReset, resetState.orca, { repoRoot: "/repo/wt-reset", worktreePath: "/repo/wt-reset", caseId: "rev-reset-2", stage: "review", round: 1, nowMs: Date.now() });
        resetState.state.set("/repo/wt-reset", { ...resetState.state.get("/repo/wt-reset")!, displayName: "feature/alpha", displayNameMode: "auto" });
        storeReset.upsertCase(makeCase({ caseId: "arb-reset-2", role: "oracle", kind: "arbitrate", worktreePath: "/repo/wt-reset", status: "running" }));
        await acquireWorktreeBadge(storeReset, resetState.orca, { repoRoot: "/repo/wt-reset", worktreePath: "/repo/wt-reset", caseId: "arb-reset-2", stage: "arbitrate", round: 1, nowMs: Date.now() });
        expect(resetState.state.get("/repo/wt-reset")?.displayName).toBe("🧭 feature/alpha");
        storeReset.upsertCase(makeCase({ caseId: "rev-reset-2", worktreePath: "/repo/wt-reset", status: "human" }));
        await settleWorktreeBadge(storeReset, resetState.orca, { repoRoot: "/repo/wt-reset", worktreePath: "/repo/wt-reset", caseId: "rev-reset-2", outcome: "human", round: 1, nowMs: Date.now() });
        expect(resetState.state.get("/repo/wt-reset")?.displayName).toBe("❗ feature/alpha");
      } finally {
        storeReset.close();
      }
      const offResetRes = await dispatchCli(["badge", "off", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca: resetState.orca });
      expect(offResetRes.exitCode).toBe(0);
      expect(resetState.state.get("/repo/wt-reset")?.displayNameMode).toBe("auto");

      // Sub-case 3: clear fixed title to auto -> style refresh -> expiry reconcile restores auto mode
      const storeReset2 = new SqliteV1Store(dbPath);
      try {
        saveWorktreeBadgeConfig(storeReset2, { enabled: true, style: "emoji" });
        resetState.state.set("/repo/wt-reset", { ...resetState.state.get("/repo/wt-reset")!, displayName: "My label", displayNameMode: "fixed" });
        storeReset2.upsertCase(makeCase({ caseId: "rev-reset-3", worktreePath: "/repo/wt-reset", status: "running" }));
        await acquireWorktreeBadge(storeReset2, resetState.orca, { repoRoot: "/repo/wt-reset", worktreePath: "/repo/wt-reset", caseId: "rev-reset-3", stage: "review", round: 1, nowMs: t0 });
        resetState.state.set("/repo/wt-reset", { ...resetState.state.get("/repo/wt-reset")!, displayName: "feature/alpha", displayNameMode: "auto" });
        await refreshActiveWorktreeBadgesForStyle(storeReset2, resetState.orca, "text", { nowMs: t0 + 500 });
        expect(resetState.state.get("/repo/wt-reset")?.displayName).toBe("[Rev R1] feature/alpha");
        storeReset2.upsertCase(makeCase({ caseId: "rev-reset-3", worktreePath: "/repo/wt-reset", status: "pass" }));
        expect(await reconcileWorktreeBadges(storeReset2, resetState.orca, { nowMs: t0 + 30_000 })).toBe(1);
        expect(resetState.state.get("/repo/wt-reset")?.displayNameMode).toBe("auto");
      } finally {
        storeReset2.close();
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("[F3] reconciles expired leases via read-only owlgate status while skipping Orca calls for empty or live-only stores", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-badge-f3-"));
    const dbPath = join(tmpDir, "v1.sqlite");
    try {
      const { orca: baseOrca, state } = createFakeWorktreeOrca({
        live: { id: "r1::/repo/wt-live", path: "/repo/wt-live", displayName: "LiveWt", displayNameMode: "fixed" },
        stale: { id: "r1::/repo/wt-stale", path: "/repo/wt-stale", displayName: "StaleWt", displayNameMode: "fixed" },
      });
      const getSpy = vi.fn(baseOrca.getWorktreeInfo!);
      const setSpy = vi.fn(baseOrca.setWorktreeDisplay!);
      const orca: OrcaPort = { ...baseOrca, getWorktreeInfo: getSpy, setWorktreeDisplay: setSpy };

      // 1. Empty store: status and status --all --include-policy --compact make 0 Orca worktree calls
      const sEmpty1 = await dispatchCli(["status", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(sEmpty1.exitCode).toBe(0);
      const sEmpty2 = await dispatchCli(["status", "--all", "--include-policy", "--compact", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(sEmpty2.exitCode).toBe(0);
      expect(getSpy).not.toHaveBeenCalled();
      expect(setSpy).not.toHaveBeenCalled();

      // 2. Live lease only: status makes 0 Orca worktree calls and preserves live lease
      const nowMs = Date.now();
      const store = new SqliteV1Store(dbPath);
      store.upsertCase(makeCase({ caseId: "rev-live", worktreePath: "/repo/wt-live", status: "running" }));
      await acquireWorktreeBadge(store, baseOrca, { repoRoot: "/repo/wt-live", worktreePath: "/repo/wt-live", caseId: "rev-live", stage: "review", round: 1, nowMs });
      store.close();
      expect(state.get("/repo/wt-live")?.displayName).toBe("🔦 LiveWt");

      const sLive = await dispatchCli(["status", "--all", "--include-policy", "--compact", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(sLive.exitCode).toBe(0);
      expect(getSpy).not.toHaveBeenCalled();
      expect(setSpy).not.toHaveBeenCalled();
      expect(state.get("/repo/wt-live")?.displayName).toBe("🔦 LiveWt");

      // 3. Add expired lease: status reconciles stale lease while preserving live lease
      const store2 = new SqliteV1Store(dbPath);
      store2.upsertCase(makeCase({ caseId: "rev-stale", worktreePath: "/repo/wt-stale", status: "running" }));
      await acquireWorktreeBadge(store2, baseOrca, { repoRoot: "/repo/wt-stale", worktreePath: "/repo/wt-stale", caseId: "rev-stale", stage: "review", round: 1, nowMs: nowMs - 60_000 });
      store2.upsertCase(makeCase({ caseId: "rev-stale", worktreePath: "/repo/wt-stale", status: "pass" }));
      store2.close();
      expect(state.get("/repo/wt-stale")?.displayName).toBe("🔦 StaleWt");

      const sReconcile = await dispatchCli(["status", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(sReconcile.exitCode).toBe(0);
      expect(state.get("/repo/wt-stale")?.displayName).toBe("StaleWt");
      expect(state.get("/repo/wt-live")?.displayName).toBe("🔦 LiveWt");

      const store3 = new SqliteV1Store(dbPath);
      try {
        expect(store3.getSetting(leaseKeyForWorktree("/repo/wt-stale"))).toBeNull();
        expect(store3.getSetting(leaseKeyForWorktree("/repo/wt-live"))).not.toBeNull();
      } finally {
        store3.close();
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("[F4] emits honest final commit status on every exit path, retries final write even if pending failed, and maps error->failed on GitLab", async () => {
    // 1. GitLabForgePort maps "error" -> "failed" in outgoing payload
    let capturedGitLabBody: Record<string, unknown> | null = null;
    const gl = new GitLabForgePort({
      apiBaseUrl: "https://gitlab.example/api/v4",
      repo: "group/proj",
      token: "tok",
      fetchFn: async (_url, init) => {
        capturedGitLabBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return { ok: true, status: 201, text: async () => "{}", json: async () => ({}) };
      },
    });
    const glRes = await gl.setCommitStatus({ sha: "abc1234", context: "owlgate/review", state: "error", description: "审查派发失败" });
    expect(glRes.ok).toBe(true);
    expect(capturedGitLabBody).toMatchObject({ state: "failed", name: "owlgate/review" });

    // 2. End-to-end review + auto-arbitration forge status sequences
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-badge-f4-"));
    const dbPath = join(tmpDir, "v1.sqlite");
    const stateDir = join(tmpDir, "state");
    const repoDir = join(tmpDir, "repo");
    try {
      execFileSync("git", ["init", "-b", "main", repoDir], { stdio: "ignore" });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@owlgate.local"], { cwd: repoDir, stdio: "ignore" });
      mkdirSync(join(repoDir, ".owlgate"), { recursive: true });
      writeFileSync(join(repoDir, ".owlgate", "policy.yaml"), [
        "version: 1",
        "roles:",
        "  oracle:",
        "    - { agent: claude, model: claude-opus-5-5, effort: high }",
        "  reviewer:",
        "    - { agent: codex, model: gpt-6.2-astra, effort: high }",
        "review:",
        "  arbitrate_after: 1",
        "  max_rounds: 6",
        "rules:",
        "  - default:",
        "    then: { action: review }",
      ].join("\n"), "utf8");
      writeFileSync(join(repoDir, "a.ts"), "export const a = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["checkout", "-b", "feat/f4"], { cwd: repoDir, stdio: "ignore" });
      writeFileSync(join(repoDir, "a.ts"), "export const a = 2;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "feat: change a"], { cwd: repoDir, stdio: "ignore" });
      const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, encoding: "utf8" }).trim();

      const forgeWrites: CommitStatusInput[] = [];
      let failFirstPending = false;
      const forge: ForgePort = {
        kind: "github",
        setCommitStatus: async (input) => {
          forgeWrites.push(input);
          if (failFirstPending && forgeWrites.length === 1) return { ok: false, message: "transient 503" };
          return { ok: true };
        },
        getCommitStatus: async () => null,
        requireStatus: async () => ({ configured: false, manualSteps: [] }),
        getPullRequest: async () => null,
      };

      const { orca: baseOrca } = createFakeWorktreeOrca({
        repo: { id: "r1::" + repoDir, path: repoDir, displayName: "Feat F4", displayNameMode: "fixed" },
      });

      let includeOracleModel = false;
      let oracleMode: "dispatch_fail" | "question" = "dispatch_fail";
      let reviewerMode: "block" | "question" = "block";
      let callCount = 0;

      const orca: OrcaPort = {
        ...baseOrca,
        listInstalledAgents: async () => (includeOracleModel ? [{ id: "codex", name: "Codex" }, { id: "claude", name: "Claude" }] : [{ id: "codex", name: "Codex" }]),
        listModels: async (agent) => {
          if (agent === "codex") return [{ agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high"] }];
          if (agent === "claude" && includeOracleModel) return [{ agent: "claude", model: "claude-opus-5-5", family: "anthropic", efforts: ["high"] }];
          return [];
        },
        workerStart: async (req) => {
          callCount += 1;
          const isOracle = req.agent === "claude";
          if (isOracle && oracleMode === "dispatch_fail") {
            return { status: "failed", recoverableStartUnknown: false, errorMessage: "oracle start boom", notes: [] };
          }
          if (!isOracle && reviewerMode === "block") {
            writeFileSync(extractConclusionPath(req.specPath), JSON.stringify({
              verdict: "BLOCK", head_sha: headSha, summary: "Need fix",
              findings: [{ id: "F1", severity: "blocker", file: "a.ts", line: 1, claim: "bad", evidence: "a.ts:1", repro: null, acceptance_criteria: "fix", prior_id: null }],
              resolved_prior_ids: [],
            }), "utf8");
          }
          return { status: "ready", recoverableStartUnknown: false, runId: `run-${callCount}`, taskId: `task-${callCount}`, dispatchId: `disp-${callCount}`, terminal: `term-${callCount}`, notes: [] };
        },
        workerRead: async (req) => {
          const isOracleTurn = req.dispatchId === `disp-${callCount}` && includeOracleModel && oracleMode === "question";
          if (reviewerMode === "question" || isOracleTurn) {
            return { ok: true, dispatchId: req.dispatchId, workerState: "blocked", attention: ["input"] };
          }
          return { ok: true, dispatchId: req.dispatchId, workerState: "completed", outcome: "succeeded", attention: [] };
        },
        readInbox: async () => [{ id: "q-1", type: "question", body: "Need owner clarification" }],
      };

      const env = { ...process.env, ORCA_TERMINAL_HANDLE: "term-caller", OWLGATE_GLOBAL_POLICY_PATH: join(stateDir, "global-policy.yaml") };

      // (a) Initial pending write fails (503) + auto-arbitration has no Oracle model -> final "error" is STILL written!
      failFirstPending = true;
      includeOracleModel = false;
      const noModelRes = await dispatchCli(["review", "--force", "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(noModelRes.exitCode).toBe(4);
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "error"]);

      // (b) Auto-arbitration Oracle dispatch fails -> pending -> error
      forgeWrites.length = 0;
      failFirstPending = false;
      includeOracleModel = true;
      oracleMode = "dispatch_fail";
      const arbFailRes = await dispatchCli(["review", "--force", "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(arbFailRes.exitCode).toBe(10);
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "error"]);

      // (c) Auto-arbitration Oracle question -> pending -> pending with 需人工
      forgeWrites.length = 0;
      reviewerMode = "block";
      oracleMode = "question";
      const arbQRes = await dispatchCli(["review", "--force", "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(arbQRes.exitCode).toBe(3);
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "pending"]);
      expect(forgeWrites[1]?.description).toContain("human input");

      // (d) Direct reviewer question -> pending -> pending with 需人工
      forgeWrites.length = 0;
      reviewerMode = "question";
      const qRes = await dispatchCli(["review", "--force", "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(qRes.exitCode).toBe(3);
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "pending"]);
      expect(forgeWrites[1]?.description).toContain("human input");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("[F6] sets persistent human badge on L2 policy escalation and resumed plan question while respecting disabled config", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-badge-f6-"));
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
      execFileSync("git", ["checkout", "-b", "feat/l2-and-plan"], { cwd: repoDir, stdio: "ignore" });
      mkdirSync(join(repoDir, "auth"), { recursive: true });
      writeFileSync(join(repoDir, "auth", "login.ts"), "export const login = () => true;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "feat: touch auth L2 path"], { cwd: repoDir, stdio: "ignore" });

      const forge: ForgePort = {
        kind: "github",
        setCommitStatus: async () => ({ ok: true }),
        getCommitStatus: async () => null,
        requireStatus: async () => ({ configured: false, manualSteps: [] }),
        getPullRequest: async () => null,
      };
      const { orca: baseOrca, state } = createFakeWorktreeOrca({
        repo: { id: "r1::" + repoDir, path: repoDir, displayName: "Feat L2", displayNameMode: "fixed" },
      });

      let planRound = 0;
      const orca: OrcaPort = {
        ...baseOrca,
        listInstalledAgents: async () => [{ id: "codex", name: "Codex" }, { id: "claude", name: "Claude" }],
        listModels: async (agent) => agent === "codex"
          ? [{ agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high"] }]
          : [{ agent: "claude", model: "claude-opus-5-5", family: "anthropic", efforts: ["high"] }],
        workerStart: async (req) => {
          planRound += 1;
          if (planRound === 1) {
            writeFileSync(extractConclusionPath(req.specPath), JSON.stringify({
              kind: "plan", result: "REVISE",
              findings: [{ id: "P1", severity: "blocker", section: "1. Design", claim: "Need rollback detail", acceptance_criteria: "Add rollback", prior_id: null }],
              resolved_prior_ids: [],
            }), "utf8");
          }
          return { status: "ready", recoverableStartUnknown: false, runId: `run-p-${planRound}`, taskId: `task-p-${planRound}`, dispatchId: `disp-p-${planRound}`, terminal: `term-p-${planRound}`, notes: [] };
        },
        workerRead: async (req) => {
          if (planRound >= 2) {
            return { ok: true, dispatchId: req.dispatchId, workerState: "blocked", attention: ["input"] };
          }
          return { ok: true, dispatchId: req.dispatchId, workerState: "completed", outcome: "succeeded", attention: [] };
        },
        readInbox: async () => [{ id: "q-plan", type: "question", body: "Clarify scope?" }],
      };

      const env = { ...process.env, ORCA_TERMINAL_HANDLE: "term-caller", OWLGATE_GLOBAL_POLICY_PATH: join(stateDir, "global-policy.yaml") };

      // 1. Direct L2 policy escalation sets ❗ + unread=true and survives reconciliation past 10s grace window
      const l2Res = await dispatchCli(["review", "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(l2Res.exitCode).toBe(3);
      expect(state.get(repoDir)?.displayName).toBe("❗ Feat L2");
      expect(state.get(repoDir)?.isUnread).toBe(true);

      const storeCheck1 = new SqliteV1Store(dbPath);
      try {
        expect(await reconcileWorktreeBadges(storeCheck1, orca, { nowMs: Date.now() + 60_000 })).toBe(0);
        expect(state.get(repoDir)?.displayName).toBe("❗ Feat L2");
      } finally {
        storeCheck1.close();
      }

      // Disabled badges: L2 escalation leaves worktree untouched
      await dispatchCli(["badge", "off", "--json"], { cwd: repoDir, v1DbPath: dbPath, orca });
      expect(state.get(repoDir)?.displayName).toBe("Feat L2");
      expect(state.get(repoDir)?.isUnread).toBe(false);
      const l2OffRes = await dispatchCli(["review", "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(l2OffRes.exitCode).toBe(3);
      expect(state.get(repoDir)?.displayName).toBe("Feat L2");
      expect(state.get(repoDir)?.isUnread).toBe(false);

      // Re-enable badges for resumed Oracle plan test
      await dispatchCli(["badge", "on", "--json"], { cwd: repoDir, v1DbPath: dbPath, orca });

      // 2. Resumed Oracle plan R2 question: sets ❗ + unread=true, keeps case.status="revise" & round=1, survives reconciliation past 10s grace
      const planFile = join(stateDir, "f6-plan.md");
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(planFile, "# Plan\n## 1. Design\nInitial draft.\n", "utf8");

      const p1 = await dispatchCli(["oracle", "plan", planFile, "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(p1.exitCode).toBe(1);
      const planCaseId = (p1.output.data as { caseId: string }).caseId;
      expect(state.get(repoDir)?.displayName).toBe("Feat L2");

      writeFileSync(planFile, "# Plan\n## 1. Design\nUpdated draft.\n", "utf8");
      const p2 = await dispatchCli(["oracle", "plan", planFile, "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(p2.exitCode).toBe(3);
      expect(state.get(repoDir)?.displayName).toBe("❗ Feat L2");
      expect(state.get(repoDir)?.isUnread).toBe(true);

      const storeCheck2 = new SqliteV1Store(dbPath);
      try {
        const savedPlanCase = storeCheck2.getCase(planCaseId);
        expect(savedPlanCase?.status).toBe("revise");
        expect(savedPlanCase?.round).toBe(1);
        expect(await reconcileWorktreeBadges(storeCheck2, orca, { nowMs: Date.now() + 60_000 })).toBe(0);
        expect(state.get(repoDir)?.displayName).toBe("❗ Feat L2");
      } finally {
        storeCheck2.close();
      }

      // Disabled badges: resumed plan R2 question leaves worktree untouched
      await dispatchCli(["badge", "off", "--json"], { cwd: repoDir, v1DbPath: dbPath, orca });
      expect(state.get(repoDir)?.displayName).toBe("Feat L2");
      expect(state.get(repoDir)?.isUnread).toBe(false);
      const p3 = await dispatchCli(["oracle", "plan", planFile, "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(p3.exitCode).toBe(3);
      expect(state.get(repoDir)?.displayName).toBe("Feat L2");
      expect(state.get(repoDir)?.isUnread).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
