import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { formatCliStdout, runCli } from "../../src/apps/cli/index.js";
import type { OrcaPort } from "../../src/ports/orca.js";
import { formatQuotaWindows, intFlag, sanitizeTerminalLine } from "../../src/apps/cli/text-format.js";
import { isPlainObject as isPlainRecord } from "../../src/kernel/utils.js";
import { ORCA_TERMINAL_REQUIRED_MSG } from "../../src/usecases/desk.js";

function initTempGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "owlgate-cli-ux-"));
  runGit(dir, ["init", "-b", "main"]);
  runGit(dir, ["config", "user.name", "OwlGate Test"]);
  runGit(dir, ["config", "user.email", "test@owlgate.local"]);
  writeFileSync(join(dir, "index.ts"), "export const v = 1;\n", "utf8");
  runGit(dir, ["add", "."]);
  runGit(dir, ["commit", "-m", "init"]);
  return dir;
}

const fakeOrca: Partial<OrcaPort> = {
  listInstalledAgents: async () => [
    { id: "codex", name: "Codex" },
    { id: "claude", name: "Claude" },
  ],
  listModels: async (agent: string) =>
    agent === "codex"
      ? [{ agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high"] as const }]
      : [{ agent: "claude", model: "claude-opus-5-5", family: "claude", efforts: ["xhigh"] as const }],
  listRateLimits: async () => [
    { agent: "codex", status: "ok" as const, session: { usedPercent: 20, remainingPct: 80 } },
    { agent: "claude", status: "ok" as const, weekly: { usedPercent: 10, remainingPct: 90 } },
  ],
  listAgents: async () => [],
};

describe("src/apps/cli/text-format shared helpers", () => {
  it("validates integer flags without leaking NaN and checks bounds", () => {
    expect(intFlag(parseCliArgs([]).flags, "max-decisions")).toEqual({ ok: true, value: undefined });
    expect(intFlag(parseCliArgs(["--max-decisions", "5"]).flags, "max-decisions", { min: 1 })).toEqual({
      ok: true,
      value: 5,
    });
    for (const bad of [
      ["--max-decisions", "abc"],
      ["--max-decisions", "1.5"],
      ["--max-decisions", "0"],
      ["--max-decisions", "-3"],
      ["--max-decisions"],
      ["--max-decisions="],
    ]) {
      const res = intFlag(parseCliArgs(bad).flags, "max-decisions", { min: 1 });
      expect(res.ok, bad.join(" ")).toBe(false);
      if (!res.ok) {
        expect(res.message).not.toContain("NaN");
      }
    }
    const overMax = intFlag(parseCliArgs(["--days", "4000"]).flags, "days", { min: 1, max: 3650 });
    expect(overMax.ok).toBe(false);
  });

  it("sanitizes terminal control characters, narrows plain records, and formats quota windows uniformly", () => {
    expect(ORCA_TERMINAL_REQUIRED_MSG).toContain("ORCA_TERMINAL_HANDLE");
    expect(sanitizeTerminalLine("ok\x1b[31m\u202e\u2028end")).toBe("ok [31m  end");
    expect(isPlainRecord({ a: 1 })).toBe(true);
    expect(isPlainRecord(null)).toBe(false);
    expect(isPlainRecord([1, 2])).toBe(false);

    expect(formatQuotaWindows(null)).toBe("unknown");
    expect(formatQuotaWindows({}, { fallback: "none" })).toBe("none");
    expect(formatQuotaWindows({ sessionRemainingPct: 80, weeklyRemainingPct: 50 })).toBe(
      "session 80% remaining, weekly 50% remaining",
    );
    expect(
      formatQuotaWindows({
        session: { remainingPct: 96 },
        weekly: { remainingPct: 13 },
        monthly: { remainingPct: 40 },
      }),
    ).toBe("session 96% remaining, weekly 13% remaining, monthly 40% remaining");
  });
});

describe("owlgate why and policy test interactive vs non-interactive parity", () => {
  it("keeps non-interactive `why` stdout as JSON while rendering human plainText with no-ledger lead line interactively", async () => {
    const repo = initTempGitRepo();
    const dbPath = join(repo, "owlgate.v1.sqlite");
    const headSha = runGit(repo, ["rev-parse", "HEAD"]);
    try {
      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase({
          caseId: "rev-stored",
          role: "reviewer",
          kind: "review",
          repo: "local/repo",
          branch: "main",
          worktreePath: repo,
          status: "pass",
          round: 1,
          baseSha: null,
          lastReviewedSha: headSha,
          planPath: null,
          planHash: null,
          createdAt: "2026-12-10T00:00:00Z",
          updatedAt: "2026-12-10T00:01:00Z",
        });
        store.upsertRound({
          caseId: "rev-stored",
          round: 1,
          headSha,
          trigger: "manual",
          ruleIndex: 2,
          reason: "Matched rule #2",
          agent: "codex",
          model: "gpt-6.2-astra",
          effort: "high",
          family: "openai",
          orcaRunId: null,
          orcaTaskId: null,
          orcaDispatchId: null,
          terminalHandle: null,
          sessionId: null,
          result: JSON.stringify({ verdict: "PASS" }),
          startedAt: "2026-12-10T00:00:00Z",
          endedAt: "2026-12-10T00:01:00Z",
        });
      } finally {
        store.close();
      }

      const baseCtx = { cwd: repo, v1DbPath: dbPath, orca: fakeOrca, env: {} };
      const ttyCtx = { ...baseCtx, reviewProgress: () => {} };

      const storeNonTty = await runCli(["why", "rev-stored"], baseCtx);
      expect(storeNonTty.exitCode).toBe(0);
      expect(storeNonTty.plainText).toBeUndefined();
      expect(() => JSON.parse(formatCliStdout(storeNonTty))).not.toThrow();

      const storeTty = await runCli(["why", "rev-stored"], ttyCtx);
      expect(storeTty.plainText).toContain("owlgate why · rev-stored");
      expect(storeTty.plainText).toContain("Decision: pass (rule #2)");
      expect(storeTty.output).toEqual(storeNonTty.output);

      const policyJsonRes = await runCli(["policy", "test", "--json"], baseCtx);
      const stdinText = JSON.stringify(policyJsonRes.output);
      const stdinNonTty = await runCli(["why"], { ...baseCtx, stdinText });
      expect(stdinNonTty.plainText).toBeUndefined();
      const stdinTty = await runCli(["why"], { ...ttyCtx, stdinText });
      expect(stdinTty.plainText).toContain("Decision:");
      expect(stdinTty.output).toEqual(stdinNonTty.output);

      const missNonTty = await runCli(["why", "nonexistent-case"], baseCtx);
      expect(missNonTty.exitCode).toBe(0);
      expect(missNonTty.plainText).toBeUndefined();
      expect(missNonTty.output.warnings?.[0]).toContain('No record found for "nonexistent-case" in local ledger');

      const missTty = await runCli(["why", "nonexistent-case"], ttyCtx);
      expect(missTty.plainText?.split("\n")[0]).toBe(
        'No ledger record for "nonexistent-case" — showing current workspace policy preview:',
      );
      expect(missTty.plainText).toContain("Reviewer policy · Decision:");
      expect(missTty.output).toEqual(missNonTty.output);

      const missJsonInTty = await runCli(["why", "nonexistent-case", "--json"], ttyCtx);
      expect(missJsonInTty.plainText).toBeUndefined();
      expect(missJsonInTty.output).toEqual(missNonTty.output);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("renders explain view in interactive `policy test` while keeping non-interactive and `--json` payloads untouched", async () => {
    const repo = initTempGitRepo();
    try {
      writeFileSync(join(repo, "index.ts"), "export const v = 2;\n", "utf8");
      const baseCtx = { cwd: repo, orca: fakeOrca, env: {} };
      const ttyCtx = { ...baseCtx, reviewProgress: () => {} };

      const nonTty = await runCli(["policy", "test"], baseCtx);
      expect(nonTty.exitCode).toBe(0);
      expect(nonTty.plainText).toBeUndefined();
      expect(nonTty.output.data?.["explanation"]).toBeUndefined();

      const tty = await runCli(["policy", "test"], ttyCtx);
      expect(tty.exitCode).toBe(0);
      expect(tty.plainText).toContain("Preview · working tree · 1 file");
      expect(tty.plainText).toContain("Quota: session 80% remaining");
      expect(tty.plainText).toContain("Review scope is determined at dispatch. No review was started.");
      expect(tty.output).toEqual(nonTty.output);

      const jsonInTty = await runCli(["policy", "test", "--json"], ttyCtx);
      expect(jsonInTty.plainText).toBeUndefined();
      expect(jsonInTty.output).toEqual(nonTty.output);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe("quotas, presence integer validation, and guidance recovery hints", () => {
  it("formats single-account, multi-pool Antigravity, no-window, and unavailable agent quotas consistently", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-quotas-fmt-"));
    try {
      const res = await runCli(["quotas"], {
        cwd: dir,
        orca: {
          listInstalledAgents: async () => [
            { id: "claude", name: "Claude" },
            { id: "antigravity", name: "Antigravity" },
            { id: "codex", name: "Codex" },
            { id: "gemini", name: "Gemini" },
          ],
          listRateLimits: async () => [
            {
              agent: "claude",
              status: "ok",
              session: { remainingPct: 96, usedPercent: 4 },
              weekly: { remainingPct: 13, usedPercent: 87 },
            },
            {
              agent: "antigravity",
              status: "ok",
              pools: [
                {
                  poolId: "gemini",
                  label: "Gemini",
                  session: { remainingPct: 95, usedPercent: 5 },
                  weekly: { remainingPct: 15, usedPercent: 85 },
                },
                {
                  poolId: "claude-gpt",
                  label: "Claude/GPT",
                },
              ],
            },
            { agent: "codex", status: "ok" },
            { agent: "gemini", status: "unavailable" },
          ],
        },
      });
      expect(res.exitCode).toBe(0);
      expect(res.plainText).toContain("- claude: session 96% remaining, weekly 13% remaining");
      expect(res.plainText).toContain(
        "- antigravity: Gemini (session 95% remaining, weekly 15% remaining), Claude/GPT (none)",
      );
      expect(res.plainText).toContain("- codex: ok (no window data)");
      expect(res.plainText).toContain("- gemini: unavailable");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects non-integer `--max-decisions` with INVALID_LEASE_ARGS (exit 2) and no NaN message", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-maxdec-"));
    const dbPath = join(dir, "presence.sqlite");
    try {
      for (const bad of ["abc", "0", "-2"]) {
        const res = await runCli(["presence", "resting", "--for", "2h", "--max-decisions", bad, "--json"], {
          cwd: dir,
          v1DbPath: dbPath,
        });
        expect(res.exitCode).toBe(2);
        expect(res.output.error?.code).toBe("INVALID_LEASE_ARGS");
        expect(res.output.error?.message).not.toContain("NaN");
        expect(res.output.error?.next_command).toBe("owlgate presence --help");
      }
      for (const sub of ["resting", "online"]) {
        const huge = await runCli(["presence", sub, "--for", "99999999999d", "--json"], { cwd: dir, v1DbPath: dbPath });
        expect(huge.exitCode, sub).toBe(2);
        expect(huge.output.error?.code, sub).toBe("INVALID_LEASE_ARGS");
        expect(huge.output.error?.message, sub).toContain("at most 36500d");
      }
      const badAgent = await runCli(["guidance", "install", "--agent", "bogus", "--json"], {
        cwd: dir,
        v1DbPath: join(dir, "guidance.sqlite"),
      });
      expect(badAgent.exitCode).toBe(2);
      expect(badAgent.output.error?.code).toBe("UNSUPPORTED_AGENT");
      expect(badAgent.output.error?.message).toContain("alias: agy");
      expect(badAgent.output.error?.next_command).toBe("owlgate guidance status");
      expect(existsSync(join(dir, "guidance.sqlite"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
