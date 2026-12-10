import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { clearDelegationProbeCache, runDelegationScriptProbe } from "../../src/adapters/probe/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { handleV1Status } from "../../src/apps/cli/commands/status-report-cmd.js";
import { buildV1PanelSnapshot } from "../../src/apps/plugin/v1-panel-service.js";
import { grantBoundedDelegationLease, syncPresenceMirror } from "../../src/apps/shared/delegation-state.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import {
  evaluateDelegationPep,
  findForbiddenRepoDelegationKeys,
  isValidIanaTimezone,
  isWithinQuietWindow,
  parseAvailabilityScriptOutput,
  parseDurationMs,
  parseUntilMs,
  resolveDelegationConfig,
  resolveDelegationRoute,
} from "../../src/kernel/delegation.js";
import type { OrcaPort, OrcaSendMessageRequest, OrcaWorkerStartRequest } from "../../src/ports/orca.js";

function initGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "owlgate-del-repo-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  writeFileSync(join(dir, "src.ts"), "export const v = 1;\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  return dir;
}

function extractConclusionPath(specPath: string): string {
  const text = readFileSync(specPath, "utf8");
  const m = /conclusion_path:\s*`([^`]+)`/.exec(text);
  if (!m?.[1]) throw new Error("conclusion_path missing in spec");
  return m[1];
}

describe("Bounded delegation kernel, probe, mirror hygiene, and CLI lifecycle", () => {
  const l2Rules = loadL2RulesFromYaml(join(process.cwd(), "policy", "l2-rules.yaml"));
  const glob = new PicomatchGlobMatcher();

  it("parses durations, clocks, DST-safe until targets, quiet windows, and script outputs", () => {
    expect(parseDurationMs("30m")).toBe(30 * 60_000);
    expect(parseDurationMs("2h")).toBe(2 * 3_600_000);
    expect(parseDurationMs("1d")).toBe(86_400_000);
    expect(parseDurationMs("0m")).toBeNull();
    expect(parseDurationMs("abc")).toBeNull();

    expect(isValidIanaTimezone("Asia/Shanghai")).toBe(true);
    expect(isValidIanaTimezone("America/New_York")).toBe(true);
    expect(isValidIanaTimezone("Not/A_Zone")).toBe(false);

    // 2026-03-08 is US spring-forward DST day in America/New_York (02:00 -> 03:00).
    const beforeDstMs = Date.parse("2026-03-08T05:30:00.000Z"); // 00:30 EST
    const until0900 = parseUntilMs("09:00", "America/New_York", beforeDstMs);
    expect(until0900).not.toBeNull();
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(until0900!));
    expect(parts.find((p) => p.type === "hour")?.value).toBe("09");
    expect(parts.find((p) => p.type === "minute")?.value).toBe("00");

    // Cross-midnight quiet window 23:00-08:30 Asia/Shanghai
    const qw = { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" };
    expect(isWithinQuietWindow(Date.parse("2026-12-08T15:30:00.000Z"), qw)).toBe(true); // 23:30 CST
    expect(isWithinQuietWindow(Date.parse("2026-12-09T00:15:00.000Z"), qw)).toBe(true); // 08:15 CST
    expect(isWithinQuietWindow(Date.parse("2026-12-09T02:00:00.000Z"), qw)).toBe(false); // 10:00 CST

    // Same-day window 12:00-14:00 UTC
    const lunch = { start: "12:00", end: "14:00", timezone: "UTC" };
    expect(isWithinQuietWindow(Date.parse("2026-12-08T13:00:00.000Z"), lunch)).toBe(true);
    expect(isWithinQuietWindow(Date.parse("2026-12-08T14:00:00.000Z"), lunch)).toBe(false);

    expect(parseAvailabilityScriptOutput("online\n")).toEqual({ state: "online", reason: null });
    expect(parseAvailabilityScriptOutput("resting")).toEqual({ state: "resting", reason: null });
    expect(parseAvailabilityScriptOutput("default")).toEqual({ state: "default", reason: null });
    expect(parseAvailabilityScriptOutput('{"state":"resting","reason":"National holiday"}')).toEqual({
      state: "resting",
      reason: "National holiday",
    });
    expect(parseAvailabilityScriptOutput("maybe")).toBeNull();
    expect(parseAvailabilityScriptOutput("")).toBeNull();
  });

  it("enforces deterministic PEP and route priority (lease > script > quiet_window > online)", () => {
    const basePolicy: OwlGatePolicy = {
      version: 1,
      delegation: {
        enabled: true,
        quiet_window: { start: "23:00", end: "08:30", timezone: "Asia/Shanghai" },
        script: "/tmp/probe.mjs",
        allowed_paths: ["src/**"],
      },
      roles: { oracle: [], reviewer: [] },
      rules: [{ default: null, then: { action: "review" } }],
    };
    const baseCfg = resolveDelegationConfig(basePolicy);
    expect(baseCfg.enabled).toBe(true);

    expect(findForbiddenRepoDelegationKeys({ delegation: { enabled: false, quiet_window: null, script: "/x" } })).toEqual([
      "delegation.quiet_window",
      "delegation.script",
    ]);

    const nowMs = Date.parse("2026-12-08T16:00:00.000Z"); // 00:00 CST (in quiet window)
    const liveLease = {
      leaseId: "lease-1",
      scopeType: "repo" as const,
      repo: "matrix7095/owlgate",
      maxDecisions: 2,
      usedDecisions: 0,
      grantedAt: new Date(nowMs - 60_000).toISOString(),
      expiresAt: new Date(nowMs + 3_600_000).toISOString(),
    };

    // Route priority: active lease beats script=online
    const byLease = resolveDelegationRoute({
      policy: basePolicy,
      activeLease: liveLease,
      scriptProbe: { ok: true, state: "online", reason: "working" },
      nowMs,
    });
    expect(byLease.presence).toBe("resting");
    expect(byLease.route).toBe("lease");
    expect(byLease.allowOracleDecide).toBe(true);

    // Without lease, script=online overrides quiet window
    const byScriptOnline = resolveDelegationRoute({
      policy: basePolicy,
      activeLease: null,
      scriptProbe: { ok: true, state: "online", reason: "on-call" },
      nowMs,
    });
    expect(byScriptOnline.presence).toBe("online");
    expect(byScriptOnline.route).toBe("script_online");
    expect(byScriptOnline.allowOracleDecide).toBe(false);

    // Without lease, script=default falls back to quiet window (resting)
    const byScriptDefault = resolveDelegationRoute({
      policy: basePolicy,
      activeLease: null,
      scriptProbe: { ok: true, state: "default", reason: "workday" },
      nowMs,
    });
    expect(byScriptDefault.presence).toBe("resting");
    expect(byScriptDefault.route).toBe("quiet_window");
    expect(byScriptDefault.allowOracleDecide).toBe(true);

    // PEP checks: allowed_paths rejection, L2 rejection, exhausted lease budget
    const outsideAllowed = evaluateDelegationPep(
      { policy: basePolicy, activeLease: liveLease, affectedPaths: ["docs/readme.md"], nowMs },
      l2Rules,
      glob,
    );
    expect(outsideAllowed.allowed).toBe(false);
    expect(outsideAllowed.blockedBy).toBe("allowed_paths");

    const l2Hit = evaluateDelegationPep(
      { policy: basePolicy, activeLease: liveLease, affectedPaths: ["auth/login.ts"], nowMs },
      l2Rules,
      glob,
    );
    expect(l2Hit.allowed).toBe(false);
    expect(l2Hit.blockedBy).toBe("l2_risk");

    const exhausted = evaluateDelegationPep(
      { policy: basePolicy, activeLease: { ...liveLease, usedDecisions: 2 }, affectedPaths: ["src/app.ts"], nowMs },
      l2Rules,
      glob,
    );
    expect(exhausted.allowed).toBe(false);
    expect(exhausted.blockedBy).toBe("lease_budget");

    const okPep = evaluateDelegationPep(
      { policy: basePolicy, activeLease: liveLease, affectedPaths: ["src/app.ts"], nowMs },
      l2Rules,
      glob,
    );
    expect(okPep.allowed).toBe(true);
  });

  it("clears legacy sticky settings.presence=resting and expired leases across status & snapshot (Oracle P1)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-p1-"));
    const dbPath = join(dir, "v1.sqlite");
    const globalPolicyPath = join(dir, "global-policy.yaml");
    writeFileSync(globalPolicyPath, "version: 1\n", "utf8");
    const prevEnv = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
    process.env["OWLGATE_GLOBAL_POLICY_PATH"] = globalPolicyPath;
    try {
      const store = new SqliteV1Store(dbPath);
      store.setSetting("presence", "resting");
      const mirrored = syncPresenceMirror(store, Date.parse("2026-12-08T10:00:00.000Z"));
      expect(mirrored).toBeNull();
      expect(store.getSetting("presence")).toBe("online");

      // Grant a 1h lease, verify resting before expiry, online after expiry
      const t0 = Date.parse("2026-12-08T10:00:00.000Z");
      const granted = grantBoundedDelegationLease({
        store,
        policy: null,
        scopeType: "global",
        repo: null,
        forDuration: "1h",
        nowMs: t0,
      });
      expect(granted.ok).toBe(true);
      expect(store.getSetting("presence")).toBe("resting");
      store.close();

      const fakeOrca = {
        log: () => {},
        host: { call: async () => null },
        panels: { handle: () => {}, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      };

      const snapActive = await buildV1PanelSnapshot(fakeOrca as never, { v1DbPath: dbPath, nowMs: t0 + 30 * 60_000 });
      expect(snapActive.presence).toBe("resting");
      expect(snapActive.delegation?.activeLease?.leaseId).toBe(granted.ok ? granted.lease.leaseId : "");

      const snapExpired = await buildV1PanelSnapshot(fakeOrca as never, { v1DbPath: dbPath, nowMs: t0 + 2 * 3_600_000 });
      expect(snapExpired.presence).toBe("online");
      expect(snapExpired.delegation?.activeLease).toBeNull();

      // Re-check DB mirror and handleV1Status
      const statusRes = handleV1Status({ positionals: ["status"], flags: new Map(), json: true }, { cwd: dir, v1DbPath: dbPath });
      expect(statusRes.exitCode).toBe(0);
      expect(statusRes.output.data?.["presence"]).toBe("online");
      const verifyStore = new SqliteV1Store(dbPath);
      expect(verifyStore.getSetting("presence")).toBe("online");
      verifyStore.close();
    } finally {
      if (prevEnv === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevEnv;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("executes custom availability script probes with JSON/plain parsing, caching, and fail-safe errors", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-probe-"));
    clearDelegationProbeCache();
    try {
      const okScript = join(dir, "ok.mjs");
      writeFileSync(okScript, '#!/usr/bin/env node\nconsole.log(JSON.stringify({ state: "resting", reason: "holiday" }));\n', "utf8");
      chmodSync(okScript, 0o755);

      const res1 = await runDelegationScriptProbe({ script: okScript, timezone: "Asia/Shanghai", bypassCache: true });
      expect(res1.ok).toBe(true);
      expect(res1.state).toBe("resting");
      expect(res1.reason).toBe("holiday");

      // Failing script returns ok=false (caller falls back fail-safe to default window)
      const badScript = join(dir, "bad.mjs");
      writeFileSync(badScript, "#!/usr/bin/env node\nprocess.exit(2);\n", "utf8");
      chmodSync(badScript, 0o755);
      const resBad = await runDelegationScriptProbe({ script: badScript, timezone: "Asia/Shanghai", bypassCache: true });
      expect(resBad.ok).toBe(false);
      expect(resBad.error).toBeTruthy();

      // Invalid output returns ok=false
      const garbageScript = join(dir, "garbage.mjs");
      writeFileSync(garbageScript, '#!/usr/bin/env node\nconsole.log("nonsense");\n', "utf8");
      chmodSync(garbageScript, 0o755);
      const resGarbage = await runDelegationScriptProbe({ script: garbageScript, timezone: "Asia/Shanghai", bypassCache: true });
      expect(resGarbage.ok).toBe(false);
    } finally {
      clearDelegationProbeCache();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("runs CLI presence, oracle decide (PEP/confidence/compensation), decide-review --accept/--rollback, and report", async () => {
    const repoDir = initGitRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-del-cli-"));
    const dbPath = join(stateDir, "v1.sqlite");
    const globalPolicyPath = join(stateDir, "global-policy.yaml");
    writeFileSync(
      globalPolicyPath,
      [
        "version: 1",
        "roles:",
        "  oracle:",
        "    - { agent: claude, model: claude-opus-5-5, effort: high }",
        "  reviewer:",
        "    - { agent: codex, model: gpt-6.2-astra, effort: high }",
        "rules:",
        "  - when: { risk: L2 }",
        "    then: { action: human }",
        "  - default:",
        "    then: { action: review }",
      ].join("\n") + "\n",
      "utf8",
    );
    const prevGlobalEnv = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
    process.env["OWLGATE_GLOBAL_POLICY_PATH"] = globalPolicyPath;

    try {
      // 1. Grant a bounded lease via CLI
      const grantRes = await runCli(["presence", "resting", "--for", "2h", "--repo", "--max-decisions", "3"], {
        cwd: repoDir,
        v1DbPath: dbPath,
      });
      expect(grantRes.exitCode).toBe(0);
      expect(grantRes.output.data?.["presence"]).toBe("resting");

      const statusRes = await runCli(["presence", "status"], { cwd: repoDir, v1DbPath: dbPath });
      expect(statusRes.exitCode).toBe(0);
      expect(statusRes.output.data?.["presence"]).toBe("resting");
      expect(statusRes.output.data?.["activeLease"]).toBeTruthy();

      // 2. PEP L2 block on oracle decide: exit 3, zero Oracle dispatch, records human case
      let orcaDispatches = 0;
      const makeMockOrca = (conclusionFactory: (baseSha: string) => Record<string, unknown>): Partial<OrcaPort> => ({
        listInstalledAgents: async () => [
          { id: "claude", name: "Claude" },
          { id: "codex", name: "Codex" },
        ],
        listModels: async (a) =>
          a === "claude"
            ? [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }]
            : [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        listAgents: async () => [{ agent: "codex", state: "working" }],
        showTerminal: async (h) => ({ handle: h, status: "running" }),
        closeTerminal: async (h) => ({ ok: true, handle: h }),
        sendMessage: async (_req: OrcaSendMessageRequest) => ({ ok: true, messageId: "msg-1" }),
        workerStart: async (req: OrcaWorkerStartRequest) => {
          orcaDispatches += 1;
          const conclusionPath = extractConclusionPath(req.specPath);
          const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, encoding: "utf8" }).trim();
          writeFileSync(conclusionPath, JSON.stringify(conclusionFactory(baseSha), null, 2), "utf8");
          return {
            status: "ready" as const,
            recoverableStartUnknown: false,
            runId: req.runId ?? `run-${orcaDispatches}`,
            taskId: `task-${orcaDispatches}`,
            dispatchId: `disp-${orcaDispatches}`,
            terminal: req.terminal ?? `term-${orcaDispatches}`,
            state: "ready",
            keptOpen: true,
            notes: ["ready"],
          };
        },
        workerRead: async (req) => ({
          ok: true,
          dispatchId: req.dispatchId,
          workerState: "succeeded",
          dispatchState: "completed",
          activity: "done",
          outcome: "succeeded",
          attention: [],
        }),
      });

      const l2OptionsPath = join(stateDir, "l2-options.yaml");
      writeFileSync(
        l2OptionsPath,
        [
          "question: Rotate token format?",
          "affected_paths:",
          "  - auth/session.ts",
          "options:",
          "  - id: opt_a",
          "    label: Rotate token format",
          "  - id: opt_b",
          "    label: Keep token format",
        ].join("\n") + "\n",
        "utf8",
      );
      const l2Res = await runCli(["oracle", "decide", l2OptionsPath], {
        cwd: repoDir,
        v1DbPath: dbPath,
        orca: makeMockOrca(() => ({ kind: "decide", result: "DECIDE", option_id: "opt_a" })) as OrcaPort,
      });
      expect(l2Res.exitCode).toBe(3);
      expect(orcaDispatches).toBe(0);

      // 3. Low confidence is downgraded to ESCALATE_HUMAN (exit 3)
      const okOptionsPath = join(stateDir, "ok-options.yaml");
      writeFileSync(
        okOptionsPath,
        [
          "question: Pick lookup structure",
          "affected_paths:",
          "  - src.ts",
          "options:",
          "  - id: opt_a",
          "    label: Use cache map",
          "  - id: opt_b",
          "    label: Use array scan",
        ].join("\n") + "\n",
        "utf8",
      );
      const lowConfRes = await runCli(["oracle", "decide", okOptionsPath], {
        cwd: repoDir,
        v1DbPath: dbPath,
        orca: makeMockOrca((baseSha) => ({
          kind: "decide",
          result: "DECIDE",
          option_id: "opt_a",
          confidence: "low",
          rationale: "uncertain trade-off",
          rollback_plan: `git revert ${baseSha}..HEAD`,
          compensation: { kind: "git_revert", summary: `git revert ${baseSha}..HEAD`, base_sha: baseSha },
        })) as OrcaPort,
      });
      expect(lowConfRes.exitCode).toBe(3);
      expect(lowConfRes.output.data?.["result"]).toBe("ESCALATE_HUMAN");
      expect(orcaDispatches).toBe(1);

      // 4. L2-matching compensation.command is rejected to ESCALATE_HUMAN
      const badCompRes = await runCli(["oracle", "decide", okOptionsPath], {
        cwd: repoDir,
        v1DbPath: dbPath,
        orca: makeMockOrca(() => ({
          kind: "decide",
          result: "DECIDE",
          option_id: "opt_a",
          confidence: "high",
          rationale: "clear choice",
          rollback_plan: "git push --force origin main",
          compensation: { kind: "command", summary: "force push", command: "git push --force origin main" },
        })) as OrcaPort,
      });
      expect(badCompRes.exitCode).toBe(3);
      expect(badCompRes.output.data?.["result"]).toBe("ESCALATE_HUMAN");

      // 5. High confidence valid DECIDE succeeds, increments lease usage, and supports decide-review --rollback
      const decideRes = await runCli(["oracle", "decide", okOptionsPath], {
        cwd: repoDir,
        v1DbPath: dbPath,
        orca: makeMockOrca((baseSha) => ({
          kind: "decide",
          result: "DECIDE",
          option_id: "opt_a",
          confidence: "high",
          rationale: "Map lookup is cleaner and reversible",
          rollback_plan: `git revert ${baseSha}..HEAD`,
          compensation: { kind: "git_revert", summary: `git revert ${baseSha}..HEAD`, base_sha: baseSha },
        })) as OrcaPort,
      });
      expect(decideRes.exitCode).toBe(0);
      expect(decideRes.output.data?.["result"]).toBe("DECIDE");
      expect(decideRes.output.data?.["option_id"]).toBe("opt_a");
      const decidedCaseId = String(decideRes.output.data?.["caseId"]);

      // Make a commit after the decision so git_revert has a real commit to revert
      writeFileSync(join(repoDir, "src.ts"), "export const v = 2;\n", "utf8");
      execFileSync("git", ["add", "src.ts"], { cwd: repoDir });
      execFileSync("git", ["commit", "-m", "apply opt_a"], { cwd: repoDir, stdio: "ignore" });

      // Report lists the pending delegation decision
      const reportRes = await runCli(["report", "--since", "2020-01-01T00:00:00Z"], {
        cwd: repoDir,
        v1DbPath: dbPath,
      });
      expect(reportRes.exitCode).toBe(0);
      const reportDecisions = (reportRes.output.data?.["delegationDecisions"] ?? []) as Array<{ caseId: string }>;
      expect(reportDecisions.some((d) => d.caseId === decidedCaseId)).toBe(true);

      // Dirty worktree refuses rollback safely
      writeFileSync(join(repoDir, "dirty.txt"), "uncommitted\n", "utf8");
      const dirtyRb = await runCli(["decide-review", decidedCaseId, "--rollback"], { cwd: repoDir, v1DbPath: dbPath });
      expect(dirtyRb.exitCode).toBe(2);
      rmSync(join(repoDir, "dirty.txt"));

      // Clean worktree executes git_revert cleanly and marks rolled_back
      const cleanRb = await runCli(["decide-review", decidedCaseId, "--rollback"], { cwd: repoDir, v1DbPath: dbPath });
      expect(cleanRb.exitCode).toBe(0);
      expect(readFileSync(join(repoDir, "src.ts"), "utf8")).toBe("export const v = 1;\n");

      // Second decision -> accept via decide-review --accept
      const decideRes2 = await runCli(["oracle", "decide", okOptionsPath], {
        cwd: repoDir,
        v1DbPath: dbPath,
        orca: makeMockOrca((baseSha) => ({
          kind: "decide",
          result: "DECIDE",
          option_id: "opt_b",
          confidence: "medium",
          rationale: "Array scan avoids extra map",
          rollback_plan: `git revert ${baseSha}..HEAD`,
          compensation: { kind: "git_revert", summary: `git revert ${baseSha}..HEAD`, base_sha: baseSha },
        })) as OrcaPort,
      });
      expect(decideRes2.exitCode).toBe(0);
      const caseId2 = String(decideRes2.output.data?.["caseId"]);
      const acceptRes = await runCli(["decide-review", caseId2, "--accept"], { cwd: repoDir, v1DbPath: dbPath });
      expect(acceptRes.exitCode).toBe(0);

      // Revoke lease via presence online -> back to online
      const revokeRes = await runCli(["presence", "online"], { cwd: repoDir, v1DbPath: dbPath });
      expect(revokeRes.exitCode).toBe(0);
      expect(revokeRes.output.data?.["presence"]).toBe("online");
    } finally {
      if (prevGlobalEnv === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobalEnv;
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
