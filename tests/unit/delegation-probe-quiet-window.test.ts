import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearDelegationProbeCache,
  runDelegationScriptProbe,
  runDelegationScriptProbeSync,
} from "../../src/adapters/probe/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { LocalClient } from "../../src/apps/plugin/hosts/local/client.js";
import { pairedClient } from "../../src/apps/plugin/hosts/paired/client.js";
import { m } from "../../src/apps/plugin/i18n/index.js";
import { resolveQuietWindowOverrideHint } from "../../src/apps/plugin/panel/policy/delegation-hints.js";
import { returnOnlineDelegation } from "../../src/usecases/delegation/lease.js";
import { syncAndResolveDelegation, syncAndResolveDelegationSync } from "../../src/usecases/delegation/state.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { parseQuietWindowRange } from "../../src/kernel/delegation.js";
import { CLI_ARGS } from "../helpers/bundles.js";
import { createGitRepoTemplate } from "../helpers/git-template.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  clearDelegationProbeCache();
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function writeEnvProbeScript(dir: string, name = "env-probe.mjs"): string {
  const path = join(dir, name);
  writeFileSync(
    path,
    [
      "const info = [",
      '  process.env["OWLGATE_TIMEZONE"] ?? "<unset>",',
      '  process.env["OWLGATE_QUIET_START"] ?? "<unset>",',
      '  process.env["OWLGATE_QUIET_END"] ?? "<unset>",',
      '  process.env["OWLGATE_IN_QUIET_WINDOW"] ?? "<unset>",',
      '].join("|");',
      'const state = process.env["OWLGATE_IN_QUIET_WINDOW"] === "1" ? "resting" : "online";',
      'console.log(JSON.stringify({ state, reason: info }));',
    ].join("\n") + "\n",
    "utf8",
  );
  return path;
}

