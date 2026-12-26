import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { CLI_COMMAND_SPECS, getCommandKnownFlags } from "../../src/apps/cli/command-spec.js";
import { handleBadge } from "../../src/apps/cli/commands/badge-cmd.js";
import { handleV1Report, handleV1StatusAsync } from "../../src/apps/cli/commands/status-report-cmd.js";
import { wrapReportLine } from "../../src/apps/cli/commands/report-output.js";
import { leaseKeyForWorktree, reconcileWorktreeBadges, reconcileWorktreeBadgesIfNeeded } from "../../src/usecases/badge.js";
import type { WorktreeBadgeLease } from "../../src/kernel/worktree-badge.js";
import type { OrcaPort } from "../../src/ports/orca.js";
import type { CaseRecord } from "../../src/ports/store.js";
import { checkDocsConsistency, extractDocumentedCliInvocations } from "../../tools/showcase-sync.js";
import { sourceRoot } from "../helpers/source-root.js";

function makeCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  const now = "2026-12-10T00:00:00.000Z";
  return {
    caseId: "rev-1", role: "reviewer", kind: "review", repo: "owner/repo", branch: "feat/a",
    worktreePath: "/repo/wt-a", status: "pass", round: 1, baseSha: "aaa1111", lastReviewedSha: "bbb2222",
    planPath: null, planHash: null, createdAt: now, updatedAt: now, ...overrides,
  };
}

function makeLease(overrides: Partial<WorktreeBadgeLease> = {}): WorktreeBadgeLease {
  return {
    worktreePath: "/repo/wt-a", worktreeId: "wt-id-a", caseId: "rev-1", stage: "review", round: 1,
    originalDisplayName: "wt-a", originalDisplayNameMode: "auto", decoratedDisplayName: "🔦 wt-a",
    markedUnread: false, updatedAt: "2026-12-10T00:00:00.000Z", expiresAt: "2026-12-10T02:00:00.000Z",
    ...overrides,
  };
}

function makeStubOrca(overrides: Partial<OrcaPort> = {}): OrcaPort {
  return {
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
    ...overrides,
  };
}

function makePng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

