import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { GitLabForgePort } from "../../src/adapters/forge/status-port.js";
import { buildWorkerStartArgs } from "../../src/adapters/orca-cli/commands.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { dispatchCli } from "../../src/apps/cli/dispatch.js";
import type { CommitStatusInput, ForgePort } from "../../src/ports/forge.js";
import { acquireWorktreeBadge, leaseKeyForWorktree, loadWorktreeBadgeConfig, reconcileWorktreeBadges, refreshActiveWorktreeBadgesForStyle, saveWorktreeBadgeConfig, settleWorktreeBadge } from "../../src/usecases/badge.js";
import {
  computeRestoredWorktreeDisplay, extractUserBaselineFromCurrent,
  formatDecoratedWorktreeDisplay, formatWorkerTerminalTitle, reviewTabName, formatWorktreeBadgePrefix, parseWorktreeBadgeConfig,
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
    expect(formatDecoratedWorktreeDisplay(stripManagedWorktreeBadgePrefix("💡 Feat live"), "review", "emoji", 2).decoratedDisplayName).toBe("🔦 Feat live");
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

  it("distinguishes same-round review tabs by repository and preserves the name on handoff", () => {
    expect(reviewTabName("team/alpha", "rev-abcd1234", ["other/alpha"])).toBe("alpha · abcd1234");
    expect(reviewTabName("", "rev-abcd1234", [])).toBe("abcd1234");
    expect(reviewTabName("team/alpha", "rev-abcd1234", ["other/beta"])).toBe("alpha");
    expect(formatWorkerTerminalTitle("review", 1, undefined, "team/alpha")).toBe("alpha · Review R1");
    expect(formatWorkerTerminalTitle("review", 1, undefined, "team/group/beta")).toBe("beta · Review R1");
    expect(formatWorkerTerminalTitle("review", 2, "human", "team/alpha")).toBe("alpha · Human");
    expect(formatWorkerTerminalTitle("review", 2, "block", "team/alpha")).toBe("alpha · Review blocked R2");
    expect(formatWorkerTerminalTitle("review", 0, undefined, "local/my\nrepo")).toBe("my repo · Review R1");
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
    expect(computeRestoredWorktreeDisplay("🔦 Renamed By User", fixedLease)).toEqual({
      action: "restore_fixed",
      displayName: "Renamed By User",
    });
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

      await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-a", worktreePath: "/repo/wt-a", caseId: "plan-a", stage: "plan", round: 1, nowMs: t0 });
      await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-b", worktreePath: "/repo/wt-b", caseId: "rev-b", stage: "review", round: 2, nowMs: t0 + 1000 });

      expect(state.get("/repo/wt-a")?.displayName).toBe("💡 Branch A");
      expect(state.get("/repo/wt-b")?.displayName).toBe("🔦 Custom B");
      expect(setCalls.every((c) => c.worktree.startsWith("id:"))).toBe(true);

      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).not.toBeNull();
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-b"))).not.toBeNull();

      store.upsertCase(makeCase({ caseId: "arb-b", role: "oracle", kind: "arbitrate", worktreePath: "/repo/wt-b", status: "running" }));
      await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-b", worktreePath: "/repo/wt-b", caseId: "arb-b", stage: "arbitrate", round: 1, nowMs: t0 + 2000 });
      expect(state.get("/repo/wt-b")?.displayName).toBe("🧭 Custom B");

      store.upsertCase(makeCase({ caseId: "plan-a", role: "oracle", kind: "plan", worktreePath: "/repo/wt-a", status: "approve" }));
      await settleWorktreeBadge(store, orca, { repoRoot: "/repo/wt-a", worktreePath: "/repo/wt-a", caseId: "plan-a", outcome: "clear" });
      expect(state.get("/repo/wt-a")?.displayNameMode).toBe("auto");
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).toBeNull();
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-b"))).not.toBeNull();
      expect(state.get("/repo/wt-b")?.displayName).toBe("🧭 Custom B");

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

      store.upsertCase(makeCase({ caseId: "rev-1", worktreePath: "/repo/wt-a", status: "pass" }));
      expect(await reconcileWorktreeBadges(store, orca, { nowMs: t0 + 5_000 })).toBe(0);
      expect(state.get("/repo/wt-a")?.displayName).toBe("🔦 Alpha");

      expect(await reconcileWorktreeBadges(store, orca, { nowMs: t0 + 15_000 })).toBe(1);
      expect(state.get("/repo/wt-a")?.displayName).toBe("Alpha");
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-a"))).toBeNull();

      store.upsertCase(makeCase({ caseId: "rev-2", worktreePath: "/repo/wt-a", status: "running" }));
      await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-a", worktreePath: "/repo/wt-a", caseId: "rev-2", stage: "review", round: 1, timeoutMinutes: 15, nowMs: t0 + 20_000 });
      store.upsertCase(makeCase({ caseId: "rev-2", worktreePath: "/repo/wt-a", status: "block" }));
      const racingOrca: OrcaPort = {
        ...orca,
        getWorktreeInfo: async (wt, cwd) => {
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

      const st1 = await dispatchCli(["badge", "status", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(st1.exitCode).toBe(0);
      expect(st1.output.data).toMatchObject({ enabled: true, style: "minimal", activeLeases: 1 });

      // The setting is saved although Orca does not answer, so the same command must draw the icon when it is repeated.
      const silent = { ...orca, getWorktreeInfo: async () => { throw new Error("no answer"); } } as OrcaPort, style = (port: OrcaPort) => dispatchCli(["badge", "style", "minimal", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca: port });
      expect((await style(silent)).output.data).toMatchObject({ style: "minimal", refreshed: 0 });
      expect(state.get("/repo/wt-a")?.displayName).toBe("[Rev R2] Alpha");
      expect((await style(orca)).output.data).toMatchObject({ style: "minimal", refreshed: 1 });
      expect(state.get("/repo/wt-a")?.displayName).toBe("◎ Alpha");

      const offRes = await dispatchCli(["badge", "off", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(offRes.exitCode).toBe(0);
      expect(offRes.output.data).toMatchObject({ enabled: false, activeLeases: 0, cleared: 1 });
      expect(state.get("/repo/wt-a")?.displayName).toBe("Alpha");

      const setRes = await dispatchCli(["badge", "set", "--enabled", "on", "--style", "emoji", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(setRes.exitCode).toBe(0);
      expect(setRes.output.data).toMatchObject({ enabled: true, style: "emoji" });

      const badStyle = await dispatchCli(["badge", "style", "nope", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(badStyle.exitCode).toBe(2);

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

      const blockRes = await dispatchCli(["review", "--json"], {
        cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1,
        env: { ...process.env, ORCA_TERMINAL_HANDLE: "term-caller" },
      });
      expect(blockRes.exitCode).toBe(1);
      expect(startTaskTitles).toEqual(["repo · Review R1"]);
      expect(renameCalls).toEqual([
        { terminal: "term-rev-1", title: "repo · Review R1" },
      ]);
      expect(state.get(repoDir)?.displayName).toBe("Feat badge");
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "failure"]);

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
    const wtA = join(tmpDir, "wt-a");
    mkdirSync(wtA);
    try {
      const { orca: baseOrca, state } = createFakeWorktreeOrca({
        a: { id: `r1::${wtA}`, path: wtA, displayName: "Alpha", displayNameMode: "fixed" },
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
      store.upsertCase(makeCase({ caseId: "rev-f1", worktreePath: wtA, status: "running" }));
      await acquireWorktreeBadge(store, flakyOrca, { repoRoot: wtA, worktreePath: wtA, caseId: "rev-f1", stage: "review", round: 1, nowMs: t0 });
      expect(state.get(wtA)?.displayName).toBe("🔦 Alpha");
      expect(store.getSetting(leaseKeyForWorktree(wtA))).not.toBeNull();

      store.upsertCase(makeCase({ caseId: "rev-f1", worktreePath: wtA, status: "pass" }));
      failGet = true;
      await settleWorktreeBadge(store, flakyOrca, { repoRoot: wtA, worktreePath: wtA, caseId: "rev-f1", outcome: "clear" });
      expect(store.getSetting(leaseKeyForWorktree(wtA))).not.toBeNull();
      expect(state.get(wtA)?.displayName).toBe("🔦 Alpha");

      failGet = false;
      failSet = true;
      await settleWorktreeBadge(store, flakyOrca, { repoRoot: wtA, worktreePath: wtA, caseId: "rev-f1", outcome: "clear" });
      expect(store.getSetting(leaseKeyForWorktree(wtA))).not.toBeNull();
      expect(state.get(wtA)?.displayName).toBe("🔦 Alpha");

      expect(await reconcileWorktreeBadges(store, flakyOrca, { nowMs: t0 + 30_000 })).toBe(0);
      expect(store.getSetting(leaseKeyForWorktree(wtA))).not.toBeNull();
      failSet = false;
      failGet = true;
      expect(await reconcileWorktreeBadges(store, flakyOrca, { nowMs: t0 + 30_000 })).toBe(0);
      expect(store.getSetting(leaseKeyForWorktree(wtA))).not.toBeNull();
      store.close();

      failGet = false;
      failSet = true;
      const offFail = await dispatchCli(["badge", "off", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca: flakyOrca });
      expect(offFail.exitCode).toBe(0);
      expect(offFail.output.data).toMatchObject({ enabled: false, cleared: 0, activeLeases: 1 });

      const setOffFail = await dispatchCli(["badge", "set", "--enabled", "off", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca: flakyOrca });
      expect(setOffFail.exitCode).toBe(0);
      expect(setOffFail.output.data).toMatchObject({ enabled: false, cleared: 0, activeLeases: 1 });

      failSet = false;
      const store2 = new SqliteV1Store(dbPath);
      try {
        expect(await reconcileWorktreeBadges(store2, flakyOrca, { nowMs: t0 + 30_000 })).toBe(1);
        expect(state.get(wtA)?.displayName).toBe("Alpha");
        expect(state.get(wtA)?.displayNameMode).toBe("fixed");
        expect(store2.getSetting(leaseKeyForWorktree(wtA))).toBeNull();
      } finally {
        store2.close();
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("drops the lease of a deleted worktree that Orca no longer reports", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-badge-gone-"));
    const wt = join(tmpDir, "wt-gone");
    mkdirSync(wt);
    try {
      const { orca: baseOrca } = createFakeWorktreeOrca({
        g: { id: `r1::${wt}`, path: wt, displayName: "Gone", displayNameMode: "fixed" },
      });
      let gone = false;
      const orca: OrcaPort = { ...baseOrca, getWorktreeInfo: async (sel, cwd) => (gone ? null : baseOrca.getWorktreeInfo!(sel, cwd)) };
      const t0 = Date.parse("2026-12-09T10:00:00.000Z");
      const store = new SqliteV1Store(join(tmpDir, "v1.sqlite"));
      try {
        store.upsertCase(makeCase({ caseId: "rev-gone", worktreePath: wt, status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: wt, worktreePath: wt, caseId: "rev-gone", stage: "review", round: 1, nowMs: t0 });
        store.upsertCase(makeCase({ caseId: "rev-gone", worktreePath: wt, status: "pass" }));
        gone = true;
        expect(await reconcileWorktreeBadges(store, orca, { nowMs: t0 + 30_000 })).toBe(0);
        rmSync(wt, { recursive: true, force: true });
        expect(await reconcileWorktreeBadges(store, orca, { nowMs: t0 + 30_000 })).toBe(1);
        expect(store.getSetting(leaseKeyForWorktree(wt))).toBeNull();
      } finally {
        store.close();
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

      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase(makeCase({ caseId: "rev-ideas", worktreePath: "/repo/wt-ideas", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-ideas", worktreePath: "/repo/wt-ideas", caseId: "rev-ideas", stage: "review", round: 1, nowMs: t0 });
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("🔦 💡 Ideas");

        await refreshActiveWorktreeBadgesForStyle(store, orca, "minimal", { nowMs: t0 + 500 });
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("◎ 💡 Ideas");

        store.upsertCase(makeCase({ caseId: "rev-ideas", worktreePath: "/repo/wt-ideas", status: "pass" }));
        await settleWorktreeBadge(store, orca, { repoRoot: "/repo/wt-ideas", worktreePath: "/repo/wt-ideas", caseId: "rev-ideas", outcome: "clear" });
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("💡 Ideas");
        expect(state.get("/repo/wt-ideas")?.displayNameMode).toBe("fixed");

        store.upsertCase(makeCase({ caseId: "rev-ideas-2", worktreePath: "/repo/wt-ideas", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-ideas", worktreePath: "/repo/wt-ideas", caseId: "rev-ideas-2", stage: "plan", round: 1, nowMs: t0 + 1000 });
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("💡 💡 Ideas");
        store.upsertCase(makeCase({ caseId: "rev-ideas-2", worktreePath: "/repo/wt-ideas", status: "approve" }));
        expect(await reconcileWorktreeBadges(store, orca, { nowMs: t0 + 30_000 })).toBe(1);
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("💡 Ideas");
        expect(state.get("/repo/wt-ideas")?.displayNameMode).toBe("fixed");

        store.upsertCase(makeCase({ caseId: "rev-auto", worktreePath: "/repo/wt-auto", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-auto", worktreePath: "/repo/wt-auto", caseId: "rev-auto", stage: "review", round: 1, nowMs: t0 });
        expect(state.get("/repo/wt-auto")?.displayName).toBe("🔦 wt-auto");
        state.set("/repo/wt-auto", { ...state.get("/repo/wt-auto")!, displayName: "🔦 BetaAuto", displayNameMode: "fixed" });
        await refreshActiveWorktreeBadgesForStyle(store, orca, "text", { nowMs: t0 + 500 });
        expect(state.get("/repo/wt-auto")?.displayName).toBe("[Rev R1] BetaAuto");
        saveWorktreeBadgeConfig(store, { enabled: true, style: "text" });
        store.upsertCase(makeCase({ caseId: "arb-auto", role: "oracle", kind: "arbitrate", worktreePath: "/repo/wt-auto", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-auto", worktreePath: "/repo/wt-auto", caseId: "arb-auto", stage: "arbitrate", round: 1, nowMs: t0 + 2000 });
        expect(state.get("/repo/wt-auto")?.displayName).toBe("[Arb] BetaAuto");
        await settleWorktreeBadge(store, orca, { repoRoot: "/repo/wt-auto", worktreePath: "/repo/wt-auto", caseId: "arb-auto", outcome: "clear" });
        expect(state.get("/repo/wt-auto")?.displayName).toBe("BetaAuto");
        expect(state.get("/repo/wt-auto")?.displayNameMode).toBe("fixed");

        saveWorktreeBadgeConfig(store, { enabled: true, style: "emoji" });
        store.upsertCase(makeCase({ caseId: "rev-fixed", worktreePath: "/repo/wt-fixed", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-fixed", worktreePath: "/repo/wt-fixed", caseId: "rev-fixed", stage: "review", round: 1, nowMs: t0 });
        expect(state.get("/repo/wt-fixed")?.displayName).toBe("🔦 Alpha");
        state.set("/repo/wt-fixed", { ...state.get("/repo/wt-fixed")!, displayName: "BetaFixed", displayNameMode: "fixed" });
        await refreshActiveWorktreeBadgesForStyle(store, orca, "minimal", { nowMs: t0 + 500 });
        expect(state.get("/repo/wt-fixed")?.displayName).toBe("◎ BetaFixed");
        saveWorktreeBadgeConfig(store, { enabled: true, style: "minimal" });
        store.upsertCase(makeCase({ caseId: "arb-fixed", role: "oracle", kind: "arbitrate", worktreePath: "/repo/wt-fixed", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-fixed", worktreePath: "/repo/wt-fixed", caseId: "arb-fixed", stage: "arbitrate", round: 1, nowMs: t0 + 2000 });
        expect(state.get("/repo/wt-fixed")?.displayName).toBe("◈ BetaFixed");
        store.upsertCase(makeCase({ caseId: "rev-ideas-3", worktreePath: "/repo/wt-ideas", status: "running" }));
        await acquireWorktreeBadge(store, orca, { repoRoot: "/repo/wt-ideas", worktreePath: "/repo/wt-ideas", caseId: "rev-ideas-3", stage: "review", round: 1, nowMs: Date.now() });
        expect(state.get("/repo/wt-ideas")?.displayName).toBe("◎ 💡 Ideas");
      } finally {
        store.close();
      }

      const offRes = await dispatchCli(["badge", "off", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(offRes.exitCode).toBe(0);
      expect(state.get("/repo/wt-fixed")?.displayName).toBe("BetaFixed");
      expect(state.get("/repo/wt-fixed")?.displayNameMode).toBe("fixed");
      expect(state.get("/repo/wt-ideas")?.displayName).toBe("💡 Ideas");
      expect(state.get("/repo/wt-ideas")?.displayNameMode).toBe("fixed");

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
        storeReset.upsertCase(makeCase({ caseId: "rev-reset-1", worktreePath: "/repo/wt-reset", status: "running" }));
        await acquireWorktreeBadge(storeReset, resetState.orca, { repoRoot: "/repo/wt-reset", worktreePath: "/repo/wt-reset", caseId: "rev-reset-1", stage: "review", round: 1, nowMs: t0 });
        expect(resetState.state.get("/repo/wt-reset")?.displayName).toBe("🔦 My label");
        resetState.state.set("/repo/wt-reset", { ...resetState.state.get("/repo/wt-reset")!, displayName: "feature/alpha", displayNameMode: "auto" });
        await refreshActiveWorktreeBadgesForStyle(storeReset, resetState.orca, "minimal", { nowMs: t0 + 500 });
        expect(resetState.state.get("/repo/wt-reset")?.displayName).toBe("◎ feature/alpha");
        await settleWorktreeBadge(storeReset, resetState.orca, { repoRoot: "/repo/wt-reset", worktreePath: "/repo/wt-reset", caseId: "rev-reset-1", outcome: "clear" });
        expect(resetState.state.get("/repo/wt-reset")?.displayNameMode).toBe("auto");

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

  it("[F3] keeps status read-only and reconciles expired leases via badge status", async () => {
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

      const sEmpty1 = await dispatchCli(["status", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(sEmpty1.exitCode).toBe(0);
      const sEmpty2 = await dispatchCli(["status", "--all", "--include-policy", "--compact", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(sEmpty2.exitCode).toBe(0);
      expect(getSpy).not.toHaveBeenCalled();
      expect(setSpy).not.toHaveBeenCalled();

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

      const store2 = new SqliteV1Store(dbPath);
      store2.upsertCase(makeCase({ caseId: "rev-stale", worktreePath: "/repo/wt-stale", status: "running" }));
      await acquireWorktreeBadge(store2, baseOrca, { repoRoot: "/repo/wt-stale", worktreePath: "/repo/wt-stale", caseId: "rev-stale", stage: "review", round: 1, nowMs: nowMs - 60_000 });
      store2.upsertCase(makeCase({ caseId: "rev-stale", worktreePath: "/repo/wt-stale", status: "pass" }));
      store2.close();
      expect(state.get("/repo/wt-stale")?.displayName).toBe("🔦 StaleWt");

      const sReconcile = await dispatchCli(["status", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(sReconcile.exitCode).toBe(0);
      expect(getSpy).not.toHaveBeenCalled();
      expect(setSpy).not.toHaveBeenCalled();
      expect(state.get("/repo/wt-stale")?.displayName).toBe("🔦 StaleWt");
      const badge = await dispatchCli(["badge", "status", "--json"], { cwd: tmpDir, v1DbPath: dbPath, orca });
      expect(badge.exitCode).toBe(0);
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

      failFirstPending = true;
      includeOracleModel = false;
      const noModelRes = await dispatchCli(["review", "--force", "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(noModelRes.exitCode).toBe(4);
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "error"]);

      forgeWrites.length = 0;
      failFirstPending = false;
      includeOracleModel = true;
      oracleMode = "dispatch_fail";
      const arbFailRes = await dispatchCli(["review", "--force", "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(arbFailRes.exitCode).toBe(10);
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "error"]);

      forgeWrites.length = 0;
      reviewerMode = "block";
      oracleMode = "question";
      const arbQRes = await dispatchCli(["review", "--force", "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(arbQRes.exitCode).toBe(3);
      expect(forgeWrites.map((w) => w.state)).toEqual(["pending", "pending"]);
      expect(forgeWrites[1]?.description).toContain("human input");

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
      mkdirSync(join(repoDir, "config"), { recursive: true });
      writeFileSync(join(repoDir, "config", ".env.production"), "SECRET_KEY=topsecret\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "feat: touch hard-blocking L2 secret path"], { cwd: repoDir, stdio: "ignore" });

      const forge: ForgePort = {
        kind: "github",
        setCommitStatus: async () => ({ ok: true }),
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
          : [{ agent: "claude", model: "claude-opus-5-5", family: "anthropic", efforts: ["high", "xhigh"] }],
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

      await dispatchCli(["badge", "off", "--json"], { cwd: repoDir, v1DbPath: dbPath, orca });
      expect(state.get(repoDir)?.displayName).toBe("Feat L2");
      expect(state.get(repoDir)?.isUnread).toBe(false);
      const l2OffRes = await dispatchCli(["review", "--json"], { cwd: repoDir, v1DbPath: dbPath, stateDir, orca, forge, pollIntervalMs: 1, env });
      expect(l2OffRes.exitCode).toBe(3);
      expect(state.get(repoDir)?.displayName).toBe("Feat L2");
      expect(state.get(repoDir)?.isUnread).toBe(false);

      await dispatchCli(["badge", "on", "--json"], { cwd: repoDir, v1DbPath: dbPath, orca });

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
        expect(savedPlanCase).toMatchObject({ status: "human", round: 2 });
        expect(storeCheck2.getRound(planCaseId, 2)?.result).toContain("reviewer_question");
        expect(await reconcileWorktreeBadges(storeCheck2, orca, { nowMs: Date.now() + 60_000 })).toBe(0);
        expect(state.get(repoDir)?.displayName).toBe("❗ Feat L2");
      } finally {
        storeCheck2.close();
      }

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
