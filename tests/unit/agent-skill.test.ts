import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installAgentSkill, inspectAgentSkill, reminderRule } from "../../src/adapters/fs/agent-skill.js";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { buildGuidanceStatus, handleGuidance } from "../../src/apps/cli/commands/guidance-cmd.js";
import { runCli } from "../../src/apps/cli/index.js";

const SOURCE = join(import.meta.dirname, "..", "..", "skills", "owlgate");
const MANIFEST = ".owlgate-managed.json";
const ALL = ["claude", "antigravity", "codex", "opencode", "pi"];
let home: string;
const at = (...parts: string[]) => join(home, ...parts, "skills", "owlgate");
const files = (dir: string) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1)).sort();
const read = (dir: string, rel = "SKILL.md") => readFileSync(join(dir, rel), "utf8");

const options = (cliVersion = "5.0.0", agents = ALL) => ({
  homeDir: home, env: { HOME: home }, platform: "linux" as const, cliVersion, v1DbPath: join(home, "v1.sqlite"),
  installedAgents: agents.map((id) => ({ id, name: id })),
  codexFallbackDirs: [],
});
const run = async (sub: string, agent?: string, opts = options()) => {
  const res = await handleGuidance(
    { positionals: ["guidance", sub], flags: new Map(agent ? [["agent", agent]] : []), json: false },
    { cwd: home, v1DbPath: opts.v1DbPath, env: opts.env, cliVersion: opts.cliVersion }, opts,
  );
  expect(res.exitCode).toBe(0);
  return res;
};
const skillState = (id: string, opts = options()) => buildGuidanceStatus(opts).agents.find((a) => a.id === id)?.skill?.state;
/** A copy that an older CLI installed: manifest and hashes agree, content differs from the bundle. */
const makeOutdated = (dir: string, version = "4.0.0") => {
  installAgentSkill("codex", options(version));
  if (dir !== at(".agents")) throw new Error("unexpected target");
  rmSync(join(dir, "principles.md"));
  const m = JSON.parse(read(dir, MANIFEST)) as { files: Record<string, string> };
  delete m.files["principles.md"];
  writeFileSync(join(dir, MANIFEST), JSON.stringify(m));
};
const remind = (extra: Record<string, string> = {}, git = true) => {
  const repo = join(home, git ? "repo" : "plain");
  if (!git) mkdirSync(repo, { recursive: true });
  else if (!existsSync(repo)) { mkdirSync(repo); runGit(repo, ["init", "-q", "-b", "main"]); runGit(repo, ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "init"]); }
  return runCli(["remind", "--client", "codex", "--event", "session_start"], {
    cwd: repo, v1DbPath: join(home, "v1.sqlite"), stateDir: join(home, "state"), cliVersion: "5.0.0",
    stdinText: JSON.stringify({ cwd: repo, session_id: "s", source: "startup" }), env: { HOME: home, ...extra },
  });
};

