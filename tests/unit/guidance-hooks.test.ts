import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  discoverClaudeSettingsPaths,
  inspectClientGuidanceHooks,
  installClientGuidanceHooks,
  uninstallClientGuidanceHooks,
} from "../../src/adapters/fs/client-hooks.js";
import { canonicalCodexHooksJsonPath, hashCodexHookIdentity } from "../../src/adapters/fs/codex-hook-trust.js";
import { buildGuidanceStatus, handleGuidance } from "../../src/apps/cli/commands/guidance-cmd.js";
import { runCli } from "../../src/apps/cli/index.js";
import {
  codexHookIdentity,
  codexSlotsTrust,
  buildGuidanceHookCommand,
  CODEX_INERT_CMD_POSIX,
  formatHookRemindOutput,
  inspectAntigravityHooks,
  inspectClaudeSettingsHooks,
  inspectCodexHooks,
  isOwlgateSpecPrompt,
  mergeAntigravityHooks,
  mergeClaudeSettingsHooks,
  mergeCodexHooks,
  OWLGATE_GUIDANCE_HOOK_KEY,
  parseCodexHookTrustState,
  removeAntigravityHooks,
  removeClaudeSettingsHooks,
  removeCodexHooks,
  summarizeAgentGuidanceStatus,
} from "../../src/kernel/guidance.js";

