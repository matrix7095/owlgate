import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  discoverClaudeSettingsPaths,
  discoverOpenCodePluginPaths,
  inspectClientGuidanceHooks,
  installClientGuidanceHooks,
  resolveOpenCodeGlobalConfigDir,
  uninstallClientGuidanceHooks,
} from "../../src/adapters/fs/client-hooks.js";
import { canonicalCodexHooksJsonPath, hashCodexHookIdentity } from "../../src/adapters/fs/codex-hook-trust.js";
import { buildGuidanceStatus, handleGuidance } from "../../src/apps/cli/commands/guidance-cmd.js";
import { runCli } from "../../src/apps/cli/index.js";
import {
  buildOpenCodeGuidancePluginSource,
  codexHookIdentity,
  codexSlotsTrust,
  buildGuidanceHookCommand,
  CODEX_INERT_CMD_POSIX,
  formatHookRemindOutput,
  inspectAntigravityHooks,
  inspectClaudeSettingsHooks,
  inspectCodexHooks,
  inspectOpenCodePluginSource,
  isOwlgateSpecPrompt,
  mergeAntigravityHooks,
  mergeClaudeSettingsHooks,
  mergeCodexHooks,
  OWLGATE_GUIDANCE_HOOK_KEY,
  OWLGATE_OPENCODE_PLUGIN_FILENAME,
  OWLGATE_OPENCODE_PLUGIN_MARKER,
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
          { id: "cursor", name: "Cursor" },
        ],
      };

      const claudePaths = discoverClaudeSettingsPaths(opts);
      expect(claudePaths).toHaveLength(2);

      const st0 = buildGuidanceStatus(opts);
      expect(st0.enabled).toBe(true);
      expect(st0.agents.find((a) => a.id === "claude")?.state).toBe("not_installed");
      expect(st0.agents.find((a) => a.id === "antigravity")?.state).toBe("not_installed");
      expect(st0.agents.find((a) => a.id === "codex")?.state).toBe("not_installed");
      expect(st0.agents.find((a) => a.id === "opencode")?.state).toBe("not_installed");
      expect(st0.agents.find((a) => a.id === "cursor")?.state).toBe("unsupported");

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
      expect(st1.agents.find((a) => a.id === "opencode")?.state).toBe("active");
      expect(st1.agents.find((a) => a.id === "cursor")?.state).toBe("unsupported");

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
          installedAgents: [{ id: "cursor", name: "Cursor" }],
        },
      );
      expect(res1.exitCode).toBe(0);
      expect(res1.output.data?.["updatedPaths"]).toEqual([]);
      expect(existsSync(join(home1, ".claude"))).toBe(false);
      expect(existsSync(join(home1, ".codex"))).toBe(false);
      expect(existsSync(join(home1, ".gemini"))).toBe(false);
      expect(existsSync(join(home1, ".config", "opencode"))).toBe(false);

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
      expect(existsSync(join(home2, ".config", "opencode"))).toBe(false);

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
            { id: "cursor", name: "Cursor" },
          ],
        },
      );
      expect(res3.exitCode).toBe(0);
      expect(res3.output.data?.["updatedPaths"]).toEqual([join(home3, ".claude", "settings.json")]);
      expect(existsSync(join(home3, ".codex"))).toBe(false);
      expect(existsSync(join(home3, ".gemini"))).toBe(false);
      expect(existsSync(join(home3, ".config", "opencode"))).toBe(false);

      const resExplicit = await handleGuidance(
        { positionals: ["guidance", "install"], flags: new Map([["agent", "codex"]]), framed: false, json: false },
        { cwd: tmp, v1DbPath: join(tmp, "db3.sqlite"), env: { HOME: home3 } },
        {
          homeDir: home3,
          platform: "linux",
          installedAgents: [{ id: "cursor", name: "Cursor" }],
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

describe("OpenCode interim guidance plugin", () => {
  it("resolves global config dir, refuses non-owned files, detects stale plugin versions, and cleans OPENCODE_CONFIG_DIR duplicates on uninstall", () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-opencode-fs-"));
    try {
      const homeDir = join(tmp, "home");
      const xdgDir = join(tmp, "xdg");
      const extraDir = join(tmp, "extra-opencode");
      mkdirSync(homeDir, { recursive: true });
      mkdirSync(extraDir, { recursive: true });

      expect(resolveOpenCodeGlobalConfigDir({ homeDir, env: { HOME: homeDir } })).toBe(
        join(homeDir, ".config", "opencode"),
      );
      expect(resolveOpenCodeGlobalConfigDir({ homeDir, env: { HOME: homeDir, XDG_CONFIG_HOME: xdgDir } })).toBe(
        join(xdgDir, "opencode"),
      );

      // P6: install always writes to global dir even when OPENCODE_CONFIG_DIR is set.
      const env = { HOME: homeDir, XDG_CONFIG_HOME: xdgDir, OPENCODE_CONFIG_DIR: extraDir };
      const opts = { homeDir, env, platform: "linux" as NodeJS.Platform, agentInstalled: true };
      const globalPlugin = join(xdgDir, "opencode", "plugins", OWLGATE_OPENCODE_PLUGIN_FILENAME);
      const extraPlugin = join(extraDir, "plugins", OWLGATE_OPENCODE_PLUGIN_FILENAME);

      const inst = installClientGuidanceHooks("opencode", opts);
      expect(inst.warnings).toEqual([]);
      expect(inst.updatedPaths).toEqual([globalPlugin]);
      expect(existsSync(globalPlugin)).toBe(true);
      expect(existsSync(extraPlugin)).toBe(false);
      expect(inspectClientGuidanceHooks("opencode", opts)).toEqual([{ path: globalPlugin, installed: true }]);

      // P4: stale owned file reports installed: false and refreshes cleanly on install.
      writeFileSync(globalPlugin, `${OWLGATE_OPENCODE_PLUGIN_MARKER}:v0\nexport default {};\n`, "utf8");
      expect(inspectOpenCodePluginSource(readFileSync(globalPlugin, "utf8"))).toEqual({
        owned: true,
        installed: false,
      });
      expect(inspectClientGuidanceHooks("opencode", opts)).toEqual([{ path: globalPlugin, installed: false }]);
      const refreshed = installClientGuidanceHooks("opencode", opts);
      expect(refreshed.warnings).toEqual([]);
      expect(inspectClientGuidanceHooks("opencode", opts)).toEqual([{ path: globalPlugin, installed: true }]);

      // Duplicate owned copy under OPENCODE_CONFIG_DIR is discovered and removed on uninstall.
      mkdirSync(join(extraDir, "plugins"), { recursive: true });
      writeFileSync(extraPlugin, buildOpenCodeGuidancePluginSource(), "utf8");
      expect(discoverOpenCodePluginPaths(opts)).toEqual([globalPlugin, extraPlugin]);
      const uninst = uninstallClientGuidanceHooks("opencode", opts);
      expect(uninst.warnings).toEqual([]);
      expect(uninst.updatedPaths).toEqual([globalPlugin, extraPlugin]);
      expect(existsSync(globalPlugin)).toBe(false);
      expect(existsSync(extraPlugin)).toBe(false);

      // Non-owned file at target path is neither overwritten nor deleted.
      writeFileSync(globalPlugin, "// user custom plugin\nexport default {};\n", "utf8");
      const refusedInstall = installClientGuidanceHooks("opencode", opts);
      expect(refusedInstall.updatedPaths).toEqual([]);
      expect(refusedInstall.warnings.some((w) => w.includes("不是 OwlGate 托管"))).toBe(true);
      expect(readFileSync(globalPlugin, "utf8")).toContain("user custom plugin");

      const refusedUninstall = uninstallClientGuidanceHooks("opencode", opts);
      expect(refusedUninstall.updatedPaths).toEqual([]);
      expect(refusedUninstall.warnings.some((w) => w.includes("不是 OwlGate 托管"))).toBe(true);
      expect(existsSync(globalPlugin)).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("executes generated ESM plugin across OpenCode v2 instructions API, v2 context fallback, v1 hooks, compaction, serve env isolation, and hot-reload dispose", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-opencode-runtime-"));
    const prevPath = process.env["PATH"];
    const prevOwlgateActive = process.env["OWLGATE_ACTIVE"];
    const prevTermHandle = process.env["ORCA_TERMINAL_HANDLE"];
    const prevArgv = [...process.argv];
    try {
      const binDir = join(tmp, "bin");
      const modeFile = join(tmp, "mode.txt");
      const logFile = join(tmp, "calls.jsonl");
      mkdirSync(binDir, { recursive: true });
      writeFileSync(modeFile, "normal", "utf8");

      const fakeScript = join(binDir, "fake-owlgate.mjs");
      writeFileSync(
        fakeScript,
        [
          'import { appendFileSync, readFileSync } from "node:fs";',
          `const modeFile = ${JSON.stringify(modeFile)};`,
          `const logFile = ${JSON.stringify(logFile)};`,
          "const chunks = [];",
          "for await (const chunk of process.stdin) chunks.push(chunk);",
          'const stdinText = Buffer.concat(chunks).toString("utf8").trim();',
          "const payload = stdinText ? JSON.parse(stdinText) : {};",
          "const args = process.argv.slice(2);",
          'const event = args[args.indexOf("--event") + 1] || "";',
          "const mode = readFileSync(modeFile, \"utf8\").trim();",
          'appendFileSync(logFile, JSON.stringify({ args, payload, mode, owlgateActive: process.env.OWLGATE_ACTIVE ?? null, termHandle: process.env.ORCA_TERMINAL_HANDLE ?? null }) + "\\n");',
          'if (mode === "disabled") { process.stdout.write(JSON.stringify({ disabled: true }) + "\\n"); process.exit(0); }',
          'if (mode === "error") { process.exit(1); }',
          'if (mode === "empty_turn" && event === "turn_start") { process.stdout.write("{}\\n"); process.exit(0); }',
          'if (event === "session_start") { process.stdout.write(JSON.stringify({ text: "PRIMER:" + (payload.source || "") }) + "\\n"); process.exit(0); }',
          'process.stdout.write(JSON.stringify({ text: "TURN:" + (payload.prompt || "") }) + "\\n");',
        ].join("\n"),
        "utf8",
      );

      if (process.platform === "win32") {
        writeFileSync(
          join(binDir, "owlgate.cmd"),
          `@echo off\r\n"${process.execPath}" "${fakeScript}" %*\r\n`,
          "utf8",
        );
      } else {
        const shim = join(binDir, "owlgate");
        writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${fakeScript}" "$@"\n`, "utf8");
        chmodSync(shim, 0o755);
      }
      process.env["PATH"] = `${binDir}${delimiter}${prevPath ?? ""}`;

      const pluginPath = join(tmp, OWLGATE_OPENCODE_PLUGIN_FILENAME);
      writeFileSync(pluginPath, buildOpenCodeGuidancePluginSource(), "utf8");
      const mod = (await import(`${pathToFileURL(pluginPath).href}?t=1`)) as {
        default: {
          id: string;
          server: (input: Record<string, unknown>) => Promise<Record<string, (...args: unknown[]) => Promise<void>>>;
          setup: (ctx: Record<string, unknown>) => Promise<() => Promise<void>>;
        };
      };
      expect(mod.default.id).toBe("owlgate-guidance");

      // TUI context must return a no-op disposer without touching session.hook.
      let tuiHookCalled = false;
      const tuiDispose = await mod.default.setup({
        ui: { router: { current: () => "session" } },
        data: { listen: () => () => {} },
        session: {
          hook: async () => {
            tuiHookCalled = true;
          },
        },
      });
      expect(tuiHookCalled).toBe(false);
      await tuiDispose();

      // OpenCode v2 with instructions.entry API + shared serve daemon env isolation.
      process.argv.push("serve");
      process.env["OWLGATE_ACTIVE"] = "1";
      process.env["ORCA_TERMINAL_HANDLE"] = "term-worker-leak";
      const hookMap = new Map<string, (ev: Record<string, unknown>) => Promise<void> | void>();
      const disposedHooks: string[] = [];
      const entries = new Map<string, Map<string, string>>();
      const sessions = new Map<string, Record<string, unknown>>([
        ["sess-1", { id: "sess-1", location: { directory: "/repo/a" } }],
        ["sess-child", { id: "sess-child", parentID: "sess-1", location: { directory: "/repo/a" } }],
      ]);

      const disposeV2 = await mod.default.setup({
        session: {
          hook: async (name: string, cb: (ev: Record<string, unknown>) => Promise<void> | void) => {
            hookMap.set(name, cb);
            return { dispose: async () => { disposedHooks.push(name); } };
          },
          get: async ({ sessionID }: { sessionID: string }) => sessions.get(sessionID) ?? null,
          instructions: {
            entry: {
              put: async ({ sessionID, key, value }: { sessionID: string; key: string; value: string }) => {
                const m = entries.get(sessionID) ?? new Map<string, string>();
                m.set(key, value);
                entries.set(sessionID, m);
              },
              remove: async ({ sessionID, key }: { sessionID: string; key: string }) => {
                entries.get(sessionID)?.delete(key);
              },
            },
          },
        },
      });
      expect(hookMap.has("prompt")).toBe(true);
      expect(hookMap.has("compaction")).toBe(true);
      expect(hookMap.has("context")).toBe(false);

      // Child session is ignored.
      await hookMap.get("prompt")!({ sessionID: "sess-child", prompt: { text: "subagent" } });
      expect(existsSync(logFile)).toBe(false);

      // Turn 1: pins primer + turn and strips leaked serve daemon env vars.
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "implement feature" } });
      expect(entries.get("sess-1")?.get("owlgate-guidance:primer")).toBe("PRIMER:startup");
      expect(entries.get("sess-1")?.get("owlgate-guidance:turn")).toBe("TURN:implement feature");
      const calls1 = readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(calls1).toHaveLength(2);
      expect(calls1[0]?.["owlgateActive"]).toBeNull();
      expect(calls1[0]?.["termHandle"]).toBeNull();
      expect((calls1[0]?.["payload"] as Record<string, unknown>)?.["cwd"]).toBe("/repo/a");

      // Turn 2 (empty turn): removes stale :turn key while keeping :primer.
      writeFileSync(modeFile, "empty_turn", "utf8");
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "follow up" } });
      expect(entries.get("sess-1")?.get("owlgate-guidance:primer")).toBe("PRIMER:startup");
      expect(entries.get("sess-1")?.has("owlgate-guidance:turn")).toBe(false);

      // Compaction triggers source="compact" primer on next prompt.
      writeFileSync(modeFile, "normal", "utf8");
      await hookMap.get("compaction")!({ sessionID: "sess-1" });
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "after compact" } });
      expect(entries.get("sess-1")?.get("owlgate-guidance:primer")).toBe("PRIMER:compact");
      expect(entries.get("sess-1")?.get("owlgate-guidance:turn")).toBe("TURN:after compact");

      // Fail-open error clears stale :turn key without throwing.
      writeFileSync(modeFile, "error", "utf8");
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "failing remind" } });
      expect(entries.get("sess-1")?.has("owlgate-guidance:turn")).toBe(false);

      // Global disabled clears both :primer and :turn keys and unprimes session.
      writeFileSync(modeFile, "disabled", "utf8");
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "while disabled" } });
      expect(entries.get("sess-1")?.has("owlgate-guidance:primer")).toBe(false);
      expect(entries.get("sess-1")?.has("owlgate-guidance:turn")).toBe(false);

      // Re-enabling re-primes the session; dispose() cleans up tracked keys and disposes hooks.
      writeFileSync(modeFile, "normal", "utf8");
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "re-enabled" } });
      expect(entries.get("sess-1")?.get("owlgate-guidance:primer")).toBe("PRIMER:startup");
      await disposeV2();
      expect(entries.get("sess-1")?.size ?? 0).toBe(0);
      expect(disposedHooks).toContain("prompt");
      expect(disposedHooks).toContain("compaction");

      // OpenCode v2 fallback (no instructions API) injects via context hook once per turn.
      const fallbackHooks = new Map<string, (ev: Record<string, unknown>) => Promise<void> | void>();
      const disposeFallback = await mod.default.setup({
        session: {
          hook: async (name: string, cb: (ev: Record<string, unknown>) => Promise<void> | void) => {
            fallbackHooks.set(name, cb);
            return { dispose: async () => {} };
          },
          get: async ({ sessionID }: { sessionID: string }) => sessions.get(sessionID) ?? null,
        },
      });
      await fallbackHooks.get("prompt")!({ sessionID: "sess-1", prompt: { text: "ctx fallback" } });
      const systemParts: unknown[] = [];
      await fallbackHooks.get("context")!({ sessionID: "sess-1", system: systemParts });
      expect(systemParts).toEqual([{ type: "text", text: "PRIMER:startup\n\nTURN:ctx fallback" }]);
      await fallbackHooks.get("context")!({ sessionID: "sess-1", system: systemParts });
      expect(systemParts).toHaveLength(1);
      await disposeFallback();

      // OpenCode v1 server export injects via chat.message + experimental.chat.system.transform.
      const v1Hooks = await mod.default.server({ worktree: "/repo/v1" });
      await v1Hooks["chat.message"]!(
        { sessionID: "sess-v1" },
        { parts: [{ type: "text", text: "v1 task" }] },
      );
      const v1System: string[] = [];
      await v1Hooks["experimental.chat.system.transform"]!({ sessionID: "sess-v1" }, { system: v1System });
      expect(v1System).toEqual(["PRIMER:startup\n\nTURN:v1 task"]);
      await v1Hooks["dispose"]!();
    } finally {
      process.argv.length = 0;
      process.argv.push(...prevArgv);
      if (prevPath === undefined) delete process.env["PATH"];
      else process.env["PATH"] = prevPath;
      if (prevOwlgateActive === undefined) delete process.env["OWLGATE_ACTIVE"];
      else process.env["OWLGATE_ACTIVE"] = prevOwlgateActive;
      if (prevTermHandle === undefined) delete process.env["ORCA_TERMINAL_HANDLE"];
      else process.env["ORCA_TERMINAL_HANDLE"] = prevTermHandle;
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("P1 real-CLI smoke: generated plugin writes and closes stdin cleanly against built bin/owlgate.bundle.mjs", async () => {
    const bundlePath = resolve("bin/owlgate.bundle.mjs");
    expect(existsSync(bundlePath)).toBe(true);
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-opencode-real-cli-"));
    const prevPath = process.env["PATH"];
    const prevStateDir = process.env["XDG_STATE_HOME"];
    const prevOwlgateActive = process.env["OWLGATE_ACTIVE"];
    const prevArgv = [...process.argv];
    try {
      const repoDir = join(tmp, "repo");
      const binDir = join(tmp, "bin");
      const stateHome = join(tmp, "state");
      mkdirSync(repoDir, { recursive: true });
      mkdirSync(binDir, { recursive: true });
      mkdirSync(stateHome, { recursive: true });

      execFileSync("git", ["init", "-b", "main"], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir, stdio: "ignore" });
      writeFileSync(join(repoDir, "README.md"), "# hi\n", "utf8");
      execFileSync("git", ["add", "README.md"], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["checkout", "-b", "feat/opencode-test"], { cwd: repoDir, stdio: "ignore" });

      if (process.platform === "win32") {
        writeFileSync(
          join(binDir, "owlgate.cmd"),
          `@echo off\r\n"${process.execPath}" "${bundlePath}" %*\r\n`,
          "utf8",
        );
      } else {
        const shim = join(binDir, "owlgate");
        writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${bundlePath}" "$@"\n`, "utf8");
        chmodSync(shim, 0o755);
      }
      process.env["PATH"] = `${binDir}${delimiter}${prevPath ?? ""}`;
      process.env["XDG_STATE_HOME"] = stateHome;
      delete process.env["OWLGATE_ACTIVE"];

      const pluginPath = join(tmp, OWLGATE_OPENCODE_PLUGIN_FILENAME);
      writeFileSync(pluginPath, buildOpenCodeGuidancePluginSource(), "utf8");
      const mod = (await import(`${pathToFileURL(pluginPath).href}?t=real`)) as {
        default: { setup: (ctx: Record<string, unknown>) => Promise<() => Promise<void>> };
      };

      const hookMap = new Map<string, (ev: Record<string, unknown>) => Promise<void>>();
      const entries = new Map<string, string>();
      const dispose = await mod.default.setup({
        session: {
          hook: async (name: string, cb: (ev: Record<string, unknown>) => Promise<void>) => {
            hookMap.set(name, cb);
            return { dispose: async () => {} };
          },
          get: async () => ({ id: "sess-real", location: { directory: repoDir } }),
          instructions: {
            entry: {
              put: async ({ key, value }: { key: string; value: string }) => {
                entries.set(key, value);
              },
              remove: async ({ key }: { key: string }) => {
                entries.delete(key);
              },
            },
          },
        },
      });

      await hookMap.get("prompt")!({ sessionID: "sess-real", prompt: { text: "实现新功能" } });
      expect(entries.get("owlgate-guidance:primer")).toContain("[OwlGate 工作流提醒]");
      expect(entries.get("owlgate-guidance:turn")).toContain("owlgate oracle plan");
      await dispose();
    } finally {
      process.argv.length = 0;
      process.argv.push(...prevArgv);
      if (prevPath === undefined) delete process.env["PATH"];
      else process.env["PATH"] = prevPath;
      if (prevStateDir === undefined) delete process.env["XDG_STATE_HOME"];
      else process.env["XDG_STATE_HOME"] = prevStateDir;
      if (prevOwlgateActive === undefined) delete process.env["OWLGATE_ACTIVE"];
      else process.env["OWLGATE_ACTIVE"] = prevOwlgateActive;
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