describe("Delegation probe quiet-window env passthrough, cache invalidation, and CLI override", () => {
  it("keeps the global script test and hint independent of local and paired working directories", async () => {
    const cwd = process.cwd(), home = makeTempDir("owlgate-global-script-"), plain = join(home, "folder");
    const policy = join(home, "policy.yaml"), script = join(home, "--probe.mjs"), v1DbPath = join(home, "state.sqlite");
    const now = "2026-12-24T02:00:00.000Z", quietWindow = { start: "20:00", end: "09:00", timezone: "UTC" };
    const request = { script, timezone: "UTC", quietWindow };
    const draft = { script, timezone: "UTC", enabled: true, quietWindowText: "20:00-09:00" };
    mkdirSync(plain);
    writeFileSync(policy, JSON.stringify({ version: 1, delegation: { script, quiet_window: quietWindow } }));
    writeFileSync(script, [
      'const keys = ["REPO", "NOW_ISO", "TIMEZONE", "QUIET_START", "QUIET_END", "IN_QUIET_WINDOW"];',
      'const reason = keys.map(key => process.env["OWLGATE_" + key] ?? "<unset>").join("|");',
      'console.log(JSON.stringify({ state: process.env.OWLGATE_REPO ? "resting" : "online", reason }));',
    ].join("\n"));
    const repo = createGitRepoTemplate({ files: { "README.md": "Fixture\n" } });
    try {
      for (const key of ["HOME", "USERPROFILE", "XDG_CONFIG_HOME", "XDG_STATE_HOME", "GIT_CEILING_DIRECTORIES"]) vi.stubEnv(key, home);
      vi.stubEnv("OWLGATE_GLOBAL_POLICY_PATH", policy);
      vi.stubEnv("OWLGATE_REPO", undefined);
      vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(now) });
      execFileSync("git", ["remote", "add", "origin", "https://example.invalid/paper/lantern.git"], { cwd: repo.dir });
      const cli = (...args: string[]) => runCli([...args, "--json"], { cwd: process.cwd(), v1DbPath });
      const unused = () => expect.unreachable("A script test must not use other host operations");
      const local = new LocalClient({ locale: "en", now: Date.now, listAgents: unused, installCli: unused, shownGuidance: unused, policyTest: unused });
      const paired = pairedClient("fixture", { runRemote: async (_host, args) => {
        const { exitCode, output } = await cli(...args);
        return { ok: exitCode === 0, output };
      } });
      const inputs = `${now}|UTC|20:00|09:00|1`;
      const global = { ok: true, script, state: "online", reason: `<unset>|${inputs}` };
      const contextual = { ok: true, state: "resting", reason: `paper/lantern|${inputs}` };
      for (const dir of [plain, repo.dir]) {
        process.chdir(dir);
        for (const client of [local, paired]) {
          const reply = await client.testScript(request);
          expect(reply).toMatchObject(global);
          const hint = resolveQuietWindowOverrideHint({ draft, scriptTest: { ...reply, script }, snapDelegation: null, locale: "en" });
          expect(hint).toEqual({ tone: "warning", text: m.delegation_qw_hint_script_online_conflict({}, { locale: "en" }) });
        }
      }
      const inferred = (await cli("presence", "test-script")).output.data;
      expect(inferred).toMatchObject(contextual);
      expect(inferred).not.toHaveProperty("scope");
      expect((await cli("presence", "status")).output.data).toMatchObject({ route: "script_resting", scriptProbe: contextual });
      process.chdir(plain);
      expect((await cli("presence", "test-script")).output.data).toMatchObject(global);
      expect((await cli("presence", "test-script", "--repo-root", repo.dir)).output.data).toMatchObject(contextual);
      expect(await cli("presence", "test-script", "--global", "--repo-root", repo.dir)).toMatchObject({ exitCode: 2, output: { error: { code: "INVALID_ARGUMENT" } } });

      // Repository-free status shares the process and script, but still sees the parent's environment.
      clearDelegationProbeCache();
      vi.stubEnv("OWLGATE_REPO", "inherited/project");
      const status = async () => (await runCli(["presence", "status", "--json"], { cwd: plain, v1DbPath })).output.data;
      const runtime = { route: "script_resting", scriptProbe: { reason: `inherited/project|${inputs}` } };
      expect(await status()).toMatchObject(runtime);
      process.chdir(repo.dir);
      mkdirSync(join(repo.dir, ".owlgate"));
      writeFileSync(join(repo.dir, ".owlgate", "policy.yaml"), "version: 1\ndelegation: { script: forbidden.mjs }\n");
      for (const client of [local, paired]) {
        expect(await client.testScript({})).toMatchObject(global);
        expect(await client.testScript({ script: "--probe.mjs" })).toMatchObject({ ...global, script: "--probe.mjs" });
        expect(await status()).toMatchObject(runtime);
        expect(await client.testScript({ script: join(home, "missing.mjs") })).toMatchObject({ ok: false, error: expect.stringContaining("Script not found") });
      }
      expect((await cli("presence", "test-script", "--global")).output.data).toMatchObject({ ...global, scope: "global" });
      expect(process.env["OWLGATE_REPO"]).toBe("inherited/project");
    } finally {
      process.chdir(cwd);
      vi.unstubAllEnvs();
      repo.cleanup();
    }
  });

  it("parses valid quiet-window ranges and rejects malformed or identical bounds", () => {
    expect(parseQuietWindowRange("20:00-09:00")).toEqual({ start: "20:00", end: "09:00" });
    expect(parseQuietWindowRange("9:05 ~ 18:30")).toEqual({ start: "09:05", end: "18:30" });
    expect(parseQuietWindowRange("09:00-09:00")).toBeNull();
    expect(parseQuietWindowRange("25:00-09:00")).toBeNull();
    expect(parseQuietWindowRange("bad")).toBeNull();
  });

  it("injects OWLGATE_QUIET_START/END/IN_QUIET_WINDOW using quietWindow.timezone and strips stale inherited vars when unset", async () => {
    const dir = makeTempDir("owlgate-probe-qw-");
    const script = writeEnvProbeScript(dir);
    // 2026-12-15T12:07:00Z = 20:07 Asia/Shanghai (inside 20:00-09:00), 07:07 America/New_York (outside 20:00-09:00).
    const nowMs = Date.parse("2026-12-15T12:07:00.000Z");

    const inside = await runDelegationScriptProbe({
      script,
      nowMs,
      timezone: "America/New_York",
      quietWindow: { start: "20:00", end: "09:00", timezone: "Asia/Shanghai" },
      bypassCache: true,
    });
    expect(inside.ok).toBe(true);
    expect(inside.state).toBe("resting");
    // P1: OWLGATE_IN_QUIET_WINDOW uses quietWindow.timezone (Asia/Shanghai -> 20:07 -> inside = 1) while OWLGATE_TIMEZONE reflects requested timezone.
    expect(inside.reason).toBe("America/New_York|20:00|09:00|1");

    const outside = runDelegationScriptProbeSync({
      script,
      nowMs,
      timezone: "Asia/Shanghai",
      quietWindow: { start: "23:00", end: "09:00", timezone: "Asia/Shanghai" },
      bypassCache: true,
    });
    expect(outside.ok).toBe(true);
    expect(outside.state).toBe("online");
    expect(outside.reason).toBe("Asia/Shanghai|23:00|09:00|0");

    // Inherited stale OWLGATE_QUIET_* env vars must be stripped when quietWindow is null.
    const cleared = await runDelegationScriptProbe({
      script,
      nowMs,
      timezone: "Asia/Shanghai",
      quietWindow: null,
      bypassCache: true,
      env: {
        ...process.env,
        OWLGATE_QUIET_START: "00:00",
        OWLGATE_QUIET_END: "23:59",
        OWLGATE_IN_QUIET_WINDOW: "1",
      },
    });
    expect(cleared.ok).toBe(true);
    expect(cleared.reason).toBe("Asia/Shanghai|<unset>|<unset>|<unset>");
  });

  it("invalidates the 60s probe cache immediately on quiet-window edits and boundary crossings", () => {
    const dir = makeTempDir("owlgate-probe-cache-");
    const countFile = join(dir, "runs.txt");
    const script = join(dir, "counter-probe.mjs");
    writeFileSync(
      script,
      [
        'import { appendFileSync } from "node:fs";',
        `appendFileSync(${JSON.stringify(countFile)}, "1\\n");`,
        'const inQw = process.env["OWLGATE_IN_QUIET_WINDOW"] ?? "none";',
        'const s = process.env["OWLGATE_QUIET_START"] ?? "none";',
        'console.log(JSON.stringify({ state: inQw === "1" ? "resting" : "online", reason: `${s}:${inQw}` }));',
      ].join("\n") + "\n",
      "utf8",
    );

    // 19:59:30 Asia/Shanghai
    const beforeBoundary = Date.parse("2026-12-15T11:59:30.000Z");
    const r1 = runDelegationScriptProbeSync({
      script,
      nowMs: beforeBoundary,
      timezone: "Asia/Shanghai",
      quietWindow: { start: "23:00", end: "09:00", timezone: "Asia/Shanghai" },
    });
    expect(r1).toMatchObject({ ok: true, state: "online", reason: "23:00:0" });

    // Edit quietWindow to 20:00-09:00 10s later (still within 60s TTL) -> cache miss because window changed.
    const r2 = runDelegationScriptProbeSync({
      script,
      nowMs: beforeBoundary + 10_000,
      timezone: "Asia/Shanghai",
      quietWindow: { start: "20:00", end: "09:00", timezone: "Asia/Shanghai" },
    });
    expect(r2).toMatchObject({ ok: true, state: "online", reason: "20:00:0" });

    // Cross boundary to 20:00:05 Asia/Shanghai (+35s from r1, +25s from r2, still within 60s TTL) -> cache miss because inQuiet flipped 0 -> 1.
    const afterBoundary = Date.parse("2026-12-15T12:00:05.000Z");
    const r3 = runDelegationScriptProbeSync({
      script,
      nowMs: afterBoundary,
      timezone: "Asia/Shanghai",
      quietWindow: { start: "20:00", end: "09:00", timezone: "Asia/Shanghai" },
    });
    expect(r3).toMatchObject({ ok: true, state: "resting", reason: "20:00:1" });

    // Same window & same side of boundary 5s later -> cache hit (no extra script run).
    const r4 = runDelegationScriptProbeSync({
      script,
      nowMs: afterBoundary + 5_000,
      timezone: "Asia/Shanghai",
      quietWindow: { start: "20:00", end: "09:00", timezone: "Asia/Shanghai" },
    });
    expect(r4).toMatchObject({ ok: true, state: "resting", reason: "20:00:1" });
    expect(readFileSync(countFile, "utf8").trim().split("\n")).toHaveLength(3);
  });

  it("forwards policy quiet_window from delegation-state sync/async/returnOnline callers", async () => {
    const dir = makeTempDir("owlgate-del-state-qw-");
    const script = writeEnvProbeScript(dir);
    const store = new SqliteV1Store(join(dir, "owlgate.v1.sqlite"));
    const policy: OwlGatePolicy = {
      version: 1,
      delegation: {
        enabled: true,
        quiet_window: { start: "20:00", end: "09:00", timezone: "Asia/Shanghai" },
        script,
      },
      roles: { oracle: [], reviewer: [] },
      rules: [{ default: true, then: { action: "review" } }],
    };
    const nowMs = Date.parse("2026-12-15T12:07:00.000Z"); // 20:07 Asia/Shanghai
    try {
      const syncView = syncAndResolveDelegationSync({ store, policy, nowMs });
      expect(syncView.presence).toBe("resting");
      expect(syncView.route).toBe("script_resting");
      expect(syncView.scriptProbe?.reason).toBe("Asia/Shanghai|20:00|09:00|1");

      const asyncView = await syncAndResolveDelegation({ store, policy, nowMs, bypassScriptCache: true });
      expect(asyncView.presence).toBe("resting");
      expect(asyncView.scriptProbe?.reason).toBe("Asia/Shanghai|20:00|09:00|1");

      // returnOnlineDelegation runs the probe with quietWindow too, sees script_resting, and creates a bounded online override.
      const onlineRes = await returnOnlineDelegation({ store, policy, nowMs });
      expect(onlineRes.ok).toBe(true);
      if (onlineRes.ok) {
        expect(onlineRes.overrideExpiresAt).toBeTruthy();
        expect(onlineRes.state.presence).toBe("online");
        expect(onlineRes.state.reasonCode).toBe("online_override");
      }
    } finally {
      store.close();
    }
  });

  it("supports --quiet-window <HH:MM-HH:MM|none> in owlgate presence test-script and rejects invalid values", async () => {
    const dir = makeTempDir("owlgate-cli-qw-");
    const script = writeEnvProbeScript(dir);
    const globalPolicyPath = join(dir, "policy.yaml");
    writeFileSync(
      globalPolicyPath,
      [
        "version: 1",
        "delegation:",
        "  quiet_window: { start: '23:00', end: '08:30', timezone: 'Asia/Shanghai' }",
        `  script: ${JSON.stringify(script)}`,
      ].join("\n") + "\n",
      "utf8",
    );
    const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPolicyPath };

    const fromPolicy = await runCli(["presence", "test-script", "--json"], { cwd: dir, env });
    expect(fromPolicy.exitCode).toBe(0);
    expect(String(fromPolicy.output.data?.["reason"])).toMatch(/^Asia\/Shanghai\|23:00\|08:30\|[01]$/);

    const overridden = await runCli(["presence", "test-script", "--timezone", "UTC", "--quiet-window", "20:00-09:00", "--json"], { cwd: dir, env });
    expect(overridden.exitCode).toBe(0);
    expect(String(overridden.output.data?.["reason"])).toMatch(/^UTC\|20:00\|09:00\|[01]$/);

    const cleared = await runCli(["presence", "test-script", "--quiet-window", "none", "--json"], { cwd: dir, env });
    expect(cleared.exitCode).toBe(0);
    expect(cleared.output.data?.["reason"]).toBe("Asia/Shanghai|<unset>|<unset>|<unset>");

    const invalid = await runCli(["presence", "test-script", "--quiet-window", "09:00-09:00", "--json"], { cwd: dir, env });
    expect(invalid.exitCode).toBe(2);
    expect(invalid.output.error?.code).toBe("INVALID_QUIET_WINDOW");
  });
});