describe("kernel/guidance: pure hook merge/remove/trust/status contracts", () => {
  it("merges and removes Antigravity hooks alongside existing orca-status without clobbering", async () => {
    const existing = {
      "orca-status": {
        SessionStart: [{ type: "command", command: "/home/dev/.orca/agent-hooks/antigravity.sh", timeout: 5 }],
      },
    };
    const merged = mergeAntigravityHooks(existing, "linux");
    expect(merged["orca-status"]).toEqual(existing["orca-status"]);
    expect(inspectAntigravityHooks(merged).installed).toBe(true);
    expect(OWLGATE_GUIDANCE_HOOK_KEY in merged).toBe(true);

    const mergedAgain = mergeAntigravityHooks(merged, "linux");
    expect(mergedAgain).toEqual(merged);

    const removed = removeAntigravityHooks(merged);
    expect(removed.changed).toBe(true);
    expect(inspectAntigravityHooks(removed.next).installed).toBe(false);
    expect(removed.next["orca-status"]).toEqual(existing["orca-status"]);
    expect(removeAntigravityHooks(removed.next).changed).toBe(false);
  });

  it("merges and removes Claude SessionStart and UserPromptSubmit hooks idempotently", async () => {
    const existing = {
      hooks: {
        SessionStart: [
          { matcher: "", hooks: [{ type: "command", command: "/home/dev/.orca/agent-hooks/claude.sh" }] },
        ],
      },
    };
    const merged = mergeClaudeSettingsHooks(existing, "linux");
    expect(inspectClaudeSettingsHooks(merged).installed).toBe(true);
    expect(mergeClaudeSettingsHooks(merged, "linux")).toEqual(merged);

    const removed = removeClaudeSettingsHooks(merged);
    expect(removed.changed).toBe(true);
    expect(inspectClaudeSettingsHooks(removed.next).installed).toBe(false);
    const hooks = removed.next["hooks"] as Record<string, unknown[]>;
    expect(hooks["SessionStart"]).toHaveLength(1);
    expect(hooks["UserPromptSubmit"]).toBeUndefined();
  });

  it("preserves Codex positional trust keys on non-trailing uninstall and reuses inert slots on reinstall", async () => {
    const initial = {
      hooks: {
        SessionStart: [
          { matcher: "", hooks: [{ type: "command", command: "echo user-before" }] },
        ],
        UserPromptSubmit: [
          { hooks: [{ type: "command", command: "echo user-prompt-before" }] },
        ],
      },
    };

    const installed = mergeCodexHooks(initial, "linux");
    const info1 = inspectCodexHooks(installed);
    expect(info1.installed).toBe(true);
    expect(info1.slots).toMatchObject([
      { eventKey: "SessionStart", trustEvent: "session_start", groupIdx: 1, hookIdx: 0 },
      { eventKey: "UserPromptSubmit", trustEvent: "user_prompt_submit", groupIdx: 1, hookIdx: 0 },
    ]);

    const trailingRemoved = removeCodexHooks(installed, "linux");
    expect(trailingRemoved.changed).toBe(true);
    expect(trailingRemoved.preservedInertSlots).toBe(0);
    expect((trailingRemoved.next["hooks"] as Record<string, unknown[]>)["SessionStart"]).toHaveLength(1);
    expect((trailingRemoved.next["hooks"] as Record<string, unknown[]>)["UserPromptSubmit"]).toHaveLength(1);

    const reinstalled = mergeCodexHooks(trailingRemoved.next, "linux");
    const withLaterUserHook = {
      hooks: {
        SessionStart: [
          ...((reinstalled["hooks"] as Record<string, unknown[]>)["SessionStart"]!),
          { matcher: "", hooks: [{ type: "command", command: "echo user-after" }] },
        ],
        UserPromptSubmit: [
          ...((reinstalled["hooks"] as Record<string, unknown[]>)["UserPromptSubmit"]!),
          { hooks: [{ type: "command", command: "echo user-prompt-after" }] },
        ],
      },
    };

    const nonTrailingRemoved = removeCodexHooks(withLaterUserHook, "linux");
    expect(nonTrailingRemoved.changed).toBe(true);
    expect(nonTrailingRemoved.preservedInertSlots).toBe(2);
    expect(inspectCodexHooks(nonTrailingRemoved.next).installed).toBe(false);
    const ssGroups = (nonTrailingRemoved.next["hooks"] as Record<string, Array<{ hooks: Array<{ command: string }> }>>)["SessionStart"]!;
    expect(ssGroups).toHaveLength(3);
    expect(ssGroups[0]!.hooks[0]!.command).toBe("echo user-before");
    expect(ssGroups[1]!.hooks[0]!.command).toBe(CODEX_INERT_CMD_POSIX);
    expect(ssGroups[2]!.hooks[0]!.command).toBe("echo user-after");

    const reused = mergeCodexHooks(nonTrailingRemoved.next, "linux");
    const ssAfterReuse = (reused["hooks"] as Record<string, Array<{ hooks: Array<{ command: string }> }>>)["SessionStart"]!;
    expect(ssAfterReuse).toHaveLength(3);
    expect(ssAfterReuse[1]!.hooks[0]!.command).toBe(buildGuidanceHookCommand("codex", "session_start", "linux"));
    expect(ssAfterReuse[2]!.hooks[0]!.command).toBe("echo user-after");
  });

  it("parses Codex config.toml [hooks.state] trust entries and requires the exact trusted_hash", async () => {
    const toml = `
model = "gpt-6"

[hooks.state."/home/dev/.codex/hooks.json:session_start:1:0"]
enabled = true
trusted_hash = "sha256:good"

[hooks.state."/home/dev/.codex/hooks.json:user_prompt_submit:1:0"]
"enabled" = false
trusted_hash = "sha256:good2"

[hooks.state."C:\\\\Users\\\\dev\\\\.codex\\\\hooks.json:session_start:0:0"]
trusted_hash = "sha256:win"

[other.section]
enabled = true
`;
    const state = parseCodexHookTrustState(toml);
    expect(state.get("/home/dev/.codex/hooks.json:session_start:1:0")).toEqual({ enabled: true, trustedHash: "sha256:good" });
    expect(state.get("/home/dev/.codex/hooks.json:user_prompt_submit:1:0")).toEqual({ enabled: false, trustedHash: "sha256:good2" });
    expect(state.get("C:\\Users\\dev\\.codex\\hooks.json:session_start:0:0")).toEqual({ trustedHash: "sha256:win" });

    const ss = { eventKey: "SessionStart", trustEvent: "session_start", groupIdx: 1, hookIdx: 0, identity: "ss" } as const;
    const ups = { eventKey: "UserPromptSubmit", trustEvent: "user_prompt_submit", groupIdx: 1, hookIdx: 0, identity: "ups" } as const;
    const hashOf = (id: string) => (id === "ss" ? "sha256:good" : id === "ups" ? "sha256:good2" : "sha256:other");
    expect(codexSlotsTrust("/home/dev/.codex/hooks.json", [ss], state, hashOf)).toBe("trusted");
    expect(codexSlotsTrust("/home/dev/.codex/hooks.json", [ss, ups], state, hashOf)).toBe("disabled");
    expect(codexSlotsTrust("/home/dev/.codex/hooks.json", [ss], state, () => "sha256:stale")).toBe("untrusted");
    expect(codexSlotsTrust("/home/dev/.codex/hooks.json", [{ ...ss, groupIdx: 9 }], state, hashOf)).toBe("untrusted");
  });

  it("parses Codex v0.172.0 quoted TOML headers, single-quoted segments, spaced dots, and inline hook state tables", () => {
    const toml = `
["hooks"."state"."/Users/lin/.codex/hooks.json:session_start:0:0"]
trusted_hash = "sha256:b0315c94aa11"

["hooks"."state"."/Users/lin/.codex/hooks.json:user_prompt_submit:0:0"]
trusted_hash = "sha256:c1426da5bb22"

[ 'hooks' . "state" . '/Users/lin/.codex/hooks.json:post_tool_use:2:0' ] # trailing comment
enabled = false
trusted_hash = 'sha256:d2537eb6cc33'

["hooks"."state"]
"/Users/lin/.codex/hooks.json:session_start:1:0" = { enabled = true, trusted_hash = "sha256:inline1" }
'/Users/lin/.codex/hooks.json:user_prompt_submit:1:0' = { trusted_hash = 'sha256:inline2' }

[other.table]
"/Users/lin/.codex/hooks.json:session_start:9:0" = { trusted_hash = "sha256:ignored" }
`;
    const state = parseCodexHookTrustState(toml);
    expect(state.get("/Users/lin/.codex/hooks.json:session_start:0:0")).toEqual({
      trustedHash: "sha256:b0315c94aa11",
    });
    expect(state.get("/Users/lin/.codex/hooks.json:user_prompt_submit:0:0")).toEqual({
      trustedHash: "sha256:c1426da5bb22",
    });
    expect(state.get("/Users/lin/.codex/hooks.json:post_tool_use:2:0")).toEqual({
      enabled: false,
      trustedHash: "sha256:d2537eb6cc33",
    });
    expect(state.get("/Users/lin/.codex/hooks.json:session_start:1:0")).toEqual({
      enabled: true,
      trustedHash: "sha256:inline1",
    });
    expect(state.get("/Users/lin/.codex/hooks.json:user_prompt_submit:1:0")).toEqual({
      trustedHash: "sha256:inline2",
    });
    expect(state.has("/Users/lin/.codex/hooks.json:session_start:9:0")).toBe(false);
  });

  it("computes the Codex trust identity exactly as Codex/Orca hash it", async () => {
    const handler = {
      type: "command",
      command: "owlgate remind --client codex --event session_start",
      timeout: 5,
      statusMessage: "OwlGate guidance",
    };
    const identity = codexHookIdentity("session_start", {}, handler);
    expect(identity).toBe(
      '{"event_name":"session_start","hooks":[{"async":false,"command":"owlgate remind --client codex --event session_start","statusMessage":"OwlGate guidance","timeout":5,"type":"command"}]}',
    );
    expect(codexHookIdentity("session_start", { matcher: "x" }, handler)).toContain('"matcher":"x"');
    expect(codexHookIdentity("user_prompt_submit", { matcher: "x" }, handler)).not.toContain("matcher");
  });

  it("summarizes all 6 guidance agent states accurately", async () => {
    expect(
      summarizeAgentGuidanceStatus({
        id: "cursor",
        name: "Cursor",
        guidanceEnabled: true,
        configPaths: [],
      }).state,
    ).toBe("unsupported");

    expect(
      summarizeAgentGuidanceStatus({
        id: "claude",
        name: "Claude",
        guidanceEnabled: true,
        configPaths: [{ path: "/a", installed: false }],
      }).state,
    ).toBe("not_installed");

    expect(
      summarizeAgentGuidanceStatus({
        id: "claude",
        name: "Claude",
        guidanceEnabled: true,
        configPaths: [
          { path: "/a", installed: true },
          { path: "/b", installed: false },
        ],
      }).state,
    ).toBe("partial");

    expect(
      summarizeAgentGuidanceStatus({
        id: "codex",
        name: "Codex",
        guidanceEnabled: true,
        configPaths: [{ path: "/c", installed: true, trusted: false }],
      }).state,
    ).toBe("needs_trust");

    expect(
      summarizeAgentGuidanceStatus({
        id: "claude",
        name: "Claude",
        guidanceEnabled: false,
        configPaths: [{ path: "/a", installed: true }],
      }).state,
    ).toBe("paused_by_switch");

    expect(
      summarizeAgentGuidanceStatus({
        id: "claude",
        name: "Claude",
        guidanceEnabled: true,
        configPaths: [{ path: "/a", installed: true }],
      }).state,
    ).toBe("active");
  });

  it("detects OwlGate spec prompts and formats raw client hook payloads", async () => {
    expect(isOwlgateSpecPrompt("# OwlGate Reviewer\n请只读审查本分支")).toBe(true);
    expect(isOwlgateSpecPrompt("# OwlGate Oracle\n请评审本方案")).toBe(true);
    expect(isOwlgateSpecPrompt("conclusion_path: ~/.local/state/owlgate/cases/rev-1/round-1/conclusion.json")).toBe(true);
    expect(isOwlgateSpecPrompt("请帮我重构登录表单组件")).toBe(false);

    const claudeOut = JSON.parse(formatHookRemindOutput("claude", "session_start", "hello"));
    expect(claudeOut).toEqual({
      hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "hello" },
    });

    const codexOut = JSON.parse(formatHookRemindOutput("codex", "turn_start", "hello"));
    expect(codexOut).toEqual({
      hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "hello" },
    });

    const agyStart = JSON.parse(formatHookRemindOutput("agy", "session_start", "hello"));
    expect(agyStart).toEqual({
      injectSteps: [{ systemMessage: { systemMessage: "hello" } }],
    });

    const agyTurn = JSON.parse(formatHookRemindOutput("agy", "turn_start", "hello"));
    expect(agyTurn).toEqual({
      injectSteps: [{ systemMessage: { systemMessage: "hello" } }],
      terminationBehavior: "",
    });
  });
});

