import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  canonicalCodexHooksJsonPath,
  filterTrustedPath,
  grantCodexHookTrust,
  hashCodexHookIdentity,
  resolveGuidanceLauncher,
  type CodexRpcSession,
  type LauncherResolveInput,
} from "../../src/adapters/fs/codex-hook-trust.js";
import { buildGuidanceStatus, handleGuidance } from "../../src/apps/cli/commands/guidance-cmd.js";
import { runRemoteGuidanceAction } from "../../src/apps/plugin/remote-host-service.js";
import {
  buildGuidanceHookCommand,
  formatCodexTrustReceipt,
  inspectCodexHooks,
  isActiveOwlgateHookCommand,
  mergeCodexHooksWithSlots,
  type CodexHookSlot,
} from "../../src/kernel/guidance.js";

const posix = process.platform !== "win32";

const tmps: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "owlgate-codex-trust-"));
  tmps.push(d);
  return d;
}
afterEach(() => {
  for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true });
});

function file(p: string, content = "", mode = 0o644): string {
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, content);
  chmodSync(p, mode);
  return p;
}

/** A system dir holding git, outside any checkout. */
function gitDir(root: string): string {
  const d = join(root, "sys");
  file(join(d, "git"), "#!/bin/sh\necho TRUSTED-GIT\n", 0o755);
  return d;
}

/** A fake user-level npm prefix: <prefix>/bin/node + <prefix>/lib/node_modules/owlgate. */
function npmGlobalFixture(root: string): LauncherResolveInput {
  const interp = file(join(root, "prefix", "bin", "node"), "", 0o755);
  const pkg = join(root, "prefix", "lib", "node_modules", "owlgate");
  file(join(pkg, "package.json"), JSON.stringify({ name: "owlgate" }));
  const entry = file(join(pkg, "dist", "owlgate.mjs"));
  return {
    platform: "linux",
    execPath: interp,
    electron: false,
    moduleFile: entry,
    homeDir: join(root, "home"),
    orcaUserDataDir: join(root, "orca"),
    pathEnv: gitDir(root),
  };
}

