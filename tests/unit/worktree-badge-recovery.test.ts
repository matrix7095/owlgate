import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OrcaCliPort } from "../../src/adapters/orca-cli/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import {
  acquireWorktreeBadge, leaseKeyForWorktree, reconcileWorktreeBadges, reconcileWorktreeBadgesIfNeeded,
  refreshActiveWorktreeBadgesForStyle, settleWorktreeBadge,
} from "../../src/apps/cli/worktree-badge-service.js";
import {
  computeRestoredWorktreeDisplay, extractUserBaselineFromCurrent, parseWorktreeBadgeLease,
  type WorktreeBadgeLease,
} from "../../src/kernel/worktree-badge.js";
import type { OrcaPort, OrcaWorktreeDisplayInfo, OrcaWorktreeDisplayUpdateRequest } from "../../src/ports/orca.js";
import type { CaseRecord } from "../../src/ports/store.js";

function makeCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  const now = new Date().toISOString();
  return {
    caseId: "plan-1",
    role: "oracle",
    kind: "plan",
    repo: "owner/repo",
    branch: "feat/badge-recovery",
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

function createControllableOrca(initial: Record<string, OrcaWorktreeDisplayInfo>) {
  const state = new Map<string, OrcaWorktreeDisplayInfo>();
  for (const info of Object.values(initial)) state.set(info.path, { ...info });

  let getMode: "ok" | "fail" = "ok";
  let setMode: "ok" | "fail_no_mutate" | "mutate_then_timeout" = "ok";
  let getCalls = 0;

  const findBySelector = (selector: string, cwd?: string): OrcaWorktreeDisplayInfo | null => {
    if (selector === "current" && cwd) return state.get(cwd) ?? null;
    const rawId = selector.startsWith("id:") ? selector.slice(3) : selector;
    const rawPath = selector.startsWith("path:") ? selector.slice(5) : null;
    for (const info of state.values()) {
      if (info.id === rawId || (rawPath && info.path === rawPath)) return info;
    }
    return cwd ? (state.get(cwd) ?? null) : null;
  };

  const applyMutation = (found: OrcaWorktreeDisplayInfo, req: OrcaWorktreeDisplayUpdateRequest) => {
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
  };

  const orca: OrcaPort = {
    version: async () => "1.4.310",
    listInstalledAgents: async () => [],
    listModels: async () => [],
    listAgents: async () => [],
    workerStart: async () => ({ status: "ready", recoverableStartUnknown: false, notes: [] }),
    workerRead: async () => ({ ok: true, dispatchId: "d1", attention: [] }),
    sendMessage: async () => ({ ok: true }),
    readInbox: async () => [],
    showTerminal: async () => null,
    closeTerminal: async (handle) => ({ ok: true, handle }),
    getWorktreeInfo: async (worktree, cwd) => {
      getCalls += 1;
      if (getMode === "fail") return null;
      const found = findBySelector(worktree, cwd);
      return found ? { ...found } : null;
    },
    setWorktreeDisplay: async (req) => {
      const found = findBySelector(req.worktree, req.cwd);
      if (!found) return false;
      if (setMode === "fail_no_mutate") return false;
      applyMutation(found, req);
      return setMode === "ok";
    },
  };

  return {
    orca,
    state,
    getCalls: () => getCalls,
    resetGetCalls: () => { getCalls = 0; },
    setGetMode: (m: "ok" | "fail") => { getMode = m; },
    setSetMode: (m: "ok" | "fail_no_mutate" | "mutate_then_timeout") => { setMode = m; },
  };
}

describe("worktree badge recovery on uncertain Orca display updates", () => {
  it("retains lease when setWorktreeDisplay mutates Orca then times out, preventing duplicate 💡 💡", async () => {
    const store = new SqliteV1Store(":memory:");
    const wt = "/repo/wt-spirula";
    const ctrl = createControllableOrca({
      s: { id: `r1::${wt}`, path: wt, displayName: "Improve owlgate ux efficiency", displayNameMode: "fixed" },
    });
    try {
      const t0 = Date.parse("2026-12-16T02:14:30.000Z");
      store.upsertCase(makeCase({ caseId: "plan-1", worktreePath: wt, status: "running" }));
      ctrl.setSetMode("mutate_then_timeout");

      const ok = await acquireWorktreeBadge(store, ctrl.orca, {
        repoRoot: wt, worktreePath: wt, caseId: "plan-1", stage: "plan", round: 1, nowMs: t0,
      });
      expect(ok).toBe(true);
      expect(ctrl.state.get(wt)?.displayName).toBe("💡 Improve owlgate ux efficiency");
      expect(store.getSetting(leaseKeyForWorktree(wt))).not.toBeNull();

      // Simulate coordinator crash + next plan run: must NOT stack 💡 💡.
      store.upsertCase(makeCase({ caseId: "plan-1", worktreePath: wt, status: "error" }));
      ctrl.setSetMode("ok");
      store.upsertCase(makeCase({ caseId: "plan-2", worktreePath: wt, status: "running" }));
      await acquireWorktreeBadge(store, ctrl.orca, {
        repoRoot: wt, worktreePath: wt, caseId: "plan-2", stage: "plan", round: 1, nowMs: t0 + 120_000,
      });
      expect(ctrl.state.get(wt)?.displayName).toBe("💡 Improve owlgate ux efficiency");

      store.upsertCase(makeCase({ caseId: "plan-2", worktreePath: wt, status: "approve" }));
      await settleWorktreeBadge(store, ctrl.orca, {
        repoRoot: wt, worktreePath: wt, caseId: "plan-2", outcome: "clear",
      });
      expect(ctrl.state.get(wt)?.displayName).toBe("Improve owlgate ux efficiency");
      expect(store.getSetting(leaseKeyForWorktree(wt))).toBeNull();
    } finally {
      store.close();
    }
  });

  it("rolls back a new lease when verify read confirms Orca remained unchanged", async () => {
    const store = new SqliteV1Store(":memory:");
    const wt = "/repo/wt-unchanged";
    const ctrl = createControllableOrca({
      u: { id: `r1::${wt}`, path: wt, displayName: "Alpha", displayNameMode: "fixed" },
    });
    try {
      const t0 = Date.parse("2026-12-16T02:14:30.000Z");
      store.upsertCase(makeCase({ caseId: "plan-u", worktreePath: wt, status: "running" }));
      ctrl.setSetMode("fail_no_mutate");

      const ok = await acquireWorktreeBadge(store, ctrl.orca, {
        repoRoot: wt, worktreePath: wt, caseId: "plan-u", stage: "plan", round: 1, nowMs: t0,
      });
      expect(ok).toBe(false);
      expect(ctrl.state.get(wt)?.displayName).toBe("Alpha");
      expect(store.getSetting(leaseKeyForWorktree(wt))).toBeNull();
    } finally {
      store.close();
    }
  });

  it("keeps an uncertain lease when Orca is unreachable, reconciles after recovery, and preserves user-owned 💡 Ideas", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-badge-rec-"));
    const wtA = join(tmpDir, "wt-a");
    const wtIdeas = join(tmpDir, "wt-ideas");
    mkdirSync(wtA);
    mkdirSync(wtIdeas);
    const store = new SqliteV1Store(join(tmpDir, "v1.sqlite"));
    const ctrl = createControllableOrca({
      a: { id: `r1::${wtA}`, path: wtA, displayName: "Improve ux", displayNameMode: "fixed" },
      ideas: { id: `r1::${wtIdeas}`, path: wtIdeas, displayName: "💡 Ideas", displayNameMode: "fixed" },
    });
    try {
      const t0 = Date.parse("2026-12-16T02:14:30.000Z");

      // Case 1: Orca mutated wt-a then became unreachable during verifyCurrent & settle.
      store.upsertCase(makeCase({ caseId: "plan-a", worktreePath: wtA, status: "running" }));
      ctrl.setSetMode("mutate_then_timeout");
      let firstGetDone = false;
      const flakyOrca: OrcaPort = {
        ...ctrl.orca,
        getWorktreeInfo: async (sel, cwd) => {
          if (!firstGetDone) {
            firstGetDone = true;
            return ctrl.orca.getWorktreeInfo!(sel, cwd);
          }
          return null;
        },
      };
      const okA = await acquireWorktreeBadge(store, flakyOrca, {
        repoRoot: wtA, worktreePath: wtA, caseId: "plan-a", stage: "plan", round: 1, nowMs: t0,
      });
      expect(okA).toBe(false);
      expect(ctrl.state.get(wtA)?.displayName).toBe("💡 Improve ux");
      expect(store.getSetting(leaseKeyForWorktree(wtA))).not.toBeNull();

      // Settle while Orca is still unreachable: lease must stay because worktree path still exists.
      store.upsertCase(makeCase({ caseId: "plan-a", worktreePath: wtA, status: "approve" }));
      const settledWhileDown = await settleWorktreeBadge(store, flakyOrca, {
        repoRoot: wtA, worktreePath: wtA, caseId: "plan-a", outcome: "clear",
      });
      expect(settledWhileDown).toBe(false);
      expect(store.getSetting(leaseKeyForWorktree(wtA))).not.toBeNull();

      // Later status-report reconcile after Orca recovers clears both the prefix and the lease.
      ctrl.setSetMode("ok");
      const cleared = await reconcileWorktreeBadgesIfNeeded(store, () => ctrl.orca, { nowMs: t0 + 30_000 });
      expect(cleared).toBe(1);
      expect(ctrl.state.get(wtA)?.displayName).toBe("Improve ux");
      expect(store.getSetting(leaseKeyForWorktree(wtA))).toBeNull();

      // Case 2: User-owned "💡 Ideas" where Orca NEVER mutated and verifyCurrent was unreachable.
      store.upsertCase(makeCase({ caseId: "plan-ideas", worktreePath: wtIdeas, status: "running" }));
      ctrl.setSetMode("fail_no_mutate");
      let ideasFirstGetDone = false;
      const flakyIdeasOrca: OrcaPort = {
        ...ctrl.orca,
        getWorktreeInfo: async (sel, cwd) => {
          if (!ideasFirstGetDone) {
            ideasFirstGetDone = true;
            return ctrl.orca.getWorktreeInfo!(sel, cwd);
          }
          return null;
        },
      };
      const okIdeas = await acquireWorktreeBadge(store, flakyIdeasOrca, {
        repoRoot: wtIdeas, worktreePath: wtIdeas, caseId: "plan-ideas", stage: "plan", round: 1, nowMs: t0,
      });
      expect(okIdeas).toBe(false);
      expect(ctrl.state.get(wtIdeas)?.displayName).toBe("💡 Ideas");
      expect(store.getSetting(leaseKeyForWorktree(wtIdeas))).not.toBeNull();

      // Once Orca recovers, reconcile must treat "💡 Ideas" as noop and preserve the user's 💡.
      ctrl.setSetMode("ok");
      store.upsertCase(makeCase({ caseId: "plan-ideas", worktreePath: wtIdeas, status: "approve" }));
      expect(await reconcileWorktreeBadges(store, ctrl.orca, { nowMs: t0 + 30_000 })).toBe(1);
      expect(ctrl.state.get(wtIdeas)?.displayName).toBe("💡 Ideas");
      expect(store.getSetting(leaseKeyForWorktree(wtIdeas))).toBeNull();
    } finally {
      store.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("tracks fallbackAppliedPrefixes across uncertain stage and style transitions so reconcile cleans either prefix", async () => {
    const store = new SqliteV1Store(":memory:");
    const wt = "/repo/wt-trans";
    const ctrl = createControllableOrca({
      t: { id: `r1::${wt}`, path: wt, displayName: "Alpha", displayNameMode: "auto" },
    });
    try {
      const t0 = Date.parse("2026-12-16T02:14:30.000Z");
      store.upsertCase(makeCase({ caseId: "plan-t", worktreePath: wt, status: "running" }));
      await acquireWorktreeBadge(store, ctrl.orca, {
        repoRoot: wt, worktreePath: wt, caseId: "plan-t", stage: "plan", round: 1, nowMs: t0,
      });
      expect(ctrl.state.get(wt)?.displayName).toBe("💡 Alpha");

      // Transition plan (💡 ) -> review (🔦 ) fails without mutating AND verifyCurrent fails.
      store.upsertCase(makeCase({ caseId: "rev-t", role: "reviewer", kind: "review", worktreePath: wt, status: "running" }));
      ctrl.setSetMode("fail_no_mutate");
      let firstGet = false;
      const flakyOrca: OrcaPort = {
        ...ctrl.orca,
        getWorktreeInfo: async (sel, cwd) => {
          if (!firstGet) {
            firstGet = true;
            return ctrl.orca.getWorktreeInfo!(sel, cwd);
          }
          return null;
        },
      };
      const transOk = await acquireWorktreeBadge(store, flakyOrca, {
        repoRoot: wt, worktreePath: wt, caseId: "rev-t", stage: "review", round: 1, nowMs: t0 + 1000,
      });
      expect(transOk).toBe(false);
      const savedLease = parseWorktreeBadgeLease(store.getSetting(leaseKeyForWorktree(wt)));
      expect(savedLease?.appliedPrefix).toBe("🔦 ");
      expect(savedLease?.fallbackAppliedPrefixes).toEqual(["💡 "]);
      expect(ctrl.state.get(wt)?.displayName).toBe("💡 Alpha");

      // Reconcile recovers even though Orca still has the previous 💡 prefix, and restores auto mode.
      ctrl.setSetMode("ok");
      store.upsertCase(makeCase({ caseId: "rev-t", role: "reviewer", kind: "review", worktreePath: wt, status: "pass" }));
      expect(await reconcileWorktreeBadges(store, ctrl.orca, { nowMs: t0 + 30_000 })).toBe(1);
      expect(ctrl.state.get(wt)?.displayNameMode).toBe("auto");
      expect(store.getSetting(leaseKeyForWorktree(wt))).toBeNull();

      // Style refresh strips fallbackAppliedPrefixes once apply succeeds.
      store.upsertCase(makeCase({ caseId: "plan-t2", worktreePath: wt, status: "running" }));
      await acquireWorktreeBadge(store, ctrl.orca, {
        repoRoot: wt, worktreePath: wt, caseId: "plan-t2", stage: "plan", round: 1, nowMs: t0 + 40_000,
      });
      expect(await refreshActiveWorktreeBadgesForStyle(store, ctrl.orca, "minimal", { nowMs: t0 + 41_000 })).toBe(1);
      const cleanLease = parseWorktreeBadgeLease(store.getSetting(leaseKeyForWorktree(wt)));
      expect(cleanLease?.appliedPrefix).toBe("◇ ");
      expect(cleanLease?.fallbackAppliedPrefixes).toBeUndefined();
    } finally {
      store.close();
    }
  });

  it("drops inherited fallbackAppliedPrefixes on style-refresh retry (direct, readback, and already-applied) so manual 💡 Ideas survives", async () => {
    for (const retryMode of ["direct", "readback", "already_applied"] as const) {
      const store = new SqliteV1Store(":memory:");
      const wt = `/repo/wt-retry-${retryMode}`;
      const ctrl = createControllableOrca({
        r: { id: `r1::${wt}`, path: wt, displayName: "Alpha", displayNameMode: "fixed" },
      });
      try {
        const t0 = Date.parse("2026-12-16T02:14:30.000Z");
        store.upsertCase(makeCase({ caseId: `plan-${retryMode}`, worktreePath: wt, status: "running" }));
        await acquireWorktreeBadge(store, ctrl.orca, {
          repoRoot: wt, worktreePath: wt, caseId: `plan-${retryMode}`, stage: "plan", round: 1, nowMs: t0,
        });
        expect(ctrl.state.get(wt)?.displayName).toBe("💡 Alpha");

        ctrl.setSetMode(retryMode === "already_applied" ? "mutate_then_timeout" : "fail_no_mutate");
        let firstGet = false;
        const flakyOrca: OrcaPort = {
          ...ctrl.orca,
          getWorktreeInfo: async (sel, cwd) => {
            if (!firstGet) {
              firstGet = true;
              return ctrl.orca.getWorktreeInfo!(sel, cwd);
            }
            return null;
          },
        };
        expect(await refreshActiveWorktreeBadgesForStyle(store, flakyOrca, "minimal", { nowMs: t0 + 1000 })).toBe(0);
        const uncertainLease = parseWorktreeBadgeLease(store.getSetting(leaseKeyForWorktree(wt)));
        expect(uncertainLease?.appliedPrefix).toBe("◇ ");
        expect(uncertainLease?.fallbackAppliedPrefixes).toEqual(["💡 "]);

        ctrl.setSetMode(retryMode === "readback" ? "mutate_then_timeout" : "ok");
        const refreshed = await refreshActiveWorktreeBadgesForStyle(store, ctrl.orca, "minimal", { nowMs: t0 + 2000 });
        expect(refreshed).toBe(retryMode === "already_applied" ? 0 : 1);
        expect(ctrl.state.get(wt)?.displayName).toBe("◇ Alpha");

        const cleanedLease = parseWorktreeBadgeLease(store.getSetting(leaseKeyForWorktree(wt)));
        expect(cleanedLease?.appliedPrefix).toBe("◇ ");
        expect(cleanedLease?.fallbackAppliedPrefixes).toBeUndefined();

        // User manually renames "◇ Alpha" to "💡 Ideas": settle/reconcile and re-acquire must preserve "💡 Ideas".
        expect(computeRestoredWorktreeDisplay("💡 Ideas", cleanedLease!)).toEqual({ action: "noop" });
        ctrl.state.set(wt, { ...ctrl.state.get(wt)!, displayName: "💡 Ideas", displayNameMode: "fixed" });
        ctrl.setSetMode("ok");
        store.upsertCase(makeCase({ caseId: `rev-${retryMode}`, role: "reviewer", kind: "review", worktreePath: wt, status: "running" }));
        await acquireWorktreeBadge(store, ctrl.orca, {
          repoRoot: wt, worktreePath: wt, caseId: `rev-${retryMode}`, stage: "review", round: 1, nowMs: t0 + 3000,
        });
        expect(ctrl.state.get(wt)?.displayName).toBe("🔦 💡 Ideas");

        store.upsertCase(makeCase({ caseId: `rev-${retryMode}`, role: "reviewer", kind: "review", worktreePath: wt, status: "pass" }));
        await settleWorktreeBadge(store, ctrl.orca, {
          repoRoot: wt, worktreePath: wt, caseId: `rev-${retryMode}`, outcome: "clear",
        });
        expect(ctrl.state.get(wt)?.displayName).toBe("💡 Ideas");
        expect(store.getSetting(leaseKeyForWorktree(wt))).toBeNull();
      } finally {
        store.close();
      }
    }
  });

  it("persists computed prefix and decorated name when reverting to visible style after uncertain style switch", async () => {
    const store = new SqliteV1Store(":memory:");
    const wt = "/repo/wt-revert-style";
    const ctrl = createControllableOrca({
      r: { id: `r1::${wt}`, path: wt, displayName: "Alpha", displayNameMode: "fixed" },
    });
    try {
      const t0 = Date.parse("2026-12-16T02:14:30.000Z");
      store.upsertCase(makeCase({ caseId: "plan-revert-1", worktreePath: wt, status: "running" }));
      await acquireWorktreeBadge(store, ctrl.orca, {
        repoRoot: wt, worktreePath: wt, caseId: "plan-revert-1", stage: "plan", round: 1, nowMs: t0,
      });
      expect(ctrl.state.get(wt)?.displayName).toBe("💡 Alpha");

      ctrl.setSetMode("fail_no_mutate");
      let firstGet = false;
      const flakyOrca: OrcaPort = {
        ...ctrl.orca,
        getWorktreeInfo: async (sel, cwd) => {
          if (!firstGet) {
            firstGet = true;
            return ctrl.orca.getWorktreeInfo!(sel, cwd);
          }
          return null;
        },
      };
      expect(await refreshActiveWorktreeBadgesForStyle(store, flakyOrca, "minimal", { nowMs: t0 + 1000 })).toBe(0);
      expect(ctrl.state.get(wt)?.displayName).toBe("💡 Alpha");
      const uncertainLease = parseWorktreeBadgeLease(store.getSetting(leaseKeyForWorktree(wt)));
      expect(uncertainLease?.decoratedDisplayName).toBe("◇ Alpha");
      expect(uncertainLease?.appliedPrefix).toBe("◇ ");
      expect(uncertainLease?.fallbackAppliedPrefixes).toEqual(["💡 "]);

      // Revert back to emoji while Orca still displays "💡 Alpha".
      ctrl.setSetMode("ok");
      expect(await refreshActiveWorktreeBadgesForStyle(store, ctrl.orca, "emoji", { nowMs: t0 + 2000 })).toBe(0);
      const revertedLease = parseWorktreeBadgeLease(store.getSetting(leaseKeyForWorktree(wt)));
      expect(revertedLease?.decoratedDisplayName).toBe("💡 Alpha");
      expect(revertedLease?.appliedPrefix).toBe("💡 ");
      expect(revertedLease?.fallbackAppliedPrefixes).toBeUndefined();

      // Re-acquiring another emoji plan produces exactly one badge, and settle restores "Alpha".
      store.upsertCase(makeCase({ caseId: "plan-revert-2", worktreePath: wt, status: "running" }));
      await acquireWorktreeBadge(store, ctrl.orca, {
        repoRoot: wt, worktreePath: wt, caseId: "plan-revert-2", stage: "plan", round: 1, nowMs: t0 + 3000,
      });
      expect(ctrl.state.get(wt)?.displayName).toBe("💡 Alpha");

      store.upsertCase(makeCase({ caseId: "plan-revert-2", worktreePath: wt, status: "approve" }));
      await settleWorktreeBadge(store, ctrl.orca, {
        repoRoot: wt, worktreePath: wt, caseId: "plan-revert-2", outcome: "clear",
      });
      expect(ctrl.state.get(wt)?.displayName).toBe("Alpha");
      expect(store.getSetting(leaseKeyForWorktree(wt))).toBeNull();
    } finally {
      store.close();
    }
  });

  it("preserves a user-pinned fixed name matching originalDisplayName in extractUserBaselineFromCurrent", () => {
    const autoLease: WorktreeBadgeLease = {
      worktreePath: "/repo/wt-pin",
      worktreeId: "r1::/repo/wt-pin",
      caseId: "plan-pin",
      stage: "plan",
      round: 1,
      originalDisplayName: "feature/pin",
      originalDisplayNameMode: "auto",
      decoratedDisplayName: "💡 feature/pin",
      appliedPrefix: "💡 ",
      markedUnread: false,
      updatedAt: "2026-12-16T02:14:30.000Z",
      expiresAt: "2026-12-16T02:44:30.000Z",
    };
    expect(extractUserBaselineFromCurrent("feature/pin", "fixed", autoLease)).toEqual({
      originalDisplayName: "feature/pin",
      originalDisplayNameMode: "fixed",
    });
    expect(computeRestoredWorktreeDisplay("feature/pin", autoLease)).toEqual({ action: "noop" });
  });

  it.skipIf(process.platform === "win32")("maps Orca CLI displayNameMode 'automatic' to 'auto' and 'fixed' to 'fixed' from real worktree show payloads", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-orca-mode-"));
    const fakeOrca = join(tmpDir, "fake-orca.mjs");
    try {
      // Fixture mirrors live `orca worktree show --json` output on Orca 1.4.310.
      writeFileSync(fakeOrca, [
        "#!/usr/bin/env node",
        "const args = process.argv.slice(2);",
        "const wtIdx = args.indexOf('--worktree');",
        "const sel = wtIdx >= 0 ? args[wtIdx + 1] : '';",
        "const isAuto = sel.includes('auto-wt');",
        "const payload = {",
        "  id: 'aee8a73d-fe00-4893-8287-ae27a7952916',",
        "  ok: true,",
        "  result: {",
        "    worktree: {",
        "      id: isAuto ? 'repo1::/repo/auto-wt' : 'repo1::/repo/fixed-wt',",
        "      path: isAuto ? '/repo/auto-wt' : '/repo/fixed-wt',",
        "      displayName: isAuto ? 'main' : 'Custom label',",
        "      displayNameMode: isAuto ? 'automatic' : 'fixed',",
        "      isUnread: false,",
        "    },",
        "  },",
        "};",
        "process.stdout.write(JSON.stringify(payload) + '\\n');",
      ].join("\n"), "utf8");
      chmodSync(fakeOrca, 0o755);

      const port = new OrcaCliPort({ cliBin: fakeOrca });
      const autoInfo = await port.getWorktreeInfo("path:/repo/auto-wt");
      expect(autoInfo).toEqual({
        id: "repo1::/repo/auto-wt",
        path: "/repo/auto-wt",
        displayName: "main",
        displayNameMode: "auto",
        isUnread: false,
      });

      const fixedInfo = await port.getWorktreeInfo("path:/repo/fixed-wt");
      expect(fixedInfo).toEqual({
        id: "repo1::/repo/fixed-wt",
        path: "/repo/fixed-wt",
        displayName: "Custom label",
        displayNameMode: "fixed",
        isUnread: false,
      });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