describe.skipIf(process.platform === "win32")("a probe script that starts a slower program", () => {
  it("fails at its deadline and lets the command end, while that program still holds the output", async () => {
    const dir = makeTempDir("owlgate-probe-held-"), script = join(dir, "probe.sh"), pidFile = join(dir, "pid");
    writeFileSync(script, `#!/bin/sh\nsleep 60 &\necho $! >> "${pidFile}"\nwait\necho online\n`, { mode: 0o755 });
    try {
      const startedAt = Date.now(), probe = await runDelegationScriptProbe({ script, timeoutMs: 300, bypassCache: true });
      expect(probe).toMatchObject({ ok: false, error: "Script timed out after 300ms" });
      expect(Date.now() - startedAt).toBeLessThan(3_000);
      const cli = spawnSync(process.execPath, [...CLI_ARGS, "presence", "test-script", "--script", script, "--repo-root", dir, "--json"], {
        cwd: dir, encoding: "utf8", timeout: 12_000, env: { ...process.env, OWLGATE_STATE_DIR: dir },
      });
      expect(cli.error).toBeUndefined();
      expect(cli.stdout).toContain("Script timed out after 2000ms");
    } finally {
      for (const pid of readFileSync(pidFile, "utf8").split("\n").filter(Boolean)) try { process.kill(Number(pid), "SIGKILL"); } catch {}
    }
  });
});
