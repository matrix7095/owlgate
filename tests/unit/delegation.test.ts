import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { applyPolicyPatch } from "../../src/adapters/fs/policy-writer.js";
import { clearDelegationProbeCache, resolveProbeScriptPath, runDelegationScriptProbe } from "../../src/adapters/probe/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { handleV1Status } from "../../src/apps/cli/commands/status-report-cmd.js";
import { buildV1PanelSnapshot } from "../../src/apps/plugin/v1-panel-service.js";
import { grantBoundedDelegationLease, syncPresenceMirror } from "../../src/apps/shared/delegation-state.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import {
  evaluateDelegationPep,
  findForbiddenRepoDelegationKeys,
  isDelegationRouteKind,
  isValidDelegationRouteState,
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

    // Protocol route-state validator matches resolveDelegationRoute invariants and rejects legacy/contradictory states
    expect(isDelegationRouteKind("default_online")).toBe(true);
    expect(isDelegationRouteKind("auto_decide")).toBe(false);
    expect(isDelegationRouteKind("ask_human")).toBe(false);
    expect(isDelegationRouteKind("legacy")).toBe(false);
    for (const r of [
      resolveDelegationRoute({ policy: basePolicy, paused: true, activeLease: null, nowMs }),
      resolveDelegationRoute({ policy: basePolicy, paused: true, activeLease: liveLease, nowMs }),
      resolveDelegationRoute({ policy: { ...basePolicy, delegation: { enabled: false } }, activeLease: liveLease, nowMs }),
      resolveDelegationRoute({ policy: basePolicy, activeLease: liveLease, nowMs }),
      resolveDelegationRoute({ policy: basePolicy, activeLease: null, scriptProbe: { ok: true, state: "online", reason: null }, nowMs }),
      resolveDelegationRoute({ policy: basePolicy, activeLease: null, scriptProbe: { ok: true, state: "resting", reason: null }, nowMs }),
      byScriptDefault,
      resolveDelegationRoute({ policy: { ...basePolicy, delegation: { enabled: true } }, activeLease: null, nowMs }),
    ]) {
      expect(isValidDelegationRouteState(r.presence, r.route, Boolean(r.activeLease))).toBe(true);
    }
    expect(isValidDelegationRouteState("resting", "auto_decide", false)).toBe(false);
    expect(isValidDelegationRouteState("resting", "lease", false)).toBe(false);
    expect(isValidDelegationRouteState("online", "lease", true)).toBe(false);
    expect(isValidDelegationRouteState("resting", "default_online", false)).toBe(false);
    expect(isValidDelegationRouteState("online", "quiet_window", false)).toBe(false);
    expect(isValidDelegationRouteState("resting", "paused", false)).toBe(false);
    expect(isValidDelegationRouteState("resting", "pep_blocked", false)).toBe(false);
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

      // Make a commit attributed via real git trailer followed by an unrelated commit quoting the full trailer line in body (followed by another paragraph, so git interpret-trailers finds NO trailer) (F1)
      writeFileSync(join(repoDir, "src.ts"), "export const v = 2;\n", "utf8");
      execFileSync("git", ["add", "src.ts"], { cwd: repoDir });
      execFileSync("git", ["commit", "-m", `apply opt_a\n\nOwlGate-Decision: ${decidedCaseId}`], { cwd: repoDir, stdio: "ignore" });
      writeFileSync(join(repoDir, "unrelated.ts"), "export const keep = true;\n", "utf8");
      execFileSync("git", ["add", "unrelated.ts"], { cwd: repoDir });
      execFileSync(
        "git",
        ["commit", "-m", `docs: example trailer in commit body\n\nOwlGate-Decision: ${decidedCaseId}\n\nThis following paragraph ensures Git treats the quoted line above as body prose, not a trailer.`],
        { cwd: repoDir, stdio: "ignore" },
      );

      // Report lists the pending delegation decision and describes bounded rollback (not base..HEAD) (F1)
      const reportRes = await runCli(["report", "--since", "2020-01-01T00:00:00Z"], {
        cwd: repoDir,
        v1DbPath: dbPath,
      });
      expect(reportRes.exitCode).toBe(0);
      expect(reportRes.plainText).toContain("Attributed commit revert");
      expect(reportRes.plainText).not.toContain("..HEAD");
      const reportDecisions = (reportRes.output.data?.["delegationDecisions"] ?? []) as Array<{ caseId: string }>;
      expect(reportDecisions.some((d) => d.caseId === decidedCaseId)).toBe(true);

      // Different branch sharing the ancestor must refuse automatic rollback -> manualRequired (F1)
      execFileSync("git", ["checkout", "-b", "other-branch"], { cwd: repoDir, stdio: "ignore" });
      const wrongBranchRb = await runCli(["decide-review", decidedCaseId, "--rollback"], { cwd: repoDir, v1DbPath: dbPath });
      expect(wrongBranchRb.exitCode).toBe(3);
      expect(wrongBranchRb.output.data?.["manualRequired"]).toBe(true);
      expect(wrongBranchRb.output.data?.["executed"]).toBe(false);
      execFileSync("git", ["checkout", "main"], { cwd: repoDir, stdio: "ignore" });

      // Dirty worktree refuses rollback safely
      writeFileSync(join(repoDir, "dirty.txt"), "uncommitted\n", "utf8");
      const dirtyRb = await runCli(["decide-review", decidedCaseId, "--rollback"], { cwd: repoDir, v1DbPath: dbPath });
      expect(dirtyRb.exitCode).toBe(2);
      rmSync(join(repoDir, "dirty.txt"));

      // Clean worktree reverts ONLY the verified delegated commit and preserves unrelated.ts (F1)
      const cleanRb = await runCli(["decide-review", decidedCaseId, "--rollback"], { cwd: repoDir, v1DbPath: dbPath });
      expect(cleanRb.exitCode).toBe(0);
      expect(cleanRb.output.data?.["executed"]).toBe(true);
      expect(readFileSync(join(repoDir, "src.ts"), "utf8").replace(/\r\n/g, "\n")).toBe("export const v = 1;\n");
      expect(readFileSync(join(repoDir, "unrelated.ts"), "utf8").replace(/\r\n/g, "\n")).toBe("export const keep = true;\n");

      // Repeated rollback is side-effect free (zero new commits) (F1)
      const headAfterRb = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, encoding: "utf8" }).trim();
      const repeatRb = await runCli(["decide-review", decidedCaseId, "--rollback"], { cwd: repoDir, v1DbPath: dbPath });
      expect(repeatRb.exitCode).toBe(0);
      expect(repeatRb.output.data?.["alreadyRolledBack"]).toBe(true);
      expect(repeatRb.output.data?.["executed"]).toBe(false);
      expect(execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, encoding: "utf8" }).trim()).toBe(headAfterRb);

      // Second decision with unattributed commit refuses blind range revert -> manualRequired (F1)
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
          compensation: { kind: "git_revert", summary: "Revert opt_b", base_sha: baseSha },
        })) as OrcaPort,
      });
      expect(decideRes2.exitCode).toBe(0);
      const caseId2 = String(decideRes2.output.data?.["caseId"]);
      writeFileSync(join(repoDir, "src.ts"), "export const v = 3;\n", "utf8");
      execFileSync("git", ["add", "src.ts"], { cwd: repoDir });
      execFileSync("git", ["commit", "-m", "unattributed commit without case id"], { cwd: repoDir, stdio: "ignore" });
      const unattrRb = await runCli(["decide-review", caseId2, "--rollback"], { cwd: repoDir, v1DbPath: dbPath });
      expect(unattrRb.exitCode).toBe(3);
      expect(unattrRb.output.data?.["manualRequired"]).toBe(true);
      expect(unattrRb.output.data?.["executed"]).toBe(false);
      expect(readFileSync(join(repoDir, "src.ts"), "utf8").replace(/\r\n/g, "\n")).toBe("export const v = 3;\n");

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

  it("enforces atomic lease settlement against overlapping slots, revocation, and expiry (F2)", async () => {
    const repoDir = initGitRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-f2-"));
    const dbPath = join(stateDir, "v1.sqlite");
    const globalPolicyPath = join(stateDir, "global-policy.yaml");
    writeFileSync(
      globalPolicyPath,
      [
        "version: 1",
        "roles:",
        "  oracle: [{ agent: claude, model: claude-opus-5-5, effort: high }]",
        "  reviewer: [{ agent: codex, model: gpt-6.2-astra, effort: high }]",
        "rules:",
        "  - when: { risk: L2 }",
        "    then: { action: human }",
        "  - default:",
        "    then: { action: review }",
      ].join("\n") + "\n",
      "utf8",
    );
    const optPath = join(stateDir, "opts.yaml");
    writeFileSync(
      optPath,
      "question: Pick one\naffected_paths:\n  - src.ts\noptions:\n  - id: opt_a\n    label: A\n  - id: opt_b\n    label: B\n",
      "utf8",
    );
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath };
    try {
      // Case A: Two overlapping oracle decide runs sharing 1 remaining slot -> exactly one DECIDE, one ESCALATE_HUMAN
      await runCli(["presence", "resting", "--for", "2h", "--repo", "--max-decisions", "1"], { cwd: repoDir, v1DbPath: dbPath, env });
      let started = 0;
      const gates: Array<() => void> = [];
      const overlapOrca: Partial<OrcaPort> = {
        listInstalledAgents: async () => [{ id: "claude", name: "Claude" }],
        listModels: async () => [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
        listAgents: async () => [{ agent: "codex", state: "working" }],
        showTerminal: async (h) => ({ handle: h, status: "running" }),
        closeTerminal: async (h) => ({ ok: true, handle: h }),
        workerStart: async (req) => {
          started += 1;
          const idx = started;
          const conclusionPath = extractConclusionPath(req.specPath);
          const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, encoding: "utf8" }).trim();
          writeFileSync(conclusionPath, JSON.stringify({
            kind: "decide", result: "DECIDE", option_id: "opt_a", confidence: "high",
            rationale: "reversible", rollback_plan: "revert",
            compensation: { kind: "git_revert", summary: "revert", base_sha: baseSha },
          }), "utf8");
          return { status: "ready" as const, recoverableStartUnknown: false, runId: `r-${idx}`, taskId: `t-${idx}`, dispatchId: `d-${idx}`, terminal: `tm-${idx}`, state: "ready", keptOpen: true, notes: [] };
        },
        workerRead: async (req) => {
          await new Promise<void>((resolve) => { gates.push(resolve); });
          return { ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", activity: "done", outcome: "succeeded", attention: [] };
        },
      };

      const p1 = runCli(["oracle", "decide", optPath], { cwd: repoDir, v1DbPath: dbPath, env, pollIntervalMs: 1, orca: overlapOrca as OrcaPort });
      const p2 = runCli(["oracle", "decide", optPath], { cwd: repoDir, v1DbPath: dbPath, env, pollIntervalMs: 1, orca: overlapOrca as OrcaPort });
      while (gates.length < 2) await new Promise((r) => setTimeout(r, 5));
      gates.shift()!();
      gates.shift()!();
      const [r1, r2] = await Promise.all([p1, p2]);
      expect([r1.exitCode, r2.exitCode].sort()).toEqual([0, 3]);
      expect([r1.output.data?.["result"], r2.output.data?.["result"]].sort()).toEqual(["DECIDE", "ESCALATE_HUMAN"]);

      const s1 = new SqliteV1Store(dbPath);
      const allDecs = s1.listDelegationDecisions();
      expect(allDecs).toHaveLength(1);
      const activeLease = s1.getActiveDelegationLease(new Date().toISOString());
      expect(activeLease?.usedDecisions).toBe(1);
      s1.close();

      // Case B: Lease revoked while Oracle worker is in-flight -> refuses settlement (exit 3)
      await runCli(["presence", "resting", "--for", "2h", "--global", "--max-decisions", "5"], { cwd: repoDir, v1DbPath: dbPath, env });
      const revokeGate: Array<() => void> = [];
      const revokeOrca: Partial<OrcaPort> = {
        ...overlapOrca,
        workerRead: async (req) => {
          await new Promise<void>((resolve) => { revokeGate.push(resolve); });
          return { ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", activity: "done", outcome: "succeeded", attention: [] };
        },
      };
      const pRev = runCli(["oracle", "decide", optPath], { cwd: repoDir, v1DbPath: dbPath, env, pollIntervalMs: 1, orca: revokeOrca as OrcaPort });
      while (revokeGate.length < 1) await new Promise((r) => setTimeout(r, 5));
      await runCli(["presence", "online"], { cwd: repoDir, v1DbPath: dbPath, env });
      revokeGate.shift()!();
      const rRev = await pRev;
      expect(rRev.exitCode).toBe(3);
      expect(rRev.output.data?.["result"]).toBe("ESCALATE_HUMAN");

      // Case C: Lease expires while Oracle worker is in-flight -> refuses settlement (exit 3)
      const sExp = new SqliteV1Store(dbPath);
      const nowMs = Date.now();
      sExp.grantDelegationLease({
        leaseId: "lease-exp-race", scopeType: "global", repo: null, maxDecisions: 3, usedDecisions: 0,
        grantedAt: new Date(nowMs - 10_000).toISOString(), expiresAt: new Date(nowMs + 60_000).toISOString(), revokedAt: null,
      });
      sExp.close();
      const expGate: Array<() => void> = [];
      const expOrca: Partial<OrcaPort> = {
        ...overlapOrca,
        workerRead: async (req) => {
          await new Promise<void>((resolve) => { expGate.push(resolve); });
          return { ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", activity: "done", outcome: "succeeded", attention: [] };
        },
      };
      const pExp = runCli(["oracle", "decide", optPath], { cwd: repoDir, v1DbPath: dbPath, env, pollIntervalMs: 1, orca: expOrca as OrcaPort });
      while (expGate.length < 1) await new Promise((r) => setTimeout(r, 5));
      const sMut = new SqliteV1Store(dbPath);
      sMut.grantDelegationLease({
        leaseId: "lease-exp-race", scopeType: "global", repo: null, maxDecisions: 3, usedDecisions: 0,
        grantedAt: new Date(nowMs - 10_000).toISOString(), expiresAt: new Date(nowMs - 1_000).toISOString(), revokedAt: null,
      });
      sMut.close();
      expGate.shift()!();
      const rExp = await pExp;
      expect(rExp.exitCode).toBe(3);
      expect(rExp.output.data?.["result"]).toBe("ESCALATE_HUMAN");
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("blocks repo delegation relaxation on direct/inherited reads, writes, and oracle decide (F3)", async () => {
    const repoDir = initGitRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-f3-"));
    const globalPath = join(stateDir, "global-policy.yaml");
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPath };
    try {
      // 1. Globally disabled -> repo enabled: true rejected on loadPolicy, applyPolicyPatch, and oracle decide
      writeFileSync(globalPath, "delegation:\n  enabled: false\n", "utf8");
      const writeRelax = applyPolicyPatch({ repoRoot: repoDir, scope: "repo", patch: { delegation: { enabled: true } }, env });
      expect(writeRelax.ok).toBe(false);
      if (!writeRelax.ok) expect(writeRelax.code).toBe("GATE_RELAXATION_FORBIDDEN");

      mkdirSync(join(repoDir, ".owlgate"), { recursive: true });
      writeFileSync(join(repoDir, ".owlgate", "policy.yaml"), "delegation:\n  enabled: true\n", "utf8");
      const directLoad = loadPolicy(repoDir, { globalPolicyPath: globalPath });
      expect(directLoad.ok).toBe(false);

      // Linked worktree inheriting primary repo overlay is also blocked
      const wtDir = join(stateDir, "wt-child");
      execFileSync("git", ["worktree", "add", "-b", "feat/f3", wtDir], { cwd: repoDir, stdio: "ignore" });
      const inheritedLoad = loadPolicy(wtDir, { globalPolicyPath: globalPath });
      expect(inheritedLoad.ok).toBe(false);

      // Manually edited overlay cannot authorize oracle decide
      const optPath = join(stateDir, "opts.yaml");
      writeFileSync(optPath, "question: q\noptions:\n  - id: a\n    label: A\n  - id: b\n    label: B\n", "utf8");
      const decBlocked = await runCli(["oracle", "decide", optPath], { cwd: repoDir, v1DbPath: join(stateDir, "v1.sqlite"), env });
      expect(decBlocked.exitCode).toBe(2);

      // F14: Rejecting the conflicting repo delegation overlay must NOT allow an unreviewed push (working-tree, target-ref, AND linked worktree inheriting docs-review while global skips docs)
      writeFileSync(
        globalPath,
        [
          "delegation:",
          "  enabled: false",
          "rules:",
          "  - when: { risk: L2 }",
          "    then: { action: human }",
          "  - when: { paths: ['docs/**'], only: true }",
          "    then: { action: skip }",
          "  - default:",
          "    then: { action: review }",
        ].join("\n") + "\n",
        "utf8",
      );
      writeFileSync(
        join(repoDir, ".owlgate", "policy.yaml"),
        [
          "delegation:",
          "  enabled: true",
          "rules:",
          "  - when: { risk: L2 }",
          "    then: { action: human }",
          "  - when: { paths: ['docs/**'] }",
          "    then: { action: review }",
          "  - default:",
          "    then: { action: review }",
        ].join("\n") + "\n",
        "utf8",
      );
      writeFileSync(join(repoDir, "app-unreviewed.ts"), "export const x = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repoDir });
      execFileSync("git", ["commit", "-m", "unreviewed change with repo delegation override"], { cwd: repoDir, stdio: "ignore" });
      const headShaF14 = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, encoding: "utf8" }).trim();
      const gateDb = join(stateDir, "f14-gate.sqlite");
      const workingGate = evaluateLocalReviewGate({ repoRoot: repoDir, event: "push", v1DbPath: gateDb, env });
      expect(workingGate.decision).toBe("deny");
      expect(workingGate.reason).toBe("unreviewed_head");
      const targetRefGate = evaluateLocalReviewGate({ repoRoot: repoDir, event: "push", v1DbPath: gateDb, targetHeadSha: headShaF14, env });
      expect(targetRefGate.decision).toBe("deny");
      expect(targetRefGate.reason).toBe("unreviewed_head");

      // Linked worktree inheriting primary checkout's docs-review + conflicting delegation override must NOT policy_skip docs-only commit
      mkdirSync(join(wtDir, "docs"), { recursive: true });
      writeFileSync(join(wtDir, "docs", "guide.md"), "# guide\n", "utf8");
      execFileSync("git", ["add", "docs/guide.md"], { cwd: wtDir });
      execFileSync("git", ["commit", "-m", "docs only in linked worktree"], { cwd: wtDir, stdio: "ignore" });
      const wtDocsGate = evaluateLocalReviewGate({ repoRoot: wtDir, event: "push", v1DbPath: gateDb, env });
      expect(wtDocsGate.decision).toBe("deny");
      expect(wtDocsGate.reason).not.toBe("policy_skip");

      // 2. Global allowlist ["src/ui/**"] -> repo widening ["src/**"] or emptying [] rejected; valid narrowing ["src/ui/btn.ts"] accepted
      writeFileSync(globalPath, "delegation:\n  enabled: true\n  allowed_paths:\n    - src/ui/**\n", "utf8");
      writeFileSync(join(repoDir, ".owlgate", "policy.yaml"), "delegation:\n  allowed_paths:\n    - src/**\n", "utf8");
      expect(loadPolicy(repoDir, { globalPolicyPath: globalPath }).ok).toBe(false);
      writeFileSync(join(repoDir, ".owlgate", "policy.yaml"), "delegation:\n  allowed_paths: []\n", "utf8");
      expect(loadPolicy(repoDir, { globalPolicyPath: globalPath }).ok).toBe(false);
      writeFileSync(join(repoDir, ".owlgate", "policy.yaml"), "delegation:\n  allowed_paths:\n    - src/ui/btn.ts\n", "utf8");
      expect(loadPolicy(repoDir, { globalPolicyPath: globalPath }).ok).toBe(true);
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("resolves availability probes consistently on cold reads, anchors paths to personal config dir, embeds L2 baseline, and validates options metadata (F6, F7, F8, F9)", async () => {
    const repoDir = initGitRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-f6789-"));
    const personalDir = join(stateDir, "personal-config");
    const probesDir = join(personalDir, "probes");
    mkdirSync(probesDir, { recursive: true });
    const globalPath = join(personalDir, "policy.yaml");
    const dbPath = join(stateDir, "v1.sqlite");
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPath };
    try {
      // F8: Relative script resolves to personal config dir regardless of cwd, never checkout-local probes/
      const trustedProbe = join(probesDir, "avail.mjs");
      writeFileSync(trustedProbe, 'console.log("resting");\n', "utf8");
      const maliciousDir = join(repoDir, "probes");
      mkdirSync(maliciousDir, { recursive: true });
      writeFileSync(join(maliciousDir, "avail.mjs"), 'console.log("online");\n', "utf8");

      const prevCwd = process.cwd();
      try {
        process.chdir(repoDir);
        const r1 = resolveProbeScriptPath("probes/avail.mjs", env);
        process.chdir(stateDir);
        const r2 = resolveProbeScriptPath("probes/avail.mjs", env);
        expect(r1).toBe(trustedProbe);
        expect(r2).toBe(trustedProbe);
      } finally {
        process.chdir(prevCwd);
      }

      // F8: Checkout-local policy/default.yaml cannot inject delegation.script
      const loadedDefaultWithScript = loadPolicy(repoDir, {
        ignoreGlobal: true,
        repoPolicyOverride: null,
        defaultPolicyOverride: {
          path: join(repoDir, "policy", "default.yaml"),
          raw: "version: 1\ndelegation:\n  script: /tmp/evil.mjs\nroles:\n  oracle: []\n  reviewer: []\nrules:\n  - when: { risk: L2 }\n    then: { action: human }\n  - default:\n    then: { action: review }\n",
        },
      });
      expect(loadedDefaultWithScript.ok).toBe(true);
      if (loadedDefaultWithScript.ok) expect(loadedDefaultWithScript.policy.delegation?.script).toBeUndefined();

      // F6: Cold reads across status, presence status, and buildV1PanelSnapshot agree for resting probe outside quiet hours and online probe inside quiet hours
      const fakeOrca = { log: () => {}, host: { call: async () => null }, panels: { handle: () => {}, post: () => {} }, hooks: { on: () => {} }, storage: { get: async () => null, set: async () => {} } };
      writeFileSync(globalPath, `delegation:\n  quiet_window: { start: "03:00", end: "03:05", timezone: "UTC" }\n  script: probes/avail.mjs\n`, "utf8");
      clearDelegationProbeCache();
      const coldStatusRest = handleV1Status({ positionals: ["status"], flags: new Map(), json: true }, { cwd: repoDir, v1DbPath: dbPath, env });
      expect(coldStatusRest.output.data?.["presence"]).toBe("resting");
      clearDelegationProbeCache();
      const coldPresenceRest = await runCli(["presence", "status"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(coldPresenceRest.output.data?.["presence"]).toBe("resting");
      clearDelegationProbeCache();
      const coldSnapRest = await buildV1PanelSnapshot(fakeOrca as never, { repoRoot: repoDir, v1DbPath: dbPath });
      expect(coldSnapRest.delegation?.presence).toBe("online");

      // Flip script to online inside an always-matching quiet window
      writeFileSync(trustedProbe, 'console.log("online");\n', "utf8");
      writeFileSync(globalPath, `delegation:\n  quiet_window: { start: "00:00", end: "23:59", timezone: "UTC" }\n  script: probes/avail.mjs\n`, "utf8");
      clearDelegationProbeCache();
      const coldStatusOn = handleV1Status({ positionals: ["status"], flags: new Map(), json: true }, { cwd: repoDir, v1DbPath: dbPath, env });
      expect(coldStatusOn.output.data?.["presence"]).toBe("online");
      clearDelegationProbeCache();
      const coldPresenceOn = await runCli(["presence", "status"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(coldPresenceOn.output.data?.["presence"]).toBe("online");

      // F9: Malformed options metadata (scalar, mistyped change_type, invalid array element, escaping path) rejected before dispatch; equivalent L2 spellings blocked
      writeFileSync(trustedProbe, 'console.log("resting");\n', "utf8");
      clearDelegationProbeCache();
      const badCases = [
        ["scalar.yaml", "question: q\naffected_paths: auth/login.ts\noptions:\n  - id: a\n    label: A\n  - id: b\n    label: B\n"],
        ["bad-type.yaml", "question: q\nchange_types:\n  - schema_migration\noptions:\n  - id: a\n    label: A\n  - id: b\n    label: B\n"],
        ["bad-elem.yaml", "question: q\naffected_paths:\n  - 123\noptions:\n  - id: a\n    label: A\n  - id: b\n    label: B\n"],
        ["escape.yaml", "question: q\naffected_paths:\n  - ../outside.ts\noptions:\n  - id: a\n    label: A\n  - id: b\n    label: B\n"],
      ] as const;
      for (const [name, yaml] of badCases) {
        const p = join(stateDir, name);
        writeFileSync(p, yaml, "utf8");
        const r = await runCli(["oracle", "decide", p], { cwd: repoDir, v1DbPath: dbPath, env });
        expect(r.exitCode, name).toBe(2);
      }

      // Equivalent spellings ./auth//login.ts and src/../auth/login.ts both hit L2 PEP (exit 3)
      for (const spelling of ["./auth//login.ts", "src/../auth/login.ts", "auth\\login.ts"]) {
        const p = join(stateDir, "equiv.yaml");
        writeFileSync(p, `question: q\naffected_paths:\n  - ${JSON.stringify(spelling)}\noptions:\n  - id: a\n    label: A\n  - id: b\n    label: B\n`, "utf8");
        const r = await runCli(["oracle", "decide", p], { cwd: repoDir, v1DbPath: dbPath, env });
        expect(r.exitCode, spelling).toBe(3);
        expect(r.output.data?.["blockedBy"]).toBe("l2_risk");
      }

      // F7: Repo with narrower policy/l2-rules.yaml AND standalone bundle with zero sidecar files still enforce baseline L2 rules
      mkdirSync(join(repoDir, "policy"), { recursive: true });
      writeFileSync(join(repoDir, "policy", "l2-rules.yaml"), "version: 1\npath_globs: []\ncommand_patterns: []\nchange_types: []\n", "utf8");
      const l2Opt = join(stateDir, "l2-narrow-repo.yaml");
      writeFileSync(l2Opt, "question: q\naffected_paths:\n  - auth/login.ts\noptions:\n  - id: a\n    label: A\n  - id: b\n    label: B\n", "utf8");
      const narrowRes = await runCli(["oracle", "decide", l2Opt], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(narrowRes.exitCode).toBe(3);
      expect(narrowRes.output.data?.["blockedBy"]).toBe("l2_risk");

      // Standalone bundle copied into isolated directory without sidecar policy/ files
      const bundleSrc = join(process.cwd(), "bin", "owlgate.bundle.mjs");
      const isolatedDir = join(stateDir, "isolated-bin");
      mkdirSync(isolatedDir, { recursive: true });
      const isolatedBundle = join(isolatedDir, "owlgate.bundle.mjs");
      copyFileSync(bundleSrc, isolatedBundle);
      const storeBeforeBundle = new SqliteV1Store(dbPath);
      const casesBeforeBundle = storeBeforeBundle.listCases({ limit: 100 }).length;
      storeBeforeBundle.close();
      let bundleExit = 0;
      try {
        execFileSync(process.execPath, [isolatedBundle, "oracle", "decide", l2Opt, "--json"], {
          cwd: repoDir,
          env: { ...env, OWLGATE_STATE_DIR: stateDir, OWLGATE_V1_DB_PATH: dbPath },
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (err) {
        bundleExit = (err as { status?: number }).status ?? 1;
      }
      expect(bundleExit).toBe(3);
      const storeAfterBundle = new SqliteV1Store(dbPath);
      expect(storeAfterBundle.listCases({ limit: 100 }).length).toBe(casesBeforeBundle + 1);
      storeAfterBundle.close();

      // F15: Malformed repo policy/l2-rules.yaml must NOT silently fall back: stops oracle decide (0 dispatches), policy test, decide-review, and blocks review policy_skip
      writeFileSync(
        join(repoDir, "policy", "l2-rules.yaml"),
        "version: 1\npath_globs:\n  - id: REPO-ONLY\n    pattern: custom-secret/**\n    reason: repo secret\n  - id: BROKEN\n    pattern: [invalid\ncommand_patterns: []\nchange_types: []\n",
        "utf8",
      );
      let f15Dispatches = 0;
      const customSecretOpt = join(stateDir, "repo-secret.yaml");
      writeFileSync(customSecretOpt, "question: q\naffected_paths:\n  - custom-secret/key.txt\noptions:\n  - id: a\n    label: A\n  - id: b\n    label: B\n", "utf8");
      const f15Decide = await runCli(["oracle", "decide", customSecretOpt], {
        cwd: repoDir,
        v1DbPath: dbPath,
        env,
        orca: { workerStart: async () => { f15Dispatches += 1; throw new Error("must not dispatch"); } } as unknown as OrcaPort,
      });
      expect(f15Decide.exitCode).toBe(2);
      expect(f15Decide.output.error?.code).toBe("L2_RULES_INVALID");
      expect(f15Dispatches).toBe(0);

      const f15PolicyTest = await runCli(["policy", "test"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(f15PolicyTest.exitCode).toBe(2);
      expect(f15PolicyTest.output.error?.code).toBe("L2_RULES_INVALID");

      // Docs-only commit must NOT policy_skip when policy/l2-rules.yaml is malformed
      mkdirSync(join(repoDir, "docs"), { recursive: true });
      writeFileSync(join(repoDir, "docs", "note.md"), "# note\n", "utf8");
      execFileSync("git", ["add", "docs/note.md"], { cwd: repoDir });
      execFileSync("git", ["commit", "-m", "docs only"], { cwd: repoDir, stdio: "ignore" });
      const f15Gate = evaluateLocalReviewGate({ repoRoot: repoDir, event: "push", v1DbPath: dbPath, env });
      expect(f15Gate.decision).toBe("deny");
      expect(f15Gate.reason).not.toBe("policy_skip");
    } finally {
      clearDelegationProbeCache();
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