describe("adapters/fs/client-hooks & CLI `owlgate guidance`", () => {
  it("discovers multi-profile Claude settings, handles install/on/off/uninstall, and refuses corrupt JSON", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-guidance-fs-"));
    try {
      const homeDir = join(tmp, "home");
      const claudeDir = join(homeDir, ".claude");
      const orcaProfile1 = join(homeDir, ".config", "orca", "claude-profiles", "prof-1", "home");
      const agyDir = join(homeDir, ".gemini", "config");
      const codexDir = join(homeDir, ".codex");
      mkdirSync(claudeDir, { recursive: true });
      mkdirSync(orcaProfile1, { recursive: true });
      mkdirSync(agyDir, { recursive: true });
      mkdirSync(codexDir, { recursive: true });

      writeFileSync(join(claudeDir, "settings.json"), JSON.stringify({ model: "opus" }, null, 2), "utf8");
      writeFileSync(join(orcaProfile1, "settings.json"), JSON.stringify({ theme: "dark" }, null, 2), "utf8");
      writeFileSync(
        join(agyDir, "hooks.json"),
        JSON.stringify({ "orca-status": { SessionStart: [{ type: "command", command: "/home/dev/.orca/agent-hooks/antigravity.sh" }] } }, null, 2),
        "utf8",
      );

      const env: NodeJS.ProcessEnv = { HOME: homeDir };
      const opts = {
        homeDir,
        env,
        platform: "linux" as NodeJS.Platform,
        v1DbPath: join(tmp, "owlgate.v1.sqlite"),
        installedAgents: [
          { id: "claude", name: "Claude" },
          { id: "antigravity", name: "Antigravity" },
          { id: "codex", name: "Codex" },
          { id: "opencode", name: "OpenCode" },
        ],
      };

      const claudePaths = discoverClaudeSettingsPaths(opts);
      expect(claudePaths).toHaveLength(2);

      const st0 = buildGuidanceStatus(opts);
      expect(st0.enabled).toBe(true);
      expect(st0.agents.find((a) => a.id === "claude")?.state).toBe("not_installed");
      expect(st0.agents.find((a) => a.id === "antigravity")?.state).toBe("not_installed");
      expect(st0.agents.find((a) => a.id === "codex")?.state).toBe("not_installed");
      expect(st0.agents.find((a) => a.id === "opencode")?.state).toBe("unsupported");

      const inst = await handleGuidance(
        { positionals: ["guidance", "install"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: opts.v1DbPath, env },
        opts,
      );
      expect(inst.exitCode).toBe(0);
      const st1 = buildGuidanceStatus(opts);
      expect(st1.agents.find((a) => a.id === "claude")?.state).toBe("active");
      expect(st1.agents.find((a) => a.id === "antigravity")?.state).toBe("active");
      expect(st1.agents.find((a) => a.id === "codex")?.state).toBe("needs_trust");

      const codexHooksPath = canonicalCodexHooksJsonPath(join(codexDir, "hooks.json"));
      writeFileSync(
        join(codexDir, "config.toml"),
        `[hooks.state."${codexHooksPath}:session_start:0:0"]\nenabled = true\n\n[hooks.state."${codexHooksPath}:user_prompt_submit:0:0"]\nenabled = true\n`,
        "utf8",
      );
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "codex")?.state).toBe("needs_trust");

      const slots = inspectCodexHooks(JSON.parse(readFileSync(join(codexDir, "hooks.json"), "utf8"))).slots;
      writeFileSync(
        join(codexDir, "config.toml"),
        slots
          .map((sl) => `[hooks.state."${codexHooksPath}:${sl.trustEvent}:${sl.groupIdx}:${sl.hookIdx}"]\ntrusted_hash = "${hashCodexHookIdentity(sl.identity)}"\n`)
          .join("\n"),
        "utf8",
      );
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "codex")?.state).toBe("active");

      const offRes = await handleGuidance(
        { positionals: ["guidance", "off"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: opts.v1DbPath, env },
        opts,
      );
      expect(offRes.exitCode).toBe(0);
      expect(buildGuidanceStatus(opts).enabled).toBe(false);
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "claude")?.state).toBe("paused_by_switch");

      const onRes = await handleGuidance(
        { positionals: ["guidance", "on"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: opts.v1DbPath, env },
        opts,
      );
      expect(onRes.exitCode).toBe(0);
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "claude")?.state).toBe("active");

      const corruptPath = join(orcaProfile1, "settings.json");
      writeFileSync(corruptPath, "{ invalid json", "utf8");
      const inspectedCorrupt = inspectClientGuidanceHooks("claude", opts);
      expect(inspectedCorrupt.find((p) => p.path === corruptPath)?.installed).toBe(false);
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "claude")?.state).toBe("partial");

      const repairAttempt = installClientGuidanceHooks("claude", opts);
      expect(repairAttempt.warnings.some((w) => w.includes("不是合法 JSON"))).toBe(true);
      expect(readFileSync(corruptPath, "utf8")).toBe("{ invalid json");

      writeFileSync(corruptPath, JSON.stringify({ theme: "dark" }, null, 2), "utf8");
      const uninst = uninstallClientGuidanceHooks("claude", opts);
      expect(uninst.warnings).toHaveLength(0);
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "claude")?.state).toBe("not_installed");
      uninstallClientGuidanceHooks("antigravity", opts);
      expect(readFileSync(join(agyDir, "hooks.json"), "utf8")).toContain("antigravity.sh");

      const cliRes = await runCli(["guidance", "status", "--json"], { cwd: tmp, v1DbPath: opts.v1DbPath, env });
      expect(cliRes.exitCode).toBe(0);
      expect(cliRes.output.ok).toBe(true);
      expect(existsSync(join(tmp, "owlgate.v1.sqlite"))).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("F1 regression: preserves group metadata, sibling handlers, and exact Codex indices on Claude/Codex install, repair, and uninstall", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-guidance-f1-"));
    try {
      const homeDir = join(tmp, "home");
      const claudeDir = join(homeDir, ".claude");
      const codexDir = join(homeDir, ".codex");
      mkdirSync(claudeDir, { recursive: true });
      mkdirSync(codexDir, { recursive: true });

      const claudePath = join(claudeDir, "settings.json");
      const codexPath = join(codexDir, "hooks.json");

      const seedDoc = (client: "claude" | "codex") => ({
        hooks: {
          SessionStart: [
            {
              matcher: "startup",
              hooks: [
                { type: "command", command: buildGuidanceHookCommand(client, "session_start", "linux"), timeout: 5 },
                { type: "command", command: "echo sibling-session-start", timeout: 5 },
              ],
            },
            {
              matcher: "compact",
              hooks: [{ type: "command", command: "echo following-session-group", timeout: 5 }],
            },
          ],
          UserPromptSubmit: [
            {
              matcher: "custom-matcher",
              hooks: [
                { type: "command", command: "echo sibling-before-prompt", timeout: 5 },
                { type: "command", command: buildGuidanceHookCommand(client, "turn_start", "linux"), timeout: 5 },
                { type: "command", command: "echo sibling-after-prompt", timeout: 5 },
              ],
            },
            {
              hooks: [{ type: "command", command: "echo following-prompt-group", timeout: 5 }],
            },
          ],
        },
      });

      writeFileSync(claudePath, JSON.stringify(seedDoc("claude"), null, 2), "utf8");
      writeFileSync(codexPath, JSON.stringify(seedDoc("codex"), null, 2), "utf8");

      const opts = {
        homeDir,
        env: { HOME: homeDir } as NodeJS.ProcessEnv,
        platform: "linux" as NodeJS.Platform,
        v1DbPath: join(tmp, "owlgate.v1.sqlite"),
        installedAgents: [
          { id: "claude", name: "Claude" },
          { id: "codex", name: "Codex" },
        ],
      };

      const repairRes = await handleGuidance(
        { positionals: ["guidance", "install"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: opts.v1DbPath, env: opts.env },
        opts,
      );
      expect(repairRes.exitCode).toBe(0);

      const claudeAfter = JSON.parse(readFileSync(claudePath, "utf8")) as {
        hooks: Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>;
      };
      expect(claudeAfter.hooks["SessionStart"]![0]!.matcher).toBe("startup");
      expect(claudeAfter.hooks["SessionStart"]![0]!.hooks.map((h) => h.command)).toEqual([
        buildGuidanceHookCommand("claude", "session_start", "linux"),
        "echo sibling-session-start",
      ]);
      expect(claudeAfter.hooks["SessionStart"]![1]!.hooks[0]!.command).toBe("echo following-session-group");

      expect(claudeAfter.hooks["UserPromptSubmit"]![0]!.matcher).toBe("custom-matcher");
      expect(claudeAfter.hooks["UserPromptSubmit"]![0]!.hooks.map((h) => h.command)).toEqual([
        "echo sibling-before-prompt",
        buildGuidanceHookCommand("claude", "turn_start", "linux"),
        "echo sibling-after-prompt",
      ]);
      expect(claudeAfter.hooks["UserPromptSubmit"]![1]!.hooks[0]!.command).toBe("echo following-prompt-group");

      const codexAfterInstall = JSON.parse(readFileSync(codexPath, "utf8")) as {
        hooks: Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>;
      };
      expect(codexAfterInstall.hooks["SessionStart"]![0]!.matcher).toBe("startup");
      expect(codexAfterInstall.hooks["SessionStart"]![0]!.hooks.map((h) => h.command)).toEqual([
        buildGuidanceHookCommand("codex", "session_start", "linux"),
        "echo sibling-session-start",
      ]);
      expect(codexAfterInstall.hooks["SessionStart"]![1]!.hooks[0]!.command).toBe("echo following-session-group");

      expect(codexAfterInstall.hooks["UserPromptSubmit"]![0]!.matcher).toBe("custom-matcher");
      expect(codexAfterInstall.hooks["UserPromptSubmit"]![0]!.hooks.map((h) => h.command)).toEqual([
        "echo sibling-before-prompt",
        buildGuidanceHookCommand("codex", "turn_start", "linux"),
        "echo sibling-after-prompt",
      ]);
      expect(codexAfterInstall.hooks["UserPromptSubmit"]![1]!.hooks[0]!.command).toBe("echo following-prompt-group");

      const uninstRes = await handleGuidance(
        { positionals: ["guidance", "uninstall"], flags: new Map([["agent", "codex"]]), framed: false, json: false },
        { cwd: tmp, v1DbPath: opts.v1DbPath, env: opts.env },
        opts,
      );
      expect(uninstRes.exitCode).toBe(0);
      const codexAfterUninstall = JSON.parse(readFileSync(codexPath, "utf8")) as {
        hooks: Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>;
      };
      expect(codexAfterUninstall.hooks["SessionStart"]).toHaveLength(2);
      expect(codexAfterUninstall.hooks["SessionStart"]![0]!.matcher).toBe("startup");
      expect(codexAfterUninstall.hooks["SessionStart"]![0]!.hooks.map((h) => h.command)).toEqual([
        CODEX_INERT_CMD_POSIX,
        "echo sibling-session-start",
      ]);
      expect(codexAfterUninstall.hooks["SessionStart"]![1]!.hooks[0]!.command).toBe("echo following-session-group");

      expect(codexAfterUninstall.hooks["UserPromptSubmit"]).toHaveLength(2);
      expect(codexAfterUninstall.hooks["UserPromptSubmit"]![0]!.matcher).toBe("custom-matcher");
      expect(codexAfterUninstall.hooks["UserPromptSubmit"]![0]!.hooks.map((h) => h.command)).toEqual([
        "echo sibling-before-prompt",
        CODEX_INERT_CMD_POSIX,
        "echo sibling-after-prompt",
      ]);
      expect(codexAfterUninstall.hooks["UserPromptSubmit"]![1]!.hooks[0]!.command).toBe("echo following-prompt-group");

      const reinstRes = installClientGuidanceHooks("codex", opts);
      expect(reinstRes.updatedPaths).toEqual([codexPath]);
      const codexAfterReinstall = JSON.parse(readFileSync(codexPath, "utf8")) as {
        hooks: Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>;
      };
      expect(codexAfterReinstall.hooks["SessionStart"]![0]!.hooks.map((h) => h.command)).toEqual([
        buildGuidanceHookCommand("codex", "session_start", "linux"),
        "echo sibling-session-start",
      ]);
      expect(codexAfterReinstall.hooks["UserPromptSubmit"]![0]!.hooks.map((h) => h.command)).toEqual([
        "echo sibling-before-prompt",
        buildGuidanceHookCommand("codex", "turn_start", "linux"),
        "echo sibling-after-prompt",
      ]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("F3 regression: unqualified bulk install only touches detected supported agents and never creates absent client dirs", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-guidance-f3-"));
    try {
      const home1 = join(tmp, "home-unsupported-only");
      mkdirSync(home1, { recursive: true });
      const res1 = await handleGuidance(
        { positionals: ["guidance", "install"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: join(tmp, "db1.sqlite"), env: { HOME: home1 } },
        {
          homeDir: home1,
          platform: "linux",
          installedAgents: [{ id: "opencode", name: "OpenCode" }],
        },
      );
      expect(res1.exitCode).toBe(0);
      expect(res1.output.data?.["updatedPaths"]).toEqual([]);
      expect(existsSync(join(home1, ".claude"))).toBe(false);
      expect(existsSync(join(home1, ".codex"))).toBe(false);
      expect(existsSync(join(home1, ".gemini"))).toBe(false);

      const home2 = join(tmp, "home-empty");
      mkdirSync(home2, { recursive: true });
      const res2 = await handleGuidance(
        { positionals: ["guidance", "install"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: join(tmp, "db2.sqlite"), env: { HOME: home2 } },
        {
          homeDir: home2,
          platform: "linux",
          installedAgents: [],
        },
      );
      expect(res2.exitCode).toBe(0);
      expect(res2.output.data?.["updatedPaths"]).toEqual([]);
      expect(existsSync(join(home2, ".claude"))).toBe(false);
      expect(existsSync(join(home2, ".codex"))).toBe(false);
      expect(existsSync(join(home2, ".gemini"))).toBe(false);

      const home3 = join(tmp, "home-mixed");
      mkdirSync(join(home3, ".claude"), { recursive: true });
      writeFileSync(join(home3, ".claude", "settings.json"), "{}\n", "utf8");
      const res3 = await handleGuidance(
        { positionals: ["guidance", "install"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: join(tmp, "db3.sqlite"), env: { HOME: home3 } },
        {
          homeDir: home3,
          platform: "linux",
          installedAgents: [
            { id: "claude", name: "Claude" },
            { id: "opencode", name: "OpenCode" },
          ],
        },
      );
      expect(res3.exitCode).toBe(0);
      expect(res3.output.data?.["updatedPaths"]).toEqual([join(home3, ".claude", "settings.json")]);
      expect(existsSync(join(home3, ".codex"))).toBe(false);
      expect(existsSync(join(home3, ".gemini"))).toBe(false);

      const resExplicit = await handleGuidance(
        { positionals: ["guidance", "install"], flags: new Map([["agent", "codex"]]), framed: false, json: false },
        { cwd: tmp, v1DbPath: join(tmp, "db3.sqlite"), env: { HOME: home3 } },
        {
          homeDir: home3,
          platform: "linux",
          installedAgents: [{ id: "opencode", name: "OpenCode" }],
        },
      );
      expect(resExplicit.exitCode).toBe(0);
      expect(resExplicit.output.data?.["updatedPaths"]).toEqual([join(home3, ".codex", "hooks.json")]);

      const homeFallback = join(tmp, "home-empty-probe-fallback");
      mkdirSync(join(homeFallback, ".claude"), { recursive: true });
      const claudeFallbackPath = join(homeFallback, ".claude", "settings.json");
      writeFileSync(claudeFallbackPath, JSON.stringify({ model: "opus" }, null, 2), "utf8");
      const dbFallback = join(tmp, "db-fallback.sqlite");
      const bulkInst = await handleGuidance(
        { positionals: ["guidance", "install"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: dbFallback, env: { HOME: homeFallback } },
        { homeDir: homeFallback, platform: "linux", installedAgents: [] },
      );
      expect(bulkInst.exitCode).toBe(0);
      expect(bulkInst.output.data?.["updatedPaths"]).toEqual([claudeFallbackPath]);
      expect(readFileSync(claudeFallbackPath, "utf8")).toContain("owlgate remind");

      const bulkUninst = await handleGuidance(
        { positionals: ["guidance", "uninstall"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: dbFallback, env: { HOME: homeFallback } },
        { homeDir: homeFallback, platform: "linux", installedAgents: [] },
      );
      expect(bulkUninst.exitCode).toBe(0);
      expect(bulkUninst.output.data?.["updatedPaths"]).toEqual([claudeFallbackPath]);
      expect(readFileSync(claudeFallbackPath, "utf8")).not.toContain("owlgate remind");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
