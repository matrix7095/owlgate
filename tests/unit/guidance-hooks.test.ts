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
import { buildGuidanceStatus, handleGuidance } from "../../src/apps/cli/commands/guidance-cmd.js";
import { runCli } from "../../src/apps/cli/index.js";
import {
  areCodexSlotsTrusted,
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
  parseCodexTrustedHookKeys,
  removeAntigravityHooks,
  removeClaudeSettingsHooks,
  removeCodexHooks,
  summarizeAgentGuidanceStatus,
} from "../../src/kernel/guidance.js";

describe("kernel/guidance: pure hook merge/remove/trust/status contracts", () => {
  it("merges and removes Antigravity hooks alongside existing orca-status without clobbering", () => {
    const existing = {
      "orca-status": {
        SessionStart: [{ type: "command", command: "/home/dev/.orca/agent-hooks/antigravity.sh", timeout: 5 }],
      },
    };
    const merged = mergeAntigravityHooks(existing, "linux");
    expect(merged["orca-status"]).toEqual(existing["orca-status"]);
    expect(inspectAntigravityHooks(merged).installed).toBe(true);
    expect(OWLGATE_GUIDANCE_HOOK_KEY in merged).toBe(true);

    // Idempotent second merge
    const mergedAgain = mergeAntigravityHooks(merged, "linux");
    expect(mergedAgain).toEqual(merged);

    // Uninstall removes only owlgate-guidance key, preserving orca-status
    const removed = removeAntigravityHooks(merged);
    expect(removed.changed).toBe(true);
    expect(inspectAntigravityHooks(removed.next).installed).toBe(false);
    expect(removed.next["orca-status"]).toEqual(existing["orca-status"]);
    expect(removeAntigravityHooks(removed.next).changed).toBe(false);
  });

  it("merges and removes Claude SessionStart and UserPromptSubmit hooks idempotently", () => {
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

  it("preserves Codex positional trust keys on non-trailing uninstall and reuses inert slots on reinstall", () => {
    // 1. Pre-existing user hook at group 0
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

    // 2. Install owlgate -> appends at group 1
    const installed = mergeCodexHooks(initial, "linux");
    const info1 = inspectCodexHooks(installed);
    expect(info1.installed).toBe(true);
    expect(info1.slots).toEqual([
      { eventKey: "SessionStart", trustEvent: "session_start", groupIdx: 1, hookIdx: 0 },
      { eventKey: "UserPromptSubmit", trustEvent: "user_prompt_submit", groupIdx: 1, hookIdx: 0 },
    ]);

    // 3. Trailing uninstall (no hook after group 1) -> pops cleanly
    const trailingRemoved = removeCodexHooks(installed, "linux");
    expect(trailingRemoved.changed).toBe(true);
    expect(trailingRemoved.preservedInertSlots).toBe(0);
    expect((trailingRemoved.next["hooks"] as Record<string, unknown[]>)["SessionStart"]).toHaveLength(1);
    expect((trailingRemoved.next["hooks"] as Record<string, unknown[]>)["UserPromptSubmit"]).toHaveLength(1);

    // 4. Reinstall, then user adds another hook at group 2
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

    // 5. Non-trailing uninstall -> MUST keep group 2 at index 2 by replacing group 1 with inert slot
    const nonTrailingRemoved = removeCodexHooks(withLaterUserHook, "linux");
    expect(nonTrailingRemoved.changed).toBe(true);
    expect(nonTrailingRemoved.preservedInertSlots).toBe(2);
    expect(inspectCodexHooks(nonTrailingRemoved.next).installed).toBe(false);
    const ssGroups = (nonTrailingRemoved.next["hooks"] as Record<string, Array<{ hooks: Array<{ command: string }> }>>)["SessionStart"]!;
    expect(ssGroups).toHaveLength(3);
    expect(ssGroups[0]!.hooks[0]!.command).toBe("echo user-before");
    expect(ssGroups[1]!.hooks[0]!.command).toBe(CODEX_INERT_CMD_POSIX);
    expect(ssGroups[2]!.hooks[0]!.command).toBe("echo user-after");

    // 6. Reinstall after non-trailing uninstall -> MUST reuse inert slot at group 1 (never grow to 4!)
    const reused = mergeCodexHooks(nonTrailingRemoved.next, "linux");
    const ssAfterReuse = (reused["hooks"] as Record<string, Array<{ hooks: Array<{ command: string }> }>>)["SessionStart"]!;
    expect(ssAfterReuse).toHaveLength(3);
    expect(ssAfterReuse[1]!.hooks[0]!.command).toBe(buildGuidanceHookCommand("codex", "session_start", "linux"));
    expect(ssAfterReuse[2]!.hooks[0]!.command).toBe("echo user-after");
  });

  it("parses Codex config.toml [hooks.state] trust entries accurately including Windows paths and enabled=false", () => {
    const toml = `
model = "gpt-6"

[hooks.state."/home/dev/.codex/hooks.json:session_start:1:0"]
enabled = true
trusted_hash = "abc"

[hooks.state."/home/dev/.codex/hooks.json:user_prompt_submit:1:0"]
enabled = false

[hooks.state."C:\\\\Users\\\\dev\\\\.codex\\\\hooks.json:session_start:0:0"]
enabled = true

[other.section]
enabled = true
`;
    const trustedSet = parseCodexTrustedHookKeys(toml);
    expect(trustedSet.has("/home/dev/.codex/hooks.json:session_start:1:0")).toBe(true);
    expect(trustedSet.has("/home/dev/.codex/hooks.json:user_prompt_submit:1:0")).toBe(false);
    expect(trustedSet.has("C:\\Users\\dev\\.codex\\hooks.json:session_start:0:0")).toBe(true);

    expect(
      areCodexSlotsTrusted(
        "/home/dev/.codex/hooks.json",
        [
          { eventKey: "SessionStart", trustEvent: "session_start", groupIdx: 1, hookIdx: 0 },
          { eventKey: "UserPromptSubmit", trustEvent: "user_prompt_submit", groupIdx: 1, hookIdx: 0 },
        ],
        trustedSet,
      ),
    ).toBe(false);

    expect(
      areCodexSlotsTrusted(
        "/home/dev/.codex/hooks.json",
        [{ eventKey: "SessionStart", trustEvent: "session_start", groupIdx: 1, hookIdx: 0 }],
        trustedSet,
      ),
    ).toBe(true);

    // Windows forward/backslash normalization check
    expect(
      areCodexSlotsTrusted(
        "C:/Users/dev/.codex/hooks.json",
        [{ eventKey: "SessionStart", trustEvent: "session_start", groupIdx: 0, hookIdx: 0 }],
        trustedSet,
      ),
    ).toBe(true);
  });

  it("summarizes all 6 guidance agent states accurately", () => {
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

  it("detects OwlGate spec prompts and formats raw client hook payloads", () => {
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

      // Initial status: all 3 supported are not_installed, opencode is unsupported
      const st0 = buildGuidanceStatus(opts);
      expect(st0.enabled).toBe(true);
      expect(st0.agents.find((a) => a.id === "claude")?.state).toBe("not_installed");
      expect(st0.agents.find((a) => a.id === "antigravity")?.state).toBe("not_installed");
      expect(st0.agents.find((a) => a.id === "codex")?.state).toBe("not_installed");
      expect(st0.agents.find((a) => a.id === "opencode")?.state).toBe("unsupported");

      // Install all
      const inst = handleGuidance(
        { positionals: ["guidance", "install"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: opts.v1DbPath, env },
        opts,
      );
      expect(inst.exitCode).toBe(0);
      const st1 = buildGuidanceStatus(opts);
      expect(st1.agents.find((a) => a.id === "claude")?.state).toBe("active");
      expect(st1.agents.find((a) => a.id === "antigravity")?.state).toBe("active");
      // Codex has no config.toml trust entry yet -> needs_trust
      expect(st1.agents.find((a) => a.id === "codex")?.state).toBe("needs_trust");

      // Trust Codex hooks in config.toml -> active
      const codexHooksPath = join(codexDir, "hooks.json");
      writeFileSync(
        join(codexDir, "config.toml"),
        `[hooks.state."${codexHooksPath}:session_start:0:0"]\nenabled = true\n\n[hooks.state."${codexHooksPath}:user_prompt_submit:0:0"]\nenabled = true\n`,
        "utf8",
      );
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "codex")?.state).toBe("active");

      // Off -> paused_by_switch
      const offRes = handleGuidance(
        { positionals: ["guidance", "off"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: opts.v1DbPath, env },
        opts,
      );
      expect(offRes.exitCode).toBe(0);
      expect(buildGuidanceStatus(opts).enabled).toBe(false);
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "claude")?.state).toBe("paused_by_switch");

      // On -> active again
      const onRes = handleGuidance(
        { positionals: ["guidance", "on"], flags: new Map(), framed: false, json: false },
        { cwd: tmp, v1DbPath: opts.v1DbPath, env },
        opts,
      );
      expect(onRes.exitCode).toBe(0);
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "claude")?.state).toBe("active");

      // Corrupt one Claude profile JSON -> install/uninstall must NOT overwrite it
      const corruptPath = join(orcaProfile1, "settings.json");
      writeFileSync(corruptPath, "{ invalid json", "utf8");
      const inspectedCorrupt = inspectClientGuidanceHooks("claude", opts);
      expect(inspectedCorrupt.find((p) => p.path === corruptPath)?.installed).toBe(false);
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "claude")?.state).toBe("partial");

      const repairAttempt = installClientGuidanceHooks("claude", opts);
      expect(repairAttempt.warnings.some((w) => w.includes("不是合法 JSON"))).toBe(true);
      expect(readFileSync(corruptPath, "utf8")).toBe("{ invalid json");

      // Fix corrupt file and uninstall all
      writeFileSync(corruptPath, JSON.stringify({ theme: "dark" }, null, 2), "utf8");
      const uninst = uninstallClientGuidanceHooks("claude", opts);
      expect(uninst.warnings).toHaveLength(0);
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "claude")?.state).toBe("not_installed");
      // Existing Antigravity orca-status hook still preserved after uninstall
      uninstallClientGuidanceHooks("antigravity", opts);
      expect(readFileSync(join(agyDir, "hooks.json"), "utf8")).toContain("antigravity.sh");

      // Verify runCli dispatch for guidance status --json
      const cliRes = await runCli(["guidance", "status", "--json"], { cwd: tmp, v1DbPath: opts.v1DbPath, env });
      expect(cliRes.exitCode).toBe(0);
      expect(cliRes.output.ok).toBe(true);
      expect(existsSync(join(tmp, "owlgate.v1.sqlite"))).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