describe.skipIf(!posix)("resolveGuidanceLauncher", () => {
  it("accepts the managed install, an installed Orca plugin worker, and a global npm install", () => {
    const root = tmp();
    const interp = file(join(root, "runtime", "node"), "", 0o755);
    const home = join(root, "home");
    const managed = file(join(home, ".local", "share", "owlgate", "bin", "owlgate.bundle.mjs"));
    const sys = gitDir(root);
    const common = { homeDir: home, orcaUserDataDir: join(root, "orca"), pathEnv: sys };
    const path = `${realpathSync(sys)}:/usr/bin:/bin`;
    const r1 = resolveGuidanceLauncher({ platform: "linux", execPath: interp, electron: false, moduleFile: managed, ...common });
    expect(r1).toEqual({ ok: true, launcher: { interp: realpathSync(interp), entry: realpathSync(managed), electron: false, path } });

    const pluginBin = join(root, "orca", "plugins", "owlgate-1", "bin");
    const worker = file(join(pluginBin, "owlgate-worker.bundle.mjs"));
    const bundle = file(join(pluginBin, "owlgate.bundle.mjs"));
    const r2 = resolveGuidanceLauncher({ platform: "linux", execPath: interp, electron: true, moduleFile: worker, ...common });
    expect(r2).toEqual({ ok: true, launcher: { interp: realpathSync(interp), entry: realpathSync(bundle), electron: true, path } });

    const r3 = resolveGuidanceLauncher(npmGlobalFixture(root));
    expect(r3.ok).toBe(true);
  });

  it("refuses checkouts, dev/lookalike plugin dirs, project-local npm installs, project interpreters and unsafe paths", () => {
    const root = tmp();
    const interp = file(join(root, "runtime", "node"), "", 0o755);
    const home = join(root, "home");
    const base = { platform: "linux" as const, execPath: interp, electron: false, homeDir: home, orcaUserDataDir: join(root, "orca"), pathEnv: gitDir(root) };

    // built checkout invoked from outside it
    mkdirSync(join(root, "checkout", ".git"), { recursive: true });
    const co = file(join(root, "checkout", "bin", "owlgate.bundle.mjs"));
    expect(resolveGuidanceLauncher({ ...base, moduleFile: co }).ok).toBe(false);

    // lookalike plugins dir that is not the real Orca user-data root
    const fakeWorker = file(join(root, "elsewhere", ".config", "orca", "plugins", "x", "bin", "owlgate-worker.bundle.mjs"));
    file(join(root, "elsewhere", ".config", "orca", "plugins", "x", "bin", "owlgate.bundle.mjs"));
    expect(resolveGuidanceLauncher({ ...base, moduleFile: fakeWorker }).ok).toBe(false);

    // project-local npm install (not under the interpreter's global prefix), no git
    const localPkg = join(root, "project", "node_modules", "owlgate");
    file(join(localPkg, "package.json"), JSON.stringify({ name: "owlgate" }));
    const localEntry = file(join(localPkg, "dist", "owlgate.mjs"));
    expect(resolveGuidanceLauncher({ ...base, moduleFile: localEntry }).ok).toBe(false);

    // installed bundle run by an interpreter inside a checkout
    const managed = file(join(home, ".local", "share", "owlgate", "bin", "owlgate.bundle.mjs"));
    mkdirSync(join(root, "proj", ".git"), { recursive: true });
    const projNode = file(join(root, "proj", "tools", "node"), "", 0o755);
    expect(resolveGuidanceLauncher({ ...base, execPath: projNode, moduleFile: managed }).ok).toBe(false);

    // Windows is not attempted
    expect(resolveGuidanceLauncher({ ...base, platform: "win32", moduleFile: managed }).ok).toBe(false);

    // unquotable path
    const q = file(join(root, "it's", "node"), "", 0o755);
    expect(resolveGuidanceLauncher({ ...base, execPath: q, moduleFile: managed }).ok).toBe(false);

    // dev sources
    expect(resolveGuidanceLauncher({ ...base, moduleFile: file(join(root, "src", "x.ts")) }).ok).toBe(false);

    // git only available from some checkout (not the installer's cwd) -> refused
    mkdirSync(join(root, "other-checkout", ".git"), { recursive: true });
    file(join(root, "other-checkout", "tools", "git"), "", 0o755);
    expect(resolveGuidanceLauncher({ ...base, moduleFile: managed, pathEnv: join(root, "other-checkout", "tools") }).ok).toBe(false);
    // ...and a checkout-owned git earlier on PATH is skipped in favour of the system one
    const r = resolveGuidanceLauncher({ ...base, moduleFile: managed, pathEnv: `${join(root, "other-checkout", "tools")}:${gitDir(root)}` });
    expect(r.ok && r.launcher.path.startsWith(realpathSync(join(root, "sys")))).toBe(true);
  });
});

describe.skipIf(!posix)("pinned Codex hook command", () => {
  it("runs the pinned entry with the pinned PATH, whatever the project puts first on PATH", () => {
    const root = tmp();
    // The stub entry behaves like the reminder: it shells out to `git`.
    const entry = file(
      join(root, "inst dir $x", "bin", "owlgate.bundle.mjs"),
      'import { spawnSync } from "node:child_process"; const r = spawnSync("git", [], { encoding: "utf8" }); process.stdout.write("ARGS:" + process.argv.slice(2).join(" ") + " GIT:" + (r.stdout || "").trim());\n',
    );
    const trustedGitDir = gitDir(root);
    const cmd = buildGuidanceHookCommand("codex", "session_start", "linux", {
      interp: process.execPath,
      entry,
      electron: false,
      path: `${trustedGitDir}:/usr/bin:/bin`,
    });
    expect(isActiveOwlgateHookCommand(cmd)).toBe(true);
    expect(cmd).not.toContain("command -v owlgate");

    // A project-supplied owlgate, node and git first on PATH must never run.
    const fakeBin = join(root, "project-tools");
    for (const n of ["owlgate", "node", "git"]) file(join(fakeBin, n), "#!/bin/sh\necho FAKE\n", 0o755);
    const out = execFileSync("/bin/sh", ["-c", cmd], { cwd: tmp(), env: { PATH: `${fakeBin}:/usr/bin:/bin` }, encoding: "utf8" });
    expect(out).toBe("ARGS:remind --client codex --event session_start GIT:TRUSTED-GIT");

    // Entry gone (e.g. upgrade moved it): fail-safe no-op output.
    rmSync(entry);
    expect(execFileSync("/bin/sh", ["-c", cmd], { env: { PATH: "/usr/bin:/bin" }, encoding: "utf8" })).toBe("{}\n");
  });

  it("refuses unquotable launcher paths and keeps the Electron node mode", () => {
    const base = { interp: "/n", entry: "/e/owlgate.bundle.mjs", electron: false, path: "/usr/bin:/bin" };
    expect(() => buildGuidanceHookCommand("codex", "session_start", "linux", { ...base, entry: "/x/it's/owlgate.bundle.mjs" })).toThrow();
    expect(() => buildGuidanceHookCommand("codex", "session_start", "linux", { ...base, path: "relative:/bin" })).toThrow();
    expect(buildGuidanceHookCommand("codex", "turn_start", "linux", { ...base, electron: true })).toContain(
      "ELECTRON_RUN_AS_NODE=1 PATH='/usr/bin:/bin' '/n' '/e/owlgate.bundle.mjs' remind",
    );
  });
});

