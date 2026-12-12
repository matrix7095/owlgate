import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { CLI_COMMAND_SPECS, getCommandKnownFlags } from "../../src/apps/cli/command-spec.js";
import { handleBadge } from "../../src/apps/cli/commands/badge-cmd.js";
import {
  leaseKeyForWorktree, reconcileWorktreeBadges, reconcileWorktreeBadgesIfNeeded,
} from "../../src/apps/cli/worktree-badge-service.js";
import type { WorktreeBadgeLease } from "../../src/kernel/worktree-badge.js";
import type { OrcaPort } from "../../src/ports/orca.js";
import type { CaseRecord } from "../../src/ports/store.js";
import { checkDocsConsistency, extractDocumentedCliInvocations } from "../../tools/showcase-sync.js";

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

      expect(await reconcileWorktreeBadgesIfNeeded(store, resolveOrca, { nowMs })).toBe(1);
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
      const defChk = spawnSync(process.execPath, [script, "--check"], { encoding: "utf8" });
      expect(defChk.status).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