beforeEach(() => { home = mkdtempSync(join(tmpdir(), "owlgate-skill-")); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

describe("agent skill install", () => {
  it("keeps the entry short and all operation guides reachable after installation", () => {
    installAgentSkill("codex", options());
    const dir = at(".agents"), entry = read(dir);
    expect(entry.length).toBeLessThan(1600);
    const delegation = read(dir, "references/delegation.md");
    expect(delegation).toContain(reminderRule("delegation"));
    expect(delegation).toMatch(/owlgate oracle decide[\s\S]*DECIDE[\s\S]*data\.option_id[\s\S]*owlgate presence status/);
    for (const file of files(dir)) {
      if (/\.(md|yaml)$/.test(file)) expect(read(dir, file), file).not.toMatch(/\p{Script=Han}/u);
    }
    const topics = readdirSync(join(dir, "references"));
    expect(topics.length).toBeGreaterThan(0);
    for (const name of topics) expect(entry).toContain(`(./references/${name})`);
    for (const file of ["SKILL.md", ...topics.map(name => `references/${name}`)]) {
      for (const [, target] of read(dir, file).replace(/`[^`\n]*`/g, "").matchAll(/\]\((?!https?:)([^)#]+)(?:#[^)]*)?\)/g)) {
        expect(existsSync(join(dir, dirname(file), target!)), target).toBe(true);
      }
    }
  });

  it("keeps the same pre-edit rule for a one-line fix with confirmation on and guidance off", async () => {
    await run("install");
    await run("off");
    const path = join(home, "policy.yaml");
    writeFileSync(path, "version: 1\noracle:\n  confirm_plans: true\n");
    expect((await remind({ OWLGATE_GLOBAL_POLICY_PATH: path })).output.data).toMatchObject({ reason: "guidance_disabled" });
    const dir = at(".agents"), plan = read(dir, "references/plan.md");
    expect(read(dir, "references/owner.md")).toContain("(plan.md#owner-confirmation)");
    expect(plan).toContain(reminderRule("plan"));
    expect(plan).toContain("one-line fix");
    expect(plan.split("## Owner confirmation")[1]).toContain(reminderRule("confirm"));
    expect(reminderRule("confirm")).toMatch(/before any edit.*owlgate oracle plan.*wait for explicit approval/);
    expect(read(dir, "references/review.md")).toContain(reminderRule("review"));
  });

  it("installs the bundled skill at the three documented locations and is idempotent", async () => {
    expect(skillState("claude")).toBe("missing");
    await run("install");
    for (const dir of [at(".claude"), at(".agents"), at(".gemini", "config")]) {
      expect(files(dir)).toEqual([MANIFEST, ...files(SOURCE)].sort());
      expect(read(dir)).toBe(read(SOURCE));
    }
    expect(ALL.map((id) => skillState(id))).toEqual(ALL.map(() => "ready"));
    expect(existsSync(at(".codex"))).toBe(false);
    const again = await run("install");
    expect((again.output.data as { updatedPaths: string[] }).updatedPaths.filter((p) => p.includes("skills"))).toEqual([]);
  });

  it("never changes a symlink, an unmanaged copy, an edited copy or a broken symlink", async () => {
    const library = join(home, "library");
    mkdirSync(library);
    writeFileSync(join(library, "SKILL.md"), "from another tool");
    mkdirSync(join(home, ".claude", "skills"), { recursive: true });
    symlinkSync(library, at(".claude"));
    mkdirSync(at(".gemini", "config"), { recursive: true });
    writeFileSync(join(at(".gemini", "config"), "SKILL.md"), "hand copied");
    installAgentSkill("codex", options());
    writeFileSync(join(at(".agents"), "SKILL.md"), "edited by the user");

    for (const sub of ["install", "uninstall"]) {
      await run(sub);
      expect(lstatSync(at(".claude")).isSymbolicLink()).toBe(true);
      expect(files(library)).toEqual(["SKILL.md"]);
      expect(read(library)).toBe("from another tool");
      expect(read(at(".gemini", "config"))).toBe("hand copied");
      expect(read(at(".agents"))).toBe("edited by the user");
    }
    expect(skillState("claude")).toBe("external");
    expect(skillState("codex")).toBe("external");

    rmSync(library, { recursive: true });
    const res = await run("install", "claude");
    expect(lstatSync(at(".claude")).isSymbolicLink()).toBe(true);
    expect(skillState("claude")).toBe("missing");
    expect(res.output.warnings?.join()).toContain("not managed by OwlGate");
  });

  it("uses a copy in the agent's own directory and leaves the shared directory alone", async () => {
    mkdirSync(at(".codex"), { recursive: true });
    writeFileSync(join(at(".codex"), "SKILL.md"), "codex copy");
    await run("install", "codex");
    expect(skillState("codex")).toBe("external");
    expect(existsSync(at(".agents"))).toBe(false);
  });

  it("repairs one Claude profile while preserving an external copy in another", async () => {
    const profile = join(home, ".config", "orca", "claude-profiles", "work", "home");
    mkdirSync(profile, { recursive: true });
    writeFileSync(join(profile, "settings.json"), "{}");
    mkdirSync(at(".claude"), { recursive: true });
    writeFileSync(join(at(".claude"), "SKILL.md"), "external");
    expect(inspectAgentSkill("claude", options())).toEqual({ state: "missing", path: join(profile, "skills", "owlgate") });
    await run("install", "claude");
    expect(read(at(".claude"))).toBe("external");
    expect(read(join(profile, "skills", "owlgate"))).toBe(read(SOURCE));
    expect(skillState("claude")).toBe("external");
  });

  it("keeps the shared copy until the last agent that uses it is removed", async () => {
    await run("install");
    await run("uninstall", "codex");
    expect(existsSync(at(".agents"))).toBe(true);
    await run("uninstall");
    for (const dir of [at(".claude"), at(".agents"), at(".gemini", "config")]) expect(existsSync(dir)).toBe(false);
  });

  it("removes our shared copy after another tool adds one in the agent's own directory", async () => {
    await run("install", "codex");
    mkdirSync(at(".codex"), { recursive: true });
    writeFileSync(join(at(".codex"), "SKILL.md"), "from another tool");
    await run("uninstall", "codex");
    expect(existsSync(at(".agents"))).toBe(false);
    expect(read(at(".codex"))).toBe("from another tool");
  });

  it("still installs the hooks when the skill directory cannot be written", async () => {
    writeFileSync(join(home, ".agents"), "a file in the way");
    const res = await run("install", "pi");
    expect(res.output.warnings?.join()).toContain("Could not install the OwlGate skill");
    expect(buildGuidanceStatus(options()).agents.find((a) => a.id === "pi")?.state).toBe("active");
  });

  it("repairs a skill without turning paused reminders back on", async () => {
    await run("install");
    await run("off");
    rmSync(at(".claude"), { recursive: true });
    await run("install", "claude");
    expect(skillState("claude")).toBe("ready");
    expect(buildGuidanceStatus(options()).enabled).toBe(false);
  });

  it.each([
    { target: "Antigravity", agent: "antigravity" },
    { target: "all agents", agent: undefined },
  ])("keeps reminders paused when installing $target adds no new hooks", async ({ agent }) => {
    const opts = options(undefined, ["claude", "antigravity"]);
    const hooks = join(home, ".gemini", "config", "hooks.json");
    mkdirSync(dirname(hooks), { recursive: true });
    writeFileSync(hooks, "{ invalid json");
    await run("install", "claude", opts);
    await run("off", undefined, opts);
    const paused = {
      enabled: false,
      agents: [{ id: "claude", state: "paused_by_switch" }, { id: "antigravity", state: "not_installed" }],
    };
    expect(buildGuidanceStatus(opts)).toMatchObject(paused);

    const result = await run("install", agent, opts);
    expect(result.output.warnings?.join()).toContain("not valid JSON");
    expect(readFileSync(hooks, "utf8")).toBe("{ invalid json");
    expect(result.output.data).toMatchObject(paused);
    expect(buildGuidanceStatus(opts)).toMatchObject(paused);
  });

  it("resumes reminders for new hooks but leaves them paused on reinstall", async () => {
    const opts = options(undefined, ["claude", "antigravity"]);
    await run("install", "claude", opts);
    await run("off", undefined, opts);
    await run("install", "claude", opts);
    expect(buildGuidanceStatus(opts).enabled).toBe(false);

    await run("install", "antigravity", opts);
    expect(buildGuidanceStatus(opts)).toMatchObject({
      enabled: true,
      agents: [{ id: "claude", state: "active" }, { id: "antigravity", state: "active" }],
    });
  });
});

describe("session_start skill refresh", () => {
  it("updates an outdated managed copy, also while reminders are paused", async () => {
    const store = new SqliteV1Store(join(home, "v1.sqlite"));
    try { store.setSetting("guidance", "0"); } finally { store.close(); }
    makeOutdated(at(".agents"));
    expect(skillState("codex")).toBe("outdated");
    await remind();
    expect(skillState("codex")).toBe("ready");
    expect(files(at(".agents"))).toContain("principles.md");
    expect(readdirSync(join(home, ".agents", "skills"))).toEqual(["owlgate"]);
  });

  it("updates an outdated copy outside a Git repository", async () => {
    makeOutdated(at(".agents"));
    expect((await remind({}, false)).output.data).toMatchObject({ emitted: false, reason: "not_git_repo" });
    expect(skillState("codex")).toBe("ready");
  });

  it("does not install a missing skill, downgrade a newer copy or run in a gate worker", async () => {
    await remind();
    expect(existsSync(at(".agents"))).toBe(false);
    makeOutdated(at(".agents"), "6.0.0");
    await remind();
    expect(files(at(".agents"))).not.toContain("principles.md");
    rmSync(at(".agents"), { recursive: true });
    makeOutdated(at(".agents"));
    await remind({ OWLGATE_ACTIVE: "1" });
    expect(files(at(".agents"))).not.toContain("principles.md");
  });

  it("does not refresh from an active review terminal while reminders are paused", async () => {
    makeOutdated(at(".agents"));
    const now = new Date().toISOString(), store = new SqliteV1Store(join(home, "v1.sqlite"));
    try {
      store.setSetting("guidance", "0");
      store.upsertCase({
        caseId: "rev-live", role: "reviewer", kind: "review", repo: "local/repo", branch: "main", worktreePath: join(home, "repo"),
        status: "running", round: 1, baseSha: "aaa", lastReviewedSha: null, planPath: null, planHash: null, createdAt: now, updatedAt: now,
      });
      store.upsertRound({
        caseId: "rev-live", round: 1, headSha: "bbb", trigger: "manual", ruleIndex: null, reason: "default", agent: "codex", model: "gpt", effort: "high",
        family: "openai", orcaRunId: "r", orcaTaskId: "t", orcaDispatchId: "d", terminalHandle: "term-worker", sessionId: null, result: null, startedAt: now, endedAt: null,
      });
    } finally { store.close(); }
    await remind({ ORCA_TERMINAL_HANDLE: "term-worker" });
    await remind({ ORCA_TERMINAL_HANDLE: "term-worker" }, false);
    expect(skillState("codex")).toBe("outdated");
  });
});