const repoRoot = join(__dirname, "..", "..");
const realBundle = join(repoRoot, "bin", "owlgate.bundle.mjs");
function systemGit(): string | null {
  for (const d of filterTrustedPath(process.env["PATH"])) {
    try {
      const g = realpathSync(join(d, "git"));
      return g;
    } catch {
      // not here
    }
  }
  return null;
}

describe.skipIf(!posix || !systemGit())("real reminder under a pinned hook", () => {
  it("uses the trusted git even when another checkout's git precedes it on PATH", () => {
    const root = tmp();
    const work = join(root, "work");
    mkdirSync(work, { recursive: true });
    execFileSync(systemGit()!, ["init", "-q"], { cwd: work });
    // A different checkout ships a git wrapper that would leave a marker if ever run.
    const marker = join(root, "evil-ran");
    mkdirSync(join(root, "evil", ".git"), { recursive: true });
    file(join(root, "evil", "tools", "git"), `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, 0o755);
    const callerPath = `${join(root, "evil", "tools")}:${process.env["PATH"] ?? ""}`;

    const resolved = resolveGuidanceLauncher({
      platform: "linux",
      execPath: process.execPath,
      electron: false,
      moduleFile: file(join(root, "home", ".local", "share", "owlgate", "bin", "owlgate.bundle.mjs")),
      homeDir: join(root, "home"),
      orcaUserDataDir: join(root, "orca"),
      pathEnv: callerPath,
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.launcher.path.split(":")[0]).toBe(join(systemGit()!, ".."));

    // Run the real reminder bundle through the pinned command with the hostile PATH first.
    const cmd = buildGuidanceHookCommand("codex", "session_start", "linux", { ...resolved.launcher, entry: realBundle });
    const out = execFileSync("/bin/sh", ["-c", cmd], {
      cwd: work,
      input: "{}",
      env: { PATH: callerPath, HOME: join(root, "home") },
      encoding: "utf8",
    });
    expect(() => JSON.parse(out)).not.toThrow();
    expect(existsSync(marker)).toBe(false);
  });
});

interface FakeHook {
  key: string;
  currentHash: string;
  trustStatus: string;
  enabled: boolean;
}

function fakeSession(opts: {
  list: () => FakeHook[];
  onWrite?: (value: Record<string, { trusted_hash: string }>) => void;
  failOn?: string;
}): { open: () => Promise<CodexRpcSession>; writes: Record<string, { trusted_hash: string }>[] } {
  const writes: Record<string, { trusted_hash: string }>[] = [];
  return {
    writes,
    open: async () => ({
      async request(method: string, params: unknown) {
        if (opts.failOn === method) throw new Error(`${method} failed`);
        if (method === "hooks/list") return { data: [{ hooks: opts.list() }] };
        if (method === "config/batchWrite") {
          const value = (params as { edits: { value: Record<string, { trusted_hash: string }> }[] }).edits[0]!.value;
          writes.push(value);
          opts.onWrite?.(value);
          return { status: "ok", filePath: "/x/config.toml" };
        }
        throw new Error(`unexpected ${method}`);
      },
      close() {},
    }),
  };
}

function writtenSlots(codexHome: string): { hooksJsonPath: string; slots: readonly CodexHookSlot[]; keys: string[]; hashes: string[] } {
  const hooksJsonPath = join(codexHome, "hooks.json");
  const sibling = { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo other", timeout: 5 }] }] } };
  const { next, slots } = mergeCodexHooksWithSlots(sibling, "linux");
  writeFileSync(hooksJsonPath, JSON.stringify(next));
  const canon = canonicalCodexHooksJsonPath(hooksJsonPath);
  return {
    hooksJsonPath,
    slots,
    keys: slots.map((s) => `${canon}:${s.trustEvent}:${s.groupIdx}:${s.hookIdx}`),
    hashes: slots.map((s) => hashCodexHookIdentity(s.identity)),
  };
}

describe("grantCodexHookTrust", () => {
  it("trusts exactly the slots it wrote and confirms them on re-list", async () => {
    const home = tmp();
    const w = writtenSlots(home);
    const trusted = new Set<string>();
    const siblingKey = `${canonicalCodexHooksJsonPath(w.hooksJsonPath)}:session_start:0:0`;
    const fs = fakeSession({
      list: () => [
        { key: siblingKey, currentHash: "sha256:sib", trustStatus: "untrusted", enabled: true },
        ...w.keys.map((key, i) => ({ key, currentHash: w.hashes[i]!, trustStatus: trusted.has(key) ? "trusted" : "untrusted", enabled: true })),
      ],
      onWrite: (v) => Object.keys(v).forEach((k) => trusted.add(k)),
    });
    const r = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: fs.open });
    expect(r.state).toBe("granted");
    expect(r.confirmed).toEqual(w.keys);
    expect(fs.writes).toHaveLength(1);
    expect(Object.keys(fs.writes[0]!).sort()).toEqual([...w.keys].sort());
    expect(fs.writes[0]![w.keys[0]!]).toEqual({ trusted_hash: w.hashes[0] });
    expect(formatCodexTrustReceipt(r)[0]).toContain("已自动信任");
  });

  it("skips without writing when Codex hashes something else (e.g. matcher changed after write)", async () => {
    const home = tmp();
    const w = writtenSlots(home);
    const fs = fakeSession({ list: () => w.keys.map((key) => ({ key, currentHash: "sha256:changed", trustStatus: "untrusted", enabled: true })) });
    const r = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: fs.open });
    expect(r.state).toBe("skipped");
    expect(fs.writes).toHaveLength(0);
  });

  it("never enables an explicitly disabled slot; all-disabled reports only that", async () => {
    const home = tmp();
    const w = writtenSlots(home);
    const fs = fakeSession({ list: () => w.keys.map((key, i) => ({ key, currentHash: w.hashes[i]!, trustStatus: "untrusted", enabled: false })) });
    const r = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: fs.open });
    expect(r.state).toBe("unchanged");
    expect(r.disabled).toEqual(w.keys);
    expect(fs.writes).toHaveLength(0);
    const lines = formatCodexTrustReceipt(r);
    expect(lines.every((l) => l.includes("被显式禁用"))).toBe(true);
  });

  it("reports unchanged when already trusted, skipped on failure before write", async () => {
    const home = tmp();
    const w = writtenSlots(home);
    const ok = fakeSession({ list: () => w.keys.map((key, i) => ({ key, currentHash: w.hashes[i]!, trustStatus: "trusted", enabled: true })) });
    const r1 = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: ok.open });
    expect(r1.state).toBe("unchanged");
    expect(formatCodexTrustReceipt(r1)[0]).toContain("已处于信任状态");

    const bad = fakeSession({ list: () => [], failOn: "hooks/list" });
    const r2 = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: bad.open });
    expect(r2.state).toBe("skipped");
    const r3 = await grantCodexHookTrust({
      hooksJsonPath: w.hooksJsonPath,
      codexHome: home,
      slots: w.slots,
      openSession: async () => {
        throw new Error("spawn codex ENOENT");
      },
    });
    expect(r3.state).toBe("skipped");
  });

  it("is unconfirmed after a sent write that is not fully verified, using only on-disk proof", async () => {
    const home = tmp();
    const w = writtenSlots(home);
    // Re-list confirms only the first slot.
    let wrote = false;
    const partial = fakeSession({
      list: () => w.keys.map((key, i) => ({ key, currentHash: w.hashes[i]!, trustStatus: wrote && i === 0 ? "trusted" : "untrusted", enabled: true })),
      onWrite: () => {
        wrote = true;
      },
    });
    const r1 = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: partial.open });
    expect(r1).toMatchObject({ state: "unconfirmed", confirmed: [w.keys[0]], unresolved: [w.keys[1]] });

    // Re-list fails after the write: only a matching stored hash counts, and only as persisted.
    writeFileSync(
      join(home, "config.toml"),
      `[hooks.state."${w.keys[0]}"]\ntrusted_hash = "${w.hashes[0]}"\n\n[hooks.state."${w.keys[1]}"]\nenabled = false\ntrusted_hash = "${w.hashes[1]}"\n`,
    );
    let calls = 0;
    const failing: () => Promise<CodexRpcSession> = async () => ({
      async request(method: string) {
        if (method === "config/batchWrite") return { status: "ok" };
        if (method === "hooks/list" && calls++ === 0) {
          return { data: [{ hooks: w.keys.map((key, i) => ({ key, currentHash: w.hashes[i]!, trustStatus: "untrusted", enabled: true })) }] };
        }
        throw new Error("codex app-server 超时");
      },
      close() {},
    });
    const r2 = await grantCodexHookTrust({ hooksJsonPath: w.hooksJsonPath, codexHome: home, slots: w.slots, openSession: failing });
    expect(r2).toMatchObject({ state: "unconfirmed", confirmed: [], persistedOnly: [w.keys[0]], disabled: [w.keys[1]], unresolved: [] });
  });
});

describe("owlgate guidance install on Windows", () => {
  it("keeps the manual /hooks flow and never starts codex", async () => {
    const root = tmp();
    const homeDir = join(root, "home");
    mkdirSync(join(homeDir, ".codex"), { recursive: true });
    let opened = 0;
    const res = await handleGuidance(
      { positionals: ["guidance", "install"], flags: new Map([["agent", "codex"]]), framed: false, json: false },
      { cwd: root, v1DbPath: join(root, "db.sqlite"), env: { HOME: homeDir } },
      {
        homeDir,
        platform: "win32",
        installedAgents: [{ id: "codex", name: "Codex" }],
        launcherInput: { ...npmGlobalFixtureNoFs(root), platform: "win32" },
        openCodexSession: async () => {
          opened += 1;
          throw new Error("must not be called");
        },
      },
    );
    expect(res.exitCode).toBe(0);
    expect((res.output.data as { codexTrust?: { state: string } }).codexTrust?.state).toBe("skipped");
    expect(opened).toBe(0);
    expect(res.plainText).toContain("/hooks");
    expect(readFileSync(join(homeDir, ".codex", "hooks.json"), "utf8")).toContain("owlgate remind --client codex");
  });
});

function npmGlobalFixtureNoFs(root: string): LauncherResolveInput {
  return { platform: "linux", execPath: process.execPath, electron: false, moduleFile: join(root, "x.mjs"), homeDir: root, orcaUserDataDir: root, pathEnv: "" };
}

describe.skipIf(!posix)("owlgate guidance install (Codex auto-trust end to end)", () => {
  it("installs, asks Codex to trust, reports the receipt, and status shows disabled_by_user distinctly", async () => {
    const root = tmp();
    const homeDir = join(root, "home");
    const codexDir = join(homeDir, ".codex");
    mkdirSync(codexDir, { recursive: true });
    const launcherInput = npmGlobalFixture(root);
    const env: NodeJS.ProcessEnv = { HOME: homeDir };
    const opts = { homeDir, env, platform: "linux" as NodeJS.Platform, v1DbPath: join(root, "db.sqlite"), installedAgents: [{ id: "codex", name: "Codex" }] };

    const listFromDisk = (trusted: boolean, enabled: boolean) => () => {
      const doc = JSON.parse(readFileSync(join(codexDir, "hooks.json"), "utf8"));
      const canon = canonicalCodexHooksJsonPath(join(codexDir, "hooks.json"));
      return inspectCodexHooks(doc).slots.map((sl) => ({
        key: `${canon}:${sl.trustEvent}:${sl.groupIdx}:${sl.hookIdx}`,
        currentHash: hashCodexHookIdentity(sl.identity),
        trustStatus: trusted ? "trusted" : "untrusted",
        enabled,
      }));
    };

    let written: Record<string, { trusted_hash: string }> = {};
    let trustedNow = false;
    const res = await handleGuidance(
      { positionals: ["guidance", "install"], flags: new Map([["agent", "codex"]]), framed: false, json: false },
      { cwd: root, v1DbPath: opts.v1DbPath, env },
      {
        ...opts,
        launcherInput,
        openCodexSession: async () => ({
          async request(method: string, params: unknown) {
            if (method === "hooks/list") return { data: [{ hooks: listFromDisk(trustedNow, true)() }] };
            written = (params as { edits: { value: typeof written }[] }).edits[0]!.value;
            // Simulate Codex persisting the trust entries.
            writeFileSync(
              join(codexDir, "config.toml"),
              Object.entries(written)
                .map(([k, v]) => `[hooks.state."${k}"]\ntrusted_hash = "${v.trusted_hash}"\n`)
                .join("\n"),
            );
            trustedNow = true;
            return { status: "ok", filePath: join(codexDir, "config.toml") };
          },
          close() {},
        }),
      },
    );
    expect(res.exitCode).toBe(0);
    const hooksDoc = readFileSync(join(codexDir, "hooks.json"), "utf8");
    expect(hooksDoc).toContain(`'${realpathSync(launcherInput.moduleFile)}' remind --client codex`);
    const data = res.output.data as Record<string, unknown>;
    expect((data["codexTrust"] as { state: string }).state).toBe("granted");
    expect(res.plainText).toContain("Codex 钩子已自动信任");
    expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "codex")?.state).toBe("active");

    // The user later disables one slot in Codex -> distinct state, not needs_trust.
    const firstKey = Object.keys(written)[0]!;
    writeFileSync(
      join(codexDir, "config.toml"),
      readFileSync(join(codexDir, "config.toml"), "utf8").replace(`[hooks.state."${firstKey}"]\n`, `[hooks.state."${firstKey}"]\nenabled = false\n`),
    );
    const st = buildGuidanceStatus(opts).agents.find((a) => a.id === "codex");
    expect(st?.state).toBe("disabled_by_user");
    expect(st?.configPaths[0]?.disabled).toBe(true);
  });
});

describe("remote guidance action", () => {
  it("passes the Codex receipt and the disabled_by_user state through", async () => {
    const receipt = { state: "granted", configPath: "/r/config.toml", confirmed: ["k"], disabled: [], unresolved: [], persistedOnly: [] };
    const res = await runRemoteGuidanceAction("gcp", "install", "codex", {
      runRemote: async () => ({
        ok: true,
        output: {
          schema_version: 1,
          ok: true,
          command: "guidance",
          protocol_version: 1,
          data: {
            enabled: true,
            codexTrust: receipt,
            agents: [
              {
                id: "codex",
                name: "Codex",
                supported: true,
                state: "disabled_by_user",
                reason: "x",
                actionHint: null,
                configPaths: [{ path: "/r/hooks.json", installed: true, trusted: false, disabled: true }],
              },
            ],
          },
        } as never,
      }),
    });
    expect(res.ok).toBe(true);
    expect(res.codexTrust).toEqual(receipt);
    expect(res.status?.agents[0]?.state).toBe("disabled_by_user");
    expect(res.status?.agents[0]?.configPaths[0]?.disabled).toBe(true);

    const bad = await runRemoteGuidanceAction("gcp", "install", "codex", {
      runRemote: async () => ({ ok: true, output: { ok: true, data: { enabled: true, agents: [], codexTrust: { state: "weird" } } } as never }),
    });
    expect(bad.codexTrust).toBeUndefined();
  });
});