describe("worktree-badge-service single-pass reconcile & shared resolver", () => {
  it("uses one prefix scan and caches store.getCase across leases sharing a caseId, resolving Orca lazily", async () => {
    const store = new SqliteV1Store(":memory:");
    try {
      store.upsertCase(makeCase({ caseId: "rev-shared", status: "pass" }));
      store.upsertCase(makeCase({ caseId: "rev-running", status: "running" }));
      const nowMs = Date.parse("2026-12-10T00:05:00.000Z");

      // Running leases only -> no Orca resolution needed, getCase deduplicated per caseId
      store.setSetting(leaseKeyForWorktree("/repo/wt-r1"), JSON.stringify(makeLease({ worktreePath: "/repo/wt-r1", worktreeId: "id-r1", caseId: "rev-running" })));
      store.setSetting(leaseKeyForWorktree("/repo/wt-r2"), JSON.stringify(makeLease({ worktreePath: "/repo/wt-r2", worktreeId: "id-r2", caseId: "rev-running" })));
      store.setSetting(leaseKeyForWorktree("/repo/wt-corrupt"), "{not-json");

      const listSpy = vi.spyOn(store, "listSettingsByPrefix");
      const getCaseSpy = vi.spyOn(store, "getCase");
      const resolveOrca = vi.fn<() => OrcaPort>();

      expect(await reconcileWorktreeBadgesIfNeeded(store, resolveOrca, { nowMs })).toBe(0);
      expect(listSpy).toHaveBeenCalledTimes(1);
      expect(getCaseSpy).toHaveBeenCalledTimes(1);
      expect(resolveOrca).not.toHaveBeenCalled();
      expect(store.getSetting(leaseKeyForWorktree("/repo/wt-corrupt"))).toBeNull();

      // Now add two stale leases sharing rev-shared (one with null worktreeId to verify no duplicate path fallback)
      listSpy.mockClear();
      getCaseSpy.mockClear();
      store.setSetting(leaseKeyForWorktree("/repo/wt-s1"), JSON.stringify(makeLease({ worktreePath: "/repo/wt-s1", worktreeId: "missing-id", caseId: "rev-shared" })));
      store.setSetting(leaseKeyForWorktree("/repo/wt-s2"), JSON.stringify(makeLease({ worktreePath: "/repo/wt-s2", worktreeId: "path:/repo/wt-s2", caseId: "rev-shared" })));

      const getInfoCalls: string[] = [];
      const setCalls: string[] = [];
      const orca = makeStubOrca({
        getWorktreeInfo: async (selector) => {
          getInfoCalls.push(selector);
          if (selector === "id:missing-id") return null;
          if (selector === "path:/repo/wt-s1") return { id: "real-s1", path: "/repo/wt-s1", displayName: "🔦 wt-a", displayNameMode: "fixed" };
          return null;
        },
        setWorktreeDisplay: async (req) => { setCalls.push(req.worktree); return true; },
      });
      resolveOrca.mockReturnValue(orca);

      // wt-s2 has no Orca record and no directory on disk, so its lease is dropped too
      expect(await reconcileWorktreeBadgesIfNeeded(store, resolveOrca, { nowMs })).toBe(2);
      expect(listSpy).toHaveBeenCalledTimes(1);
      // 2 unique caseIds (rev-running + rev-shared) across 4 leases
      expect(getCaseSpy).toHaveBeenCalledTimes(2);
      expect(resolveOrca).toHaveBeenCalledTimes(1);
      // wt-s1 falls back id:missing-id -> path:/repo/wt-s1; wt-s2 already uses path:/repo/wt-s2 so only 1 call
      expect(getInfoCalls).toEqual(["id:missing-id", "path:/repo/wt-s1", "path:/repo/wt-s2"]);
      expect(setCalls).toEqual(["id:real-s1"]);
    } finally {
      store.close();
    }
  });

  it("preserves reconcileWorktreeBadges early return when Orca display methods are unavailable", async () => {
    const store = new SqliteV1Store(":memory:");
    try {
      const corruptKey = leaseKeyForWorktree("/repo/wt-corrupt");
      store.setSetting(corruptKey, "{bad");
      const minimalOrca = makeStubOrca();
      expect(await reconcileWorktreeBadges(store, minimalOrca)).toBe(0);
      expect(store.getSetting(corruptKey)).toBe("{bad");
    } finally {
      store.close();
    }
  });
});

