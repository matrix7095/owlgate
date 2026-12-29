import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaWorkerApi } from "orca/worker";
import { describe, expect, it, vi } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { clearDelegationProbeCache } from "../../src/adapters/probe/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { buildV1PanelSnapshot } from "../helpers/local-host.js";
import { readForwardedDelegation, syncAndResolveDelegation } from "../../src/usecases/delegation/state.js";
import { returnOnlineDelegation } from "../../src/usecases/delegation/lease.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { extractOracleSummary } from "../../src/kernel/case-summary.js";
import {
  DEFAULT_DELEGATION_TIMEZONE,
  evaluateDelegationPep,
  onlineOverrideSettingKey,
} from "../../src/kernel/delegation.js";
import type { OrcaPort } from "../../src/ports/orca.js";

function initGitRepo(originUrl?: string, dir = mkdtempSync(join(tmpdir(), "owlgate-delfix-repo-"))): string {
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  if (originUrl) {
    execFileSync("git", ["remote", "add", "origin", originUrl], { cwd: dir });
  }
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

const MINIMAL_GLOBAL_POLICY = [
  "version: 1",
  "roles:",
  "  oracle:",
  "    - { agent: claude, model: claude-opus-5-5, effort: high }",
  "  reviewer:",
  "    - { agent: codex, model: gpt-6.2-astra, effort: high }",
  "rules:",
  "  - when: { risk: L2 }",
  "    then: { action: human }",
  "  - default: true",
  "    then: { action: review }",
].join("\n") + "\n";

describe("Delegation audit regression fixes (Defects 1-7)", () => {
  const l2Rules = loadL2RulesFromYaml(join(process.cwd(), "policy", "l2-rules.yaml"));
  const glob = new PicomatchGlobMatcher();

  it("refuses stale panel grants without replacing the lease or clearing an online override", async () => {
    const home = mkdtempSync(join(tmpdir(), "owlgate-upgrade-")), cwd = initGitRepo(undefined, join(home, "app"));
    const v1DbPath = join(home, "ledger.sqlite"), policy = join(home, "policy.yaml");
    const env = { ...process.env, HOME: home, OWLGATE_GLOBAL_POLICY_PATH: policy, OWLGATE_STATE_DIR: home, OWLGATE_V1_DB_PATH: v1DbPath };
    const presence = (...args: string[]) => runCli(["presence", ...args, "--json"], { cwd, v1DbPath, env });
    try {
      writeFileSync(policy, MINIMAL_GLOBAL_POLICY);
      for (const scope of ["--global", "--repo"]) {
        const malformed = [["--for"], ["--for", " "], ["--for="], ["--for", "1h", "--for", "8h"],
          ["--until"], ["--until", ""], ["--until= "], ["--until", "09:00", "--until", "18:00"]];
        const rejectTimes = async () => {
          for (const args of malformed) expect((await presence("delegate", scope, ...args)).exitCode, args.join(" ")).toBe(2);
        };
        const current = await presence("delegate", scope, "--for", "1h");
        await rejectTimes();
        expect(current.exitCode).toBe(0);
        const lease = current.output.data?.["lease"];
        expect(lease).not.toHaveProperty("maxDecisions");
        expect(lease).not.toHaveProperty("usedDecisions");
        const status = await presence("status");
        expect(status.output.data).toMatchObject({ activeLease: lease, allowOracleDecide: true });
        expect(status.output.data).not.toHaveProperty("remainingBudget");
        expect((await presence("resting", scope, "--for", "2h")).exitCode).toBe(2);
        expect((await presence("delegate", scope, "--max-decisions", "3")).exitCode).toBe(2);
        expect((await presence("delegate", "--repo", "--global")).exitCode).toBe(2);
        writeFileSync(policy, MINIMAL_GLOBAL_POLICY + "delegation:\n  max_decisions_per_lease: 3\n");
        expect((await presence("delegate", scope)).exitCode).toBe(2);
        writeFileSync(policy, MINIMAL_GLOBAL_POLICY);
        expect((await presence("status")).output.data?.["activeLease"]).toEqual(lease);
        const target = scope === "--repo" ? ["--repo"] : [];
        expect((await presence("online", ...target, "--for", "2h")).output.data).toMatchObject({ revoked: 1 });
        expect((await presence("resting", scope, "--for", "1h")).exitCode).toBe(2);
        await rejectTimes();
        expect((await presence("status")).output.data).toMatchObject({ activeLease: null, reasonCode: "online_override" });
      }
    } finally { rmSync(home, { recursive: true, force: true }); }
  });

  it("does not fall back to a schedule or a global lease when the local Git directory cannot be resolved", async () => {
    const home = mkdtempSync(join(tmpdir(), "owlgate-unresolved-lease-"));
    const v1DbPath = join(home, "ledger.sqlite"), policy = join(home, "policy.yaml");
    const env = { ...process.env, HOME: home, OWLGATE_GLOBAL_POLICY_PATH: policy, OWLGATE_STATE_DIR: home, OWLGATE_V1_DB_PATH: v1DbPath };
    const cwd = initGitRepo(undefined, join(home, "app"));
    const presence = (...args: string[]) => runCli(["presence", ...args, "--json"], { cwd, v1DbPath, env });
    const blocked = { presence: "online", route: "pep_blocked", allowOracleDecide: false, activeLease: null };
    const store = new SqliteV1Store(v1DbPath);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-14T12:00:00Z") });
    try {
      writeFileSync(policy, MINIMAL_GLOBAL_POLICY + 'delegation:\n  quiet_window: { start: "00:00", end: "23:59", timezone: "UTC" }\n');
      expect((await presence("status")).output.data?.["route"]).toBe("quiet_window");
      expect((await presence("online", "--repo", "--for", "1h")).exitCode).toBe(0);
      vi.stubEnv("PATH", home);
      expect((await presence("show")).output.data).toMatchObject(blocked);
      const status = await runCli(["status", "--all", "--json"], { cwd, v1DbPath, env });
      expect(status.output.data?.["delegation"]).toMatchObject(blocked);
      vi.unstubAllEnvs();
      expect((await presence("status")).output.data?.["reasonCode"]).toBe("online_override");

      const global = (await presence("delegate", "--global")).output.data?.["lease"];
      const grant = await presence("delegate", "--repo");
      const key = (grant.output.data?.["lease"] as { repo: string }).repo;
      const lease = store.getActiveDelegationLease(new Date().toISOString(), key)!;
      const old = new DatabaseSync(v1DbPath);
      try {
        old.prepare("UPDATE delegation_leases SET max_decisions = 5, used_decisions = 1 WHERE lease_id = ?").run(lease.leaseId);
        const legacy = store.getActiveDelegationLease(new Date().toISOString(), key)!;
        expect(legacy.requiresRenewal).toBe(true);
        store.grantDelegationLease(legacy);
        expect(old.prepare("SELECT max_decisions, used_decisions FROM delegation_leases WHERE lease_id = ?").get(lease.leaseId))
          .toMatchObject({ max_decisions: 5, used_decisions: 1 });
      } finally { old.close(); }
      vi.stubEnv("PATH", home);
      expect((await presence("status")).output.data).toMatchObject(blocked);
      expect(readForwardedDelegation(store, null, null, "local/app")).toMatchObject(blocked);
      for (const action of ["delegate", "online", "revoke"]) expect((await presence(action, "--repo")).exitCode).toBe(2);
      expect(readForwardedDelegation(store, null).activeLease).toEqual(global);
      vi.unstubAllEnvs();
      expect((await presence("status")).output.data).toMatchObject({ route: "pep_blocked", allowOracleDecide: false, reasonCode: "lease_requires_renewal" });
    } finally {
      vi.unstubAllEnvs();
      vi.useRealTimers();
      store.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("shares a local lease with linked worktrees only and never adopts a legacy basename", async () => {
    const home = mkdtempSync(join(tmpdir(), "owlgate-local-lease-"));
    const v1DbPath = join(home, "ledger.sqlite"), policy = join(home, "policy.yaml");
    const env = { ...process.env, HOME: home, OWLGATE_GLOBAL_POLICY_PATH: policy, OWLGATE_STATE_DIR: home, OWLGATE_V1_DB_PATH: v1DbPath };
    const presence = async (cwd: string, ...args: string[]) => {
      const result = await runCli(["presence", ...args, "--json"], { cwd, v1DbPath, env });
      expect(result.exitCode).toBe(0);
      return result.output.data;
    };
    try {
      writeFileSync(policy, MINIMAL_GLOBAL_POLICY + "delegation:\n  enabled: true\n");
      const a = initGitRepo(undefined, join(home, "A/app")), b = initGitRepo(undefined, join(home, "B/app"));
      const c = initGitRepo(undefined, join(home, "C/different")), linked = join(home, "linked");
      execFileSync("git", ["worktree", "add", "--detach", linked], { cwd: a, stdio: "ignore" });
      const grant = await presence(a, "delegate", "--repo", "--for", "2h");
      const resting = { route: "lease", allowOracleDecide: true, activeLease: grant?.["lease"] };
      const online = { presence: "online", route: "default_online", allowOracleDecide: false, activeLease: null };
      expect(await presence(a, "status")).toMatchObject(resting);
      expect(await presence(linked, "status")).toMatchObject(resting);
      expect(await presence(b, "status")).toMatchObject(online);
      expect(await presence(c, "status")).toMatchObject(online);
      for (const [cwd, expected] of [[linked, resting], [b, online]] as const) {
        const status = await runCli(["status", "--all", "--json"], { cwd, v1DbPath, env });
        expect(status.output.data?.["delegation"]).toMatchObject(expected);
      }
      expect(await presence(b, "revoke", "--repo")).toMatchObject({ revoked: 0 });
      expect(await presence(a, "status")).toMatchObject(resting);
      const other = await presence(b, "delegate", "--repo");
      expect(await presence(linked, "online", "--repo", "--for", "1h")).toMatchObject({ revoked: 1 });
      expect(await presence(b, "status")).toMatchObject({ activeLease: other?.["lease"] });
      await presence(b, "delegate", "--repo");
      expect(await presence(a, "status")).toMatchObject({ reasonCode: "online_override" });
      expect(await presence(b, "revoke", "--repo")).toMatchObject({ revoked: 1 });

      const store = new SqliteV1Store(v1DbPath);
      try {
        const grantedAt = new Date().toISOString(), expiresAt = new Date(Date.now() + 3600000).toISOString();
        store.grantDelegationLease({ leaseId: "old", repo: "local/app", scopeType: "repo", grantedAt, expiresAt, revokedAt: null });
        expect(await presence(b, "status")).toMatchObject(online);
        expect(await presence(b, "revoke", "--repo")).toMatchObject({ revoked: 0 });
        expect(store.getActiveDelegationLease(grantedAt, "local/app")?.leaseId).toBe("old");
        store.setSetting(onlineOverrideSettingKey("local/app"), JSON.stringify({ scopeType: "repo", repo: "local/app", createdAt: grantedAt, expiresAt }));
        expect(await presence(b, "status")).toMatchObject({ reasonCode: "online_override" });
      } finally { store.close(); }
      const global = await presence(c, "delegate", "--global");
      await presence(a, "delegate", "--repo");
      expect(await presence(b, "revoke", "--repo")).toMatchObject({ revoked: 0, activeLease: global?.["lease"] });
      expect(await presence(linked, "revoke", "--repo")).toMatchObject({ revoked: 1, activeLease: global?.["lease"] });
    } finally { rmSync(home, { recursive: true, force: true }); }
  });

  it("isolates repo leases across repos, status --all, forwarded status, local snapshots, and preserves global leases (Defect 1)", async () => {
    const repoA = initGitRepo("https://github.com/acme/alpha.git");
    const repoB = initGitRepo("https://github.com/acme/beta.git");
    const nonGitDir = mkdtempSync(join(tmpdir(), "owlgate-delfix-nogit-"));
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-delfix-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const globalPolicyPath = join(stateDir, "policy.yaml");
    writeFileSync(globalPolicyPath, MINIMAL_GLOBAL_POLICY, "utf8");
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath };

    try {
      const grantA = await runCli(["presence", "delegate", "--for", "2h", "--repo"], { cwd: repoA, v1DbPath: dbPath, env });
      expect(grantA.exitCode).toBe(0);

      // Direct store lookup with repo=null must never leak repoA's lease.
      const store = new SqliteV1Store(dbPath);
      try {
        expect(store.getActiveDelegationLease(new Date().toISOString(), null)).toBeNull();
        expect(store.getActiveDelegationLease(new Date().toISOString(), "acme/beta")).toBeNull();
        expect(store.getActiveDelegationLease(new Date().toISOString(), "acme/alpha")?.repo).toBe("acme/alpha");

        // Forwarded delegation read for repoB must stay online.
        const loaded = loadPolicy(repoA, { env });
        if (!loaded.ok) throw new Error(loaded.error);
        const fwdB = readForwardedDelegation(store, loaded.policy, "acme/beta");
        expect(fwdB.presence).toBe("online");
        expect(fwdB.activeLease).toBeNull();
        const fwdA = readForwardedDelegation(store, loaded.policy, "acme/alpha");
        expect(fwdA.presence).toBe("resting");
        expect(fwdA.activeLease?.repo).toBe("acme/alpha");
      } finally {
        store.close();
      }

      // `owlgate status --all --repo-root <repoB>` must not leak repoA's lease.
      const statusAllB = await runCli(["status", "--all", "--repo-root", repoB, "--json"], { cwd: repoB, v1DbPath: dbPath, env });
      expect(statusAllB.exitCode).toBe(0);
      expect(statusAllB.output.data?.["presence"]).toBe("online");
      expect((statusAllB.output.data?.["delegation"] as { activeLease?: unknown })?.activeLease).toBeNull();

      // Local panel snapshot for fresh repoB (zero case history) must resolve repo slug via Git and stay online.
      const stubOrca = { host: { call: async () => [] } } as unknown as OrcaWorkerApi;
      const snapB = await buildV1PanelSnapshot(stubOrca, { repoRoot: repoB, v1DbPath: dbPath, repos: [{ path: repoB, name: "beta", hasOverride: false }] });
      expect(snapB.presence).toBe("online");
      expect(snapB.delegation?.activeLease).toBeNull();

      const snapA = await buildV1PanelSnapshot(stubOrca, { repoRoot: repoA, v1DbPath: dbPath, repos: [{ path: repoA, name: "alpha", hasOverride: false }] });
      expect(snapA.presence).toBe("resting");
      expect(snapA.delegation?.activeLease?.repo).toBe("acme/alpha");

      // Grant a global lease, then grant/revoke a repoA lease: global lease must remain intact for repoB.
      const grantGlobal = await runCli(["presence", "delegate", "--for", "2h", "--global"], { cwd: repoB, v1DbPath: dbPath, env });
      expect(grantGlobal.exitCode).toBe(0);
      const grantA2 = await runCli(["presence", "delegate", "--for", "1h", "--repo"], { cwd: repoA, v1DbPath: dbPath, env });
      expect(grantA2.exitCode).toBe(0);
      const statusBWithGlobal = await runCli(["presence", "status", "--json"], { cwd: repoB, v1DbPath: dbPath, env });
      expect(statusBWithGlobal.output.data?.["presence"]).toBe("resting");
      expect((statusBWithGlobal.output.data?.["activeLease"] as { scopeType?: string })?.scopeType).toBe("global");

      const revokeA = await runCli(["presence", "revoke", "--repo", "--json"], { cwd: repoA, v1DbPath: dbPath, env });
      expect(revokeA.exitCode).toBe(0);
      expect(revokeA.output.data?.["revoked"]).toBe(1);
      // Global lease still active for repoB (and falls back for repoA)!
      const statusBAfterRepoRevoke = await runCli(["presence", "status", "--json"], { cwd: repoB, v1DbPath: dbPath, env });
      expect(statusBAfterRepoRevoke.output.data?.["presence"]).toBe("resting");

      // `--repo` outside a Git repository must fail closed (exit 2) without revoking global leases.
      const badRevoke = await runCli(["presence", "revoke", "--repo", "--json"], { cwd: nonGitDir, v1DbPath: dbPath, env });
      expect(badRevoke.exitCode).toBe(2);
      const badOnline = await runCli(["presence", "online", "--repo", "--json"], { cwd: nonGitDir, v1DbPath: dbPath, env });
      expect(badOnline.exitCode).toBe(2);
      const stillGlobal = await runCli(["presence", "status", "--json"], { cwd: repoB, v1DbPath: dbPath, env });
      expect(stillGlobal.output.data?.["presence"]).toBe("resting");
    } finally {
      rmSync(repoA, { recursive: true, force: true });
      rmSync(repoB, { recursive: true, force: true });
      rmSync(nonGitDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("supports bounded online override during quiet_window and script_resting, keeps revoke honest, and guards settlement TOCTOU (Defect 2 + P1)", async () => {
    const repoDir = initGitRepo("https://github.com/Acme/MixedCase.git");
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-delfix-ov-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const globalPolicyPath = join(stateDir, "policy.yaml");
    const scriptPath = join(stateDir, "always-resting.mjs");
    writeFileSync(scriptPath, 'console.log(JSON.stringify({ state: "resting", reason: "holiday" }));\n', "utf8");
    writeFileSync(
      globalPolicyPath,
      `${MINIMAL_GLOBAL_POLICY}delegation:\n  quiet_window: { start: "00:00", end: "23:59", timezone: "UTC" }\n`,
      "utf8",
    );
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath };
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-14T12:00:00Z") });

    try {
      // Inside quiet_window: initially resting.
      const initStatus = await runCli(["presence", "status", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(initStatus.output.data?.["presence"]).toBe("resting");
      expect(initStatus.output.data?.["route"]).toBe("quiet_window");

      // `presence revoke` revokes leases only and honestly reports still resting due to quiet_window.
      await runCli(["presence", "delegate", "--for", "1h", "--global"], { cwd: repoDir, v1DbPath: dbPath, env });
      const revokeRes = await runCli(["presence", "revoke", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(revokeRes.exitCode).toBe(0);
      expect(revokeRes.output.data?.["revoked"]).toBe(1);
      expect(revokeRes.output.data?.["presence"]).toBe("resting");
      expect(revokeRes.output.data?.["route"]).toBe("quiet_window");

      // `presence online` creates a bounded online override -> presence becomes online!
      const onlineRes = await runCli(["presence", "online", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(onlineRes.exitCode).toBe(0);
      expect(onlineRes.output.data?.["presence"]).toBe("online");
      expect(onlineRes.output.data?.["route"]).toBe("default_online");
      expect(onlineRes.output.data?.["reasonCode"]).toBe("online_override");
      expect(typeof onlineRes.output.data?.["onlineOverrideUntil"]).toBe("string");

      const afterOnline = await runCli(["presence", "status", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(afterOnline.output.data?.["presence"]).toBe("online");
      expect(afterOnline.output.data?.["allowOracleDecide"]).toBe(false);

      // Granting a new lease clears the online override and enters resting immediately.
      const regrant = await runCli(["presence", "delegate", "--for", "1h", "--global"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(regrant.exitCode).toBe(0);
      const afterRegrant = await runCli(["presence", "status", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(afterRegrant.output.data?.["presence"]).toBe("resting");
      expect(afterRegrant.output.data?.["route"]).toBe("lease");

      // Switch to script_resting policy and verify `presence online --for 2h` overrides it too.
      writeFileSync(
        globalPolicyPath,
        `${MINIMAL_GLOBAL_POLICY}delegation:\n  script: ${JSON.stringify(scriptPath)}\n`,
        "utf8",
      );
      clearDelegationProbeCache();
      await runCli(["presence", "revoke", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      const scriptResting = await runCli(["presence", "status", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(scriptResting.output.data?.["route"]).toBe("script_resting");

      const overrideScript = await runCli(["presence", "online", "--for", "2h", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(overrideScript.exitCode).toBe(0);
      expect(overrideScript.output.data?.["presence"]).toBe("online");
      expect(overrideScript.output.data?.["reasonCode"]).toBe("online_override");

      // Oracle P1 TOCTOU test: repo-scoped override written via returnOnlineDelegation must block
      // settleDelegatedDecisionAtomically(leaseId: null) for the same repo (even with mixed casing).
      const store = new SqliteV1Store(dbPath);
      try {
        store.deleteSetting(onlineOverrideSettingKey(null));
        const nowMs = Date.now();
        const repoOv = await returnOnlineDelegation({
          store,
          policy: {
            version: 1,
            delegation: { quiet_window: { start: "00:00", end: "23:59", timezone: "UTC" } },
            roles: { oracle: [], reviewer: [] },
            rules: [{ default: true, then: { action: "review" } }],
          },
          repo: "Acme/MixedCase",
          repoOnly: true,
          forDuration: "1h",
          nowMs,
        });
        expect(repoOv.ok).toBe(true);
        const nowIso = new Date(nowMs + 1_000).toISOString();
        const settled = store.settleDelegatedDecisionAtomically({
          leaseId: null,
          nowIso,
          caseRecord: {
            caseId: "dec-toctou-1",
            role: "oracle",
            kind: "decide",
            repo: "acme/mixedcase",
            branch: "main",
            worktreePath: repoDir,
            status: "running",
            round: 1,
            baseSha: null,
            lastReviewedSha: null,
            planPath: null,
            planHash: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          decisionRecord: {
            caseId: "dec-toctou-1",
            leaseId: null,
            route: "quiet_window",
            optionId: "opt_a",
            confidence: "high",
            rationale: "test",
            compensationJson: null,
            reviewStatus: "pending",
            reviewedAt: null,
            createdAt: nowIso,
          },
        });
        expect(settled.settled).toBe(false);
        expect(store.getCase("dec-toctou-1")?.status).toBe("human");
      } finally {
        store.close();
      }
    } finally {
      vi.useRealTimers();
      clearDelegationProbeCache();
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("fails closed when delegation.allowed_paths is configured and affected_paths is empty (Defect 3)", async () => {
    const policy: OwlGatePolicy = {
      version: 1,
      delegation: { enabled: true, allowed_paths: ["src/**"] },
      roles: { oracle: [], reviewer: [] },
      rules: [{ default: true, then: { action: "review" } }],
    };
    const pep = evaluateDelegationPep({ policy, affectedPaths: [] }, l2Rules, glob);
    expect(pep.allowed).toBe(false);
    expect(pep.blockedBy).toBe("allowed_paths");
    expect(pep.reasonCode).toBe("pep_outside_allowed_paths");

    // End-to-end CLI check: options file omitting affected_paths escalates with exit 3.
    const repoDir = initGitRepo("https://github.com/acme/allowed.git");
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-delfix-ap-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const globalPolicyPath = join(stateDir, "policy.yaml");
    writeFileSync(globalPolicyPath, `${MINIMAL_GLOBAL_POLICY}delegation:\n  allowed_paths:\n    - src/**\n`, "utf8");
    const optPath = join(stateDir, "opts-no-paths.yaml");
    writeFileSync(optPath, "question: Pick one\noptions:\n  - id: opt_a\n    label: A\n  - id: opt_b\n    label: B\n", "utf8");
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath };
    try {
      await runCli(["presence", "delegate", "--for", "1h", "--global"], { cwd: repoDir, v1DbPath: dbPath, env });
      const res = await runCli(["oracle", "decide", optPath, "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(res.exitCode).toBe(3);
      expect(res.output.data?.["route"]).toBe("pep_blocked");
      expect(res.output.data?.["blockedBy"]).toBe("allowed_paths");
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("blocks ghost leases when delegation.enabled is false in repo or global policy (Defect 4)", async () => {
    const repoDir = initGitRepo("https://github.com/acme/disabled-repo.git");
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-delfix-en-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const globalPolicyPath = join(stateDir, "policy.yaml");
    writeFileSync(globalPolicyPath, MINIMAL_GLOBAL_POLICY, "utf8");
    mkdirSync(join(repoDir, ".owlgate"), { recursive: true });
    writeFileSync(join(repoDir, ".owlgate", "policy.yaml"), "delegation:\n  enabled: false\n", "utf8");
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath };

    try {
      // Repo lease must be rejected while global lease remains allowed.
      const repoGrant = await runCli(["presence", "delegate", "--for", "2h", "--repo", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(repoGrant.exitCode).toBe(2);
      expect(repoGrant.output.error?.message).toContain("delegation.enabled = false");

      const globalGrant = await runCli(["presence", "delegate", "--for", "2h", "--global", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(globalGrant.exitCode).toBe(0);

      // When global policy itself disables delegation, global lease must also be rejected.
      writeFileSync(globalPolicyPath, `${MINIMAL_GLOBAL_POLICY}delegation:\n  enabled: false\n`, "utf8");
      const globalBlocked = await runCli(["presence", "delegate", "--for", "2h", "--global", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(globalBlocked.exitCode).toBe(2);
      expect(globalBlocked.output.error?.message).toContain("delegation.enabled = false");
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("enforces paused priority with exit 2 and zero DB writes in oracle decide (Defect 5)", async () => {
    const repoDir = initGitRepo("https://github.com/acme/paused.git");
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-delfix-pause-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const globalPolicyPath = join(stateDir, "policy.yaml");
    writeFileSync(globalPolicyPath, MINIMAL_GLOBAL_POLICY, "utf8");
    const optPath = join(stateDir, "l2-opts.yaml");
    writeFileSync(
      optPath,
      "question: Auth change\naffected_paths:\n  - auth/login.ts\noptions:\n  - id: opt_a\n    label: A\n  - id: opt_b\n    label: B\n",
      "utf8",
    );
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath };

    try {
      await runCli(["pause"], { cwd: repoDir, v1DbPath: dbPath, env });
      const res = await runCli(["oracle", "decide", optPath, "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      expect(res.exitCode).toBe(2);
      expect(res.output.error?.code).toBe("PAUSED");

      const store = new SqliteV1Store(dbPath);
      try {
        expect(store.readStatusHistory()).toHaveLength(0);
      } finally {
        store.close();
      }
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("persists effective_result and escalated_reason into rounds.result on forced escalation (Defect 6)", async () => {
    const repoDir = initGitRepo("https://github.com/acme/escalate.git");
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-delfix-esc-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const globalPolicyPath = join(stateDir, "policy.yaml");
    writeFileSync(globalPolicyPath, MINIMAL_GLOBAL_POLICY, "utf8");
    const optPath = join(stateDir, "opts.yaml");
    writeFileSync(
      optPath,
      "question: Pick approach\naffected_paths:\n  - src.ts\noptions:\n  - id: opt_a\n    label: A\n  - id: opt_b\n    label: B\n",
      "utf8",
    );
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath };

    const lowConfOrca: Partial<OrcaPort> = {
      listInstalledAgents: async () => [{ id: "claude", name: "Claude" }],
      listModels: async () => [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
      listAgents: async () => [{ agent: "codex", state: "working" }],
      showTerminal: async (h) => ({ handle: h, status: "running" }),
      closeTerminal: async (h) => ({ ok: true, handle: h }),
      workerStart: async (req) => {
        const conclusionPath = extractConclusionPath(req.specPath);
        writeFileSync(conclusionPath, JSON.stringify({
          kind: "decide",
          result: "DECIDE",
          option_id: "opt_a",
          confidence: "low",
          rationale: "unsure about trade-off",
          rollback_plan: "git revert",
        }), "utf8");
        return { status: "ready" as const, recoverableStartUnknown: false, runId: "r-1", taskId: "t-1", dispatchId: "d-1", terminal: "tm-1", state: "ready", keptOpen: true, notes: [] };
      },
      workerRead: async () => ({
        ok: true, dispatchId: "d-1", workerState: "succeeded", dispatchState: "completed", activity: "done", outcome: "succeeded", attention: [],
      }),
    };

    try {
      await runCli(["presence", "delegate", "--for", "2h", "--global"], { cwd: repoDir, v1DbPath: dbPath, env });
      const decRes = await runCli(["oracle", "decide", optPath, "--json"], { cwd: repoDir, v1DbPath: dbPath, env, pollIntervalMs: 1, orca: lowConfOrca as OrcaPort });
      expect(decRes.exitCode).toBe(3);
      expect(decRes.output.data?.["result"]).toBe("ESCALATE_HUMAN");
      const caseId = String(decRes.output.data?.["caseId"]);

      const store = new SqliteV1Store(dbPath);
      try {
        const round = store.getRound(caseId, 1);
        const parsed = JSON.parse(round?.result ?? "{}") as Record<string, unknown>;
        expect(parsed["effective_result"]).toBe("ESCALATE_HUMAN");
        expect(parsed["escalated_reason"]).toContain("confidence is low");
        expect(extractOracleSummary(round, [])).toContain("confidence is low");
      } finally {
        store.close();
      }

      const statusRes = await runCli(["status", "--json"], { cwd: repoDir, v1DbPath: dbPath, env });
      const oracles = (statusRes.output.data?.["oracles"] as Array<{ caseId: string; conclusion: string }> | undefined) ?? [];
      const row = oracles.find((o) => o.caseId === caseId);
      expect(row?.conclusion).toBe("ESCALATE_HUMAN");
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("aligns default script timezone to Asia/Shanghai and honors presence test-script --timezone (Defect 7 + P3)", async () => {
    const repoDir = initGitRepo("https://github.com/acme/tz.git");
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-delfix-tz-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const globalPolicyPath = join(stateDir, "policy.yaml");
    const echoTzScript = join(stateDir, "echo-tz.mjs");
    writeFileSync(
      echoTzScript,
      'console.log(JSON.stringify({ state: "default", reason: process.env.OWLGATE_TIMEZONE || "missing" }));\n',
      "utf8",
    );
    writeFileSync(
      globalPolicyPath,
      `${MINIMAL_GLOBAL_POLICY}delegation:\n  script: ${JSON.stringify(echoTzScript)}\n`,
      "utf8",
    );
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath };

    try {
      clearDelegationProbeCache();
      const store = new SqliteV1Store(dbPath);
      try {
        const resolved = await syncAndResolveDelegation({
          store,
          policy: {
            version: 1,
            delegation: { script: echoTzScript },
            roles: { oracle: [], reviewer: [] },
            rules: [{ default: true, then: { action: "review" } }],
          },
          bypassScriptCache: true,
        });
        expect(resolved.scriptProbe?.ok).toBe(true);
        expect(resolved.scriptProbe?.reason).toBe(DEFAULT_DELEGATION_TIMEZONE);
      } finally {
        store.close();
      }

      const cliTest = await runCli(
        ["presence", "test-script", "--script", echoTzScript, "--timezone", "America/New_York", "--json"],
        { cwd: repoDir, v1DbPath: dbPath, env },
      );
      expect(cliTest.exitCode).toBe(0);
      expect(cliTest.output.data?.["ok"]).toBe(true);
      expect(cliTest.output.data?.["reason"]).toBe("America/New_York");
    } finally {
      clearDelegationProbeCache();
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