describe("badge-cmd fail-fast validation", () => {
  it("rejects invalid subcommands and arguments with next_command before creating the SQLite DB", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-badge-failfast-"));
    const dbPath = join(tmp, "never-created.sqlite");
    try {
      for (const [argv, code, nextCmd] of [
        [["badge", "bogus"], "INVALID_SUBCOMMAND", "owlgate badge --help"],
        [["badge", "style", "neon"], "INVALID_BADGE_STYLE", "owlgate badge style --help"],
        [["badge", "set", "--enabled", "maybe"], "INVALID_BADGE_ENABLED", "owlgate badge set --help"],
        [["badge", "set", "--style", "neon"], "INVALID_BADGE_STYLE", "owlgate badge set --help"],
        [["badge", "set"], "MISSING_BADGE_ARGS", "owlgate badge set --help"],
      ] as const) {
        const res = await handleBadge(parseCliArgs(argv), { cwd: tmp, v1DbPath: dbPath });
        expect(res.exitCode).toBe(2);
        expect(res.output.error).toMatchObject({ code, next_command: nextCmd });
      }
      expect(existsSync(dbPath)).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("tools/showcase-sync spec-driven flag validation", () => {
  it("validates real README.md, README.zh-CN.md, and skills/owlgate/SKILL.md against CLI_COMMAND_SPECS", () => {
    const root = process.cwd();
    const manifest = JSON.parse(readFileSync(join(root, "orca-plugin.json"), "utf8")) as {
      description?: unknown; icon?: unknown; cover?: { path?: unknown; alt?: unknown };
    };
    const res = checkDocsConsistency({
      cliCommands: Object.keys(CLI_COMMAND_SPECS),
      commandSpecs: CLI_COMMAND_SPECS,
      getCommandKnownFlags,
      readmeEn: readFileSync(join(root, "README.md"), "utf8"),
      readmeZh: readFileSync(join(root, "README.zh-CN.md"), "utf8"),
      usageEn: readFileSync(join(root, "docs/guide/usage.md"), "utf8"),
      usageZh: readFileSync(join(root, "docs/guide/usage.zh-CN.md"), "utf8"),
      skillDoc: readFileSync(join(root, "skills/owlgate/SKILL.md"), "utf8"),
      manifest,
      iconPng: readFileSync(join(root, String(manifest.icon))),
      coverPng: readFileSync(join(root, String(manifest.cover?.path))),
    });
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it("catches unknown flags, wrong-subcommand flags, and unknown SKILL commands while handling pipes and alternations", () => {
    const invs = extractDocumentedCliInvocations([
      "```bash",
      "owlgate policy test --json | owlgate why",
      "owlgate decide-review <id> --accept|--rollback",
      "owlgate report --since <iso> | --days <n>",
      "```",
    ].join("\n"));
    expect(invs).toEqual([
      { command: "policy", rawSubcommand: "test", flags: ["json"] },
      { command: "why", flags: [] },
      { command: "decide-review", flags: ["accept", "rollback"] },
      { command: "report", flags: ["since", "days"] },
    ]);

    const res = checkDocsConsistency({
      cliCommands: ["report", "oracle", "presence"],
      commandSpecs: CLI_COMMAND_SPECS,
      getCommandKnownFlags,
      readmeEn: [
        "# OwlGate",
        "| `owlgate report --bogus-table` | report |",
        "| `owlgate oracle plan <f>` | oracle |",
        "| `owlgate presence show --repo-root <d>` | presence |",
        "```bash",
        "owlgate report --typo-fence",
        "```",
        "<!-- owlgate:showcase-synced 4.1.0 -->",
      ].join("\n"),
      readmeZh: "`owlgate report` `owlgate oracle` `owlgate presence`",
      skillDoc: [
        "```bash",
        "owlgate oracle decide opts.yaml --note wrong-sub",
        "owlgate ghost-cmd --json",
        "```",
      ].join("\n"),
      manifest: { description: "desc", icon: "a.png", cover: { path: "c.png", alt: "alt" } },
      iconPng: makePng(256, 256),
      coverPng: makePng(1600, 1000),
    });
    expect(res.ok).toBe(false);
    expect(res.errors).toContain("README.md documents unknown flag `--bogus-table` for `owlgate report`.");
    expect(res.errors).toContain("README.md documents unknown flag `--typo-fence` for `owlgate report`.");
    expect(res.errors).toContain("skills/owlgate/SKILL.md documents unknown flag `--note` for `owlgate oracle decide`.");
    expect(res.errors).toContain("skills/owlgate/SKILL.md references unknown command `owlgate ghost-cmd`.");
  });

  it("loads CLI_COMMAND_SPECS and getCommandKnownFlags from --repo for --check and --brief under bare Node", () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-showcase-repo-"));
    try {
      for (const dir of ["src/apps/cli", "docs/guide", "assets"]) mkdirSync(join(tmp, dir), { recursive: true });
      writeFileSync(join(tmp, "package.json"), JSON.stringify({ name: "owlgate", version: "4.1.1" }));
      writeFileSync(join(tmp, "src/apps/cli/command-spec.ts"), [
        `export const CLI_COMMAND_SPECS = { init: { name: "init" }, "extra-cmd": { name: "extra-cmd" } };`,
        `export function getCommandKnownFlags(cmd: string) { return cmd === "init" ? ["json", "help", "target-only"] : ["json", "help"]; }`,
      ].join("\n"));
      writeFileSync(join(tmp, "README.md"), "# OwlGate\n\n`owlgate init --target-only`\n\n<!-- owlgate:showcase-synced 4.1.0 -->\n");
      writeFileSync(join(tmp, "README.zh-CN.md"), "# OwlGate\n\n`owlgate init --target-only`\n");
      writeFileSync(join(tmp, "ARCHITECTURE.md"), "`owlgate init`\n");
      writeFileSync(join(tmp, "docs/guide/getting-started.md"), "`owlgate init`\n");
      writeFileSync(join(tmp, "orca-plugin.json"), JSON.stringify({ description: "d", icon: "assets/i.png", cover: { path: "assets/c.png", alt: "a" } }));
      writeFileSync(join(tmp, "assets/i.png"), makePng(256, 256));
      writeFileSync(join(tmp, "assets/c.png"), makePng(1600, 1000));
      execFileSync("git", ["init", "-q"], { cwd: tmp });
      const script = join(process.cwd(), "tools/showcase-sync.ts");
      const chk = spawnSync(process.execPath, [script, "--check", "--json", "--repo", tmp], { encoding: "utf8" });
      expect(chk.status).toBe(1);
      const chkJson = JSON.parse(chk.stdout) as { ok: boolean; errors: string[] };
      expect(chkJson.ok).toBe(false);
      expect(chkJson.errors.some((e) => e.includes("owlgate extra-cmd"))).toBe(true);
      expect(chkJson.errors.some((e) => e.includes("target-only"))).toBe(false);
      const brief = spawnSync(process.execPath, [script, "--brief", "--repo", tmp], { encoding: "utf8" });
      expect(brief.status).toBe(0);
      const briefJson = JSON.parse(brief.stdout) as { docsCheck: { ok: boolean; errors: string[] } };
      expect(briefJson.docsCheck.ok).toBe(false);
      expect(briefJson.docsCheck.errors.some((e) => e.includes("owlgate extra-cmd"))).toBe(true);
      expect(briefJson.docsCheck.errors.some((e) => e.includes("target-only"))).toBe(false);
      const defChk = spawnSync(process.execPath, [join(sourceRoot(), "tools/showcase-sync.ts"), "--check"], { encoding: "utf8" });
      expect(defChk.status).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("status-report-cmd single store open, report grouping, and line wrapping", () => {
  it("opens SqliteV1Store once in handleV1StatusAsync and computes worktreeDiff via runGitRaw", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-status-single-db-"));
    const repo = join(tmp, "repo"), dbPath = join(tmp, "state.sqlite");
    try {
      for (const g of [["init", "-b", "main", repo], ["-C", repo, "config", "user.email", "t@e.com"], ["-C", repo, "config", "user.name", "T"]]) {
        execFileSync("git", g, { stdio: "ignore" });
      }
      writeFileSync(join(repo, "a.ts"), "export const a = 1;\n");
      execFileSync("git", ["-C", repo, "add", "."], { stdio: "ignore" });
      execFileSync("git", ["-C", repo, "commit", "-m", "init"], { stdio: "ignore" });
      writeFileSync(join(repo, "a.ts"), "export const a = 2;\n");

      const closeSpy = vi.spyOn(SqliteV1Store.prototype, "close");
      const res = await handleV1StatusAsync(parseCliArgs(["status"]), { cwd: repo, v1DbPath: dbPath, env: { OWLGATE_GLOBAL_POLICY_PATH: join(tmp, "g.yaml") } });
      expect(res.exitCode).toBe(0);
      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(res.output.data?.["worktreeDiff"]).toMatchObject({ scope: "working", files: 1 });
      expect(res.plainText).toContain("Worktree diff: working (1 file(s), +1/-1)");
      closeSpy.mockRestore();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("groups plan coverage, skips, and soft-landed plans under their own sections and wraps >120-char lines", () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-report-fmt-"));
    const dbPath = join(tmp, "report.sqlite");
    try {
      const store = new SqliteV1Store(dbPath);
      const now = new Date().toISOString();
      const earlier = new Date(Date.now() - 60_000).toISOString();
      const baseRound = { trigger: "manual" as const, ruleIndex: 1, effort: null, orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null };
      try {
        store.upsertCase(makeCase({ caseId: "plan-1", role: "oracle", kind: "plan", round: 2, branch: "feat/a", worktreePath: tmp, status: "approve", planPath: "/tmp/p.md", planHash: "h1", createdAt: earlier, updatedAt: now }));
        store.upsertRound({ ...baseRound, caseId: "plan-1", round: 2, headSha: null, reason: "soft", agent: "claude", model: "opus", family: "claude", result: JSON.stringify({ result: "APPROVE", plan_hash: "h1", soft_landed: true, plan_max_rounds: 2 }), startedAt: earlier, endedAt: earlier });
        store.upsertFinding({ caseId: "plan-1", findingId: "P1", firstRound: 1, lastRound: 2, severity: "blocker", file: "Design", line: null, claim: "Watchpoint claim detail", status: "open", dispute: null, rulingReason: null });
        store.upsertCase(makeCase({ caseId: "rev-pass", branch: "feat/a", worktreePath: tmp, status: "pass", planPath: "/tmp/p.md", planHash: "h1", createdAt: now, updatedAt: now }));
        store.upsertRound({ ...baseRound, caseId: "rev-pass", round: 1, headSha: "bbb", reason: "ok", agent: "codex", model: "gpt-6", family: "openai", result: JSON.stringify({ verdict: "PASS" }), startedAt: now, endedAt: now });
        store.upsertCase(makeCase({ caseId: "rev-skip", branch: "feat/skip", worktreePath: tmp, status: "skipped", createdAt: now, updatedAt: now }));
        store.upsertRound({ ...baseRound, caseId: "rev-skip", round: 1, headSha: "ccc", reason: "User skipped: urgent", agent: null, model: null, family: null, result: JSON.stringify({ skipped: true }), startedAt: now, endedAt: now });
        store.upsertCase(makeCase({ caseId: "rev-hum", branch: "feat/hum", worktreePath: tmp, status: "human", createdAt: now, updatedAt: now }));
      } finally {
        store.close();
      }
      const res = handleV1Report(parseCliArgs(["report"]), { cwd: tmp, v1DbPath: dbPath });
      expect(res.exitCode).toBe(0);
      const text = res.plainText ?? "";
      const lines = text.trimEnd().split("\n");
      expect(lines[1]).toContain("Needs attention");
      expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(120);
      const revIdx = text.indexOf("- Reviewer:");
      const planIdx = text.indexOf("- Plan coverage:");
      const oracleIdx = text.indexOf("- Oracle:");
      const humanIdx = text.indexOf("- Human attention needed: 1");
      expect(text.indexOf("Skipped feat/skip")).toBeGreaterThan(revIdx);
      expect(text.indexOf("Skipped feat/skip")).toBeLessThan(planIdx);
      expect(text.indexOf("feat/a: planned plan-1")).toBeGreaterThan(planIdx);
      expect(text.indexOf("feat/a: planned plan-1")).toBeLessThan(oracleIdx);
      expect(text.indexOf("Soft-landed plan plan-1")).toBeGreaterThan(oracleIdx);
      expect(text.indexOf("Soft-landed plan plan-1")).toBeLessThan(humanIdx);
      expect(text.slice(humanIdx)).toContain("Human needed [reviewer/review] feat/hum (rev-hum)");
      expect(text.slice(humanIdx)).not.toContain("planned plan-1");
      expect(text.slice(humanIdx)).not.toContain("Skipped feat/skip");
      expect(wrapReportLine("  · " + "x".repeat(130))).toHaveLength(1);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
