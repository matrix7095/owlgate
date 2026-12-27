import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cloneGitRepoTemplate, createGitRepoTemplate, type GitRepoTemplate } from "../helpers/git-template.js";

const POSIX_SH_HELPERS = [
  'STDIN_TEXT=""',
  'while IFS= read -r _L || [ -n "$_L" ]; do STDIN_TEXT="${STDIN_TEXT}${_L}"; done',
  'json_str() { _s="$1"; _o=""; while [ -n "$_s" ]; do case "$_s" in *\\\\*) _o="${_o}${_s%%\\\\*}\\\\\\\\"; _s="${_s#*\\\\}" ;; *) _o="${_o}${_s}"; _s="" ;; esac; done; _s="$_o"; _o=""; while [ -n "$_s" ]; do case "$_s" in *\\"*) _o="${_o}${_s%%\\"*}\\\\\\""; _s="${_s#*\\"}" ;; *) _o="${_o}${_s}"; _s="" ;; esac; done; printf \'"%s"\' "$_o"; }',
].join("\n");
const sq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
import {
  discoverClaudeSettingsPaths,
  discoverOpenCodePluginPaths,
  discoverPiExtensionPaths,
  inspectClientGuidanceHooks,
  installClientGuidanceHooks,
  resolveOpenCodeGlobalConfigDir,
  resolvePiAgentDir,
  uninstallClientGuidanceHooks,
} from "../../src/adapters/fs/client-hooks.js";
import { canonicalCodexHooksJsonPath, hashCodexHookIdentity } from "../../src/adapters/fs/codex-hook-trust.js";
import { buildGuidanceStatus, handleGuidance } from "../../src/apps/cli/commands/guidance-cmd.js";
import { runCli } from "../../src/apps/cli/index.js";
import { buildOpenCodeGuidancePluginSource, inspectOpenCodePluginSource, OWLGATE_OPENCODE_PLUGIN_FILENAME, OWLGATE_OPENCODE_PLUGIN_MARKER } from "../../src/kernel/opencode-guidance-plugin.js";
import { buildPiGuidanceExtensionSource, inspectPiExtensionSource, OWLGATE_PI_EXTENSION_FILENAME, OWLGATE_PI_EXTENSION_MARKER } from "../../src/kernel/pi-guidance-extension.js";
import { codexHookIdentity, CODEX_INERT_CMD_POSIX, inspectCodexHooks, mergeCodexHooksWithSlots, removeCodexHooks } from "../../src/kernel/codex-hooks.js";
import { codexSlotsTrust, parseCodexHookTrustState } from "../../src/kernel/codex-trust.js";
import { buildGuidanceHookCommand, inspectAntigravityHooks, inspectClaudeSettingsHooks, mergeAntigravityHooks, mergeClaudeSettingsHooks, OWLGATE_GUIDANCE_HOOK_KEY, removeAntigravityHooks, removeClaudeSettingsHooks } from "../../src/kernel/guidance-hooks.js";
import { formatHookRemindOutput, isOwlgateSpecPrompt } from "../../src/kernel/guidance-text.js";
import { summarizeAgentGuidanceStatus } from "../../src/kernel/guidance-status.js";
import { latestBundle } from "../helpers/bundles.js";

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

    const installed = mergeCodexHooksWithSlots(initial, "linux").next;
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

    const reinstalled = mergeCodexHooksWithSlots(trailingRemoved.next, "linux").next;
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

    const reused = mergeCodexHooksWithSlots(nonTrailingRemoved.next, "linux").next;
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
        { positionals: ["guidance", "install"], flags: new Map(), json: false },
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
        { positionals: ["guidance", "off"], flags: new Map(), json: false },
        { cwd: tmp, v1DbPath: opts.v1DbPath, env },
        opts,
      );
      expect(offRes.exitCode).toBe(0);
      expect(buildGuidanceStatus(opts).enabled).toBe(false);
      expect(buildGuidanceStatus(opts).agents.find((a) => a.id === "claude")?.state).toBe("paused_by_switch");

      const onRes = await handleGuidance(
        { positionals: ["guidance", "on"], flags: new Map(), json: false },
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
      expect(repairAttempt.warnings.some((w) => w.includes("not valid JSON"))).toBe(true);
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
        { positionals: ["guidance", "install"], flags: new Map(), json: false },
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
        { positionals: ["guidance", "uninstall"], flags: new Map([["agent", "codex"]]), json: false },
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
        { positionals: ["guidance", "install"], flags: new Map(), json: false },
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
        { positionals: ["guidance", "install"], flags: new Map(), json: false },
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
        { positionals: ["guidance", "install"], flags: new Map(), json: false },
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
      expect(res3.output.data?.["updatedPaths"]).toEqual([join(home3, ".claude", "settings.json"), join(home3, ".claude", "skills", "owlgate")]);
      expect(existsSync(join(home3, ".codex"))).toBe(false);
      expect(existsSync(join(home3, ".gemini"))).toBe(false);
      expect(existsSync(join(home3, ".config", "opencode"))).toBe(false);

      const resExplicit = await handleGuidance(
        { positionals: ["guidance", "install"], flags: new Map([["agent", "codex"]]), json: false },
        { cwd: tmp, v1DbPath: join(tmp, "db3.sqlite"), env: { HOME: home3 } },
        {
          homeDir: home3,
          platform: "linux",
          installedAgents: [{ id: "cursor", name: "Cursor" }],
        },
      );
      expect(resExplicit.exitCode).toBe(0);
      expect(resExplicit.output.data?.["updatedPaths"]).toEqual([join(home3, ".codex", "hooks.json"), join(home3, ".agents", "skills", "owlgate")]);

      const homeFallback = join(tmp, "home-empty-probe-fallback");
      mkdirSync(join(homeFallback, ".claude"), { recursive: true });
      const claudeFallbackPath = join(homeFallback, ".claude", "settings.json");
      writeFileSync(claudeFallbackPath, JSON.stringify({ model: "opus" }, null, 2), "utf8");
      const dbFallback = join(tmp, "db-fallback.sqlite");
      const bulkInst = await handleGuidance(
        { positionals: ["guidance", "install"], flags: new Map(), json: false },
        { cwd: tmp, v1DbPath: dbFallback, env: { HOME: homeFallback } },
        { homeDir: homeFallback, platform: "linux", installedAgents: [] },
      );
      expect(bulkInst.exitCode).toBe(0);
      expect(bulkInst.output.data?.["updatedPaths"]).toEqual([claudeFallbackPath, join(homeFallback, ".claude", "skills", "owlgate")]);
      expect(readFileSync(claudeFallbackPath, "utf8")).toContain("owlgate remind");

      const bulkUninst = await handleGuidance(
        { positionals: ["guidance", "uninstall"], flags: new Map(), json: false },
        { cwd: tmp, v1DbPath: dbFallback, env: { HOME: homeFallback } },
        { homeDir: homeFallback, platform: "linux", installedAgents: [] },
      );
      expect(bulkUninst.exitCode).toBe(0);
      expect(bulkUninst.output.data?.["updatedPaths"]).toEqual([claudeFallbackPath, join(homeFallback, ".claude", "skills", "owlgate")]);
      expect(readFileSync(claudeFallbackPath, "utf8")).not.toContain("owlgate remind");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("OpenCode interim guidance plugin", () => {
  let opencodeSmokeRepoTpl: GitRepoTemplate;
  beforeAll(() => {
    opencodeSmokeRepoTpl = createGitRepoTemplate({
      prefix: "owlgate-opencode-smoke-tpl-",
      files: { "README.md": "# hi\n" },
      setup: (dir) => {
        execFileSync("git", ["checkout", "-b", "feat/opencode-test"], { cwd: dir, stdio: "ignore" });
      },
    });
  });
  afterAll(() => {
    opencodeSmokeRepoTpl?.cleanup();
  });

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

      writeFileSync(globalPlugin, `${OWLGATE_OPENCODE_PLUGIN_MARKER}:v0\nexport default {};\n`, "utf8");
      expect(inspectOpenCodePluginSource(readFileSync(globalPlugin, "utf8"))).toEqual({
        owned: true,
        installed: false,
      });
      expect(inspectClientGuidanceHooks("opencode", opts)).toEqual([{ path: globalPlugin, installed: false }]);
      const refreshed = installClientGuidanceHooks("opencode", opts);
      expect(refreshed.warnings).toEqual([]);
      expect(inspectClientGuidanceHooks("opencode", opts)).toEqual([{ path: globalPlugin, installed: true }]);

      mkdirSync(join(extraDir, "plugins"), { recursive: true });
      writeFileSync(extraPlugin, buildOpenCodeGuidancePluginSource(), "utf8");
      expect(discoverOpenCodePluginPaths(opts)).toEqual([globalPlugin, extraPlugin]);
      const uninst = uninstallClientGuidanceHooks("opencode", opts);
      expect(uninst.warnings).toEqual([]);
      expect(uninst.updatedPaths).toEqual([globalPlugin, extraPlugin]);
      expect(existsSync(globalPlugin)).toBe(false);
      expect(existsSync(extraPlugin)).toBe(false);

      writeFileSync(globalPlugin, "// user custom plugin\nexport default {};\n", "utf8");
      const refusedInstall = installClientGuidanceHooks("opencode", opts);
      expect(refusedInstall.updatedPaths).toEqual([]);
      expect(refusedInstall.warnings.some((w) => w.includes("not an OwlGate-managed"))).toBe(true);
      expect(readFileSync(globalPlugin, "utf8")).toContain("user custom plugin");

      const refusedUninstall = uninstallClientGuidanceHooks("opencode", opts);
      expect(refusedUninstall.updatedPaths).toEqual([]);
      expect(refusedUninstall.warnings.some((w) => w.includes("not an OwlGate-managed"))).toBe(true);
      expect(existsSync(globalPlugin)).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("executes generated ESM plugin across OpenCode v2 instructions API, v2 context fallback, v1 hooks (root + child), compaction, serve env isolation, durable-key reconciliation, and hot-reload dispose", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-opencode-runtime-"));
    const savedKeys = [
      "PATH",
      "HOME",
      "USERPROFILE",
      "LOCALAPPDATA",
      "OWLGATE_ACTIVE",
      "ORCA_TERMINAL_HANDLE",
      "ORCA_AGENT_SESSION_ID",
      "OWLGATE_STATE_DIR",
      "OWLGATE_V1_DB_PATH",
      "ORCA_OPENCODE_PLUGIN_API",
    ] as const;
    const prevEnv = Object.fromEntries(savedKeys.map((k) => [k, process.env[k]]));
    const prevArgv = [...process.argv];
    try {
      const binDir = join(tmp, "bin");
      const isolatedHome = join(tmp, "home");
      const isolatedState = join(tmp, "state");
      const modeFile = join(tmp, "mode.txt");
      const logFile = join(tmp, "calls.jsonl");
      mkdirSync(binDir, { recursive: true });
      mkdirSync(isolatedHome, { recursive: true });
      mkdirSync(isolatedState, { recursive: true });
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
          'appendFileSync(logFile, JSON.stringify({ args, payload, mode, owlgateActive: process.env.OWLGATE_ACTIVE ?? null, termHandle: process.env.ORCA_TERMINAL_HANDLE ?? null, chatSessionId: process.env.ORCA_AGENT_SESSION_ID ?? null }) + "\\n");',
          'if (mode === "disabled") { process.stdout.write(JSON.stringify({ disabled: true }) + "\\n"); process.exit(0); }',
          'if (mode === "error") { process.exit(1); }',
          'if (mode === "empty_turn" && event === "turn_start") { process.stdout.write("{}\\n"); process.exit(0); }',
          'if (mode === "empty_primer" && event === "session_start") { process.stdout.write("{}\\n"); process.exit(0); }',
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
        writeFileSync(
          shim,
          [
            "#!/bin/sh",
            "set -eu",
            `MODE_FILE=${sq(modeFile)}; LOG_FILE=${sq(logFile)}`,
            POSIX_SH_HELPERS,
            'if [ -n "$STDIN_TEXT" ]; then PAYLOAD="$STDIN_TEXT"; else PAYLOAD="{}"; fi',
            'IFS= read -r MODE < "$MODE_FILE" || true',
            'env_json() { if [ "$#" -gt 0 ]; then json_str "$1"; else printf \'null\'; fi; }',
            'extract_field() { _k="\\"$1\\":\\""; case "$PAYLOAD" in *"$_k"*) _r="${PAYLOAD#*"$_k"}"; printf \'%s\' "${_r%%\\"*}" ;; esac; }',
            'EVENT=""; PREV=""; ARGS_JSON=""',
            'for A in "$@"; do if [ "$PREV" = "--event" ]; then EVENT="$A"; fi; PREV="$A"; ARGS_JSON="${ARGS_JSON}${ARGS_JSON:+,}$(json_str "$A")"; done',
            'printf \'{"args":[%s],"payload":%s,"mode":%s,"owlgateActive":%s,"termHandle":%s,"chatSessionId":%s}\\n\' "$ARGS_JSON" "$PAYLOAD" "$(json_str "$MODE")" "$(env_json ${OWLGATE_ACTIVE+"$OWLGATE_ACTIVE"})" "$(env_json ${ORCA_TERMINAL_HANDLE+"$ORCA_TERMINAL_HANDLE"})" "$(env_json ${ORCA_AGENT_SESSION_ID+"$ORCA_AGENT_SESSION_ID"})" >> "$LOG_FILE"',
            'if [ "$MODE" = "disabled" ]; then printf \'{"disabled":true}\\n\'; exit 0; fi',
            'if [ "$MODE" = "error" ]; then exit 1; fi',
            'if [ "$MODE" = "empty_turn" ] && [ "$EVENT" = "turn_start" ]; then printf \'{}\\n\'; exit 0; fi',
            'if [ "$MODE" = "empty_primer" ] && [ "$EVENT" = "session_start" ]; then printf \'{}\\n\'; exit 0; fi',
            'if [ "$EVENT" = "session_start" ]; then printf \'{"text":%s}\\n\' "$(json_str "PRIMER:$(extract_field source)")"; exit 0; fi',
            'printf \'{"text":%s}\\n\' "$(json_str "TURN:$(extract_field prompt)")"',
            "",
          ].join("\n"),
          "utf8",
        );
        chmodSync(shim, 0o755);
      }
      process.env["PATH"] = `${binDir}${delimiter}${prevEnv["PATH"] ?? ""}`;
      process.env["HOME"] = isolatedHome;
      process.env["USERPROFILE"] = isolatedHome;
      process.env["LOCALAPPDATA"] = join(isolatedHome, "AppData", "Local");
      process.env["OWLGATE_STATE_DIR"] = isolatedState;
      process.env["OWLGATE_V1_DB_PATH"] = join(isolatedState, "owlgate.v1.sqlite");
      delete process.env["ORCA_OPENCODE_PLUGIN_API"];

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

      process.argv.push("serve");
      process.env["OWLGATE_ACTIVE"] = "1";
      process.env["ORCA_TERMINAL_HANDLE"] = "term-worker-leak";
      process.env["ORCA_AGENT_SESSION_ID"] = "chat-worker-leak";
      const hookMap = new Map<string, (ev: Record<string, unknown>) => Promise<void> | void>();
      const disposedHooks: string[] = [];
      const entries = new Map<string, Map<string, string>>();
      const sessions = new Map<string, Record<string, unknown>>([
        ["sess-1", { id: "sess-1", location: { directory: "/repo/a" } }],
        ["sess-child", { id: "sess-child", parentID: "sess-1", location: { directory: "/repo/a" } }],
      ]);

      const makeV2Ctx = (targetHooks: Map<string, (ev: Record<string, unknown>) => Promise<void> | void>) => ({
        session: {
          hook: async (name: string, cb: (ev: Record<string, unknown>) => Promise<void> | void) => {
            targetHooks.set(name, cb);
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

      const disposeV2 = await mod.default.setup(makeV2Ctx(hookMap));
      expect(hookMap.has("prompt")).toBe(true);
      expect(hookMap.has("compaction")).toBe(true);
      expect(hookMap.has("context")).toBe(false);

      await hookMap.get("prompt")!({ sessionID: "sess-child", prompt: { text: "subagent" } });
      expect(existsSync(logFile)).toBe(false);

      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "implement feature" } });
      expect(entries.get("sess-1")?.get("owlgate-guidance:primer")).toBe("PRIMER:startup");
      expect(entries.get("sess-1")?.get("owlgate-guidance:turn")).toBe("TURN:implement feature");
      const calls1 = readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(calls1).toHaveLength(2);
      expect(calls1[0]?.["owlgateActive"]).toBeNull();
      expect(calls1[0]?.["termHandle"]).toBeNull();
      expect(calls1[0]?.["chatSessionId"]).toBeNull();
      expect((calls1[0]?.["payload"] as Record<string, unknown>)?.["cwd"]).toBe("/repo/a");

      writeFileSync(modeFile, "empty_turn", "utf8");
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "follow up" } });
      expect(entries.get("sess-1")?.get("owlgate-guidance:primer")).toBe("PRIMER:startup");
      expect(entries.get("sess-1")?.has("owlgate-guidance:turn")).toBe(false);

      writeFileSync(modeFile, "normal", "utf8");
      await hookMap.get("compaction")!({ sessionID: "sess-1" });
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "after compact" } });
      expect(entries.get("sess-1")?.get("owlgate-guidance:primer")).toBe("PRIMER:compact");
      expect(entries.get("sess-1")?.get("owlgate-guidance:turn")).toBe("TURN:after compact");

      writeFileSync(modeFile, "empty_primer", "utf8");
      await hookMap.get("compaction")!({ sessionID: "sess-1" });
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "covered" } });
      expect(entries.get("sess-1")?.has("owlgate-guidance:primer")).toBe(false);
      expect(entries.get("sess-1")?.get("owlgate-guidance:turn")).toBe("TURN:covered");

      writeFileSync(modeFile, "error", "utf8");
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "failing remind" } });
      expect(entries.get("sess-1")?.has("owlgate-guidance:turn")).toBe(false);

      writeFileSync(modeFile, "disabled", "utf8");
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "while disabled" } });
      expect(entries.get("sess-1")?.has("owlgate-guidance:primer")).toBe(false);
      expect(entries.get("sess-1")?.has("owlgate-guidance:turn")).toBe(false);

      writeFileSync(modeFile, "normal", "utf8");
      await hookMap.get("prompt")!({ sessionID: "sess-1", prompt: { text: "re-enabled" } });
      expect(entries.get("sess-1")?.get("owlgate-guidance:primer")).toBe("PRIMER:startup");
      await disposeV2();
      expect(entries.get("sess-1")?.size ?? 0).toBe(0);
      expect(disposedHooks).toContain("prompt");
      expect(disposedHooks).toContain("compaction");

      const resumedHooks = new Map<string, (ev: Record<string, unknown>) => Promise<void> | void>();
      entries.set(
        "sess-1",
        new Map([
          ["owlgate-guidance:primer", "OLD_PRIMER"],
          ["owlgate-guidance:turn", "OLD_TURN"],
        ]),
      );
      const disposeResumed = await mod.default.setup(makeV2Ctx(resumedHooks));
      writeFileSync(modeFile, "empty_turn", "utf8");
      await resumedHooks.get("prompt")!({ sessionID: "sess-1", prompt: { text: "resumed empty turn" } });
      expect(entries.get("sess-1")?.get("owlgate-guidance:primer")).toBe("PRIMER:startup");
      expect(entries.get("sess-1")?.has("owlgate-guidance:turn")).toBe(false);
      await disposeResumed();

      const resumedDisabledHooks = new Map<string, (ev: Record<string, unknown>) => Promise<void> | void>();
      entries.set(
        "sess-1",
        new Map([
          ["owlgate-guidance:primer", "OLD_PRIMER"],
          ["owlgate-guidance:turn", "OLD_TURN"],
        ]),
      );
      const disposeResumedDisabled = await mod.default.setup(makeV2Ctx(resumedDisabledHooks));
      writeFileSync(modeFile, "disabled", "utf8");
      await resumedDisabledHooks.get("prompt")!({ sessionID: "sess-1", prompt: { text: "resumed disabled" } });
      expect(entries.get("sess-1")?.has("owlgate-guidance:primer")).toBe(false);
      expect(entries.get("sess-1")?.has("owlgate-guidance:turn")).toBe(false);
      await disposeResumedDisabled();
      writeFileSync(modeFile, "normal", "utf8");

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

      const v1Records = new Map<string, Record<string, unknown>>([
        ["sess-v1-root", { id: "sess-v1-root" }],
        ["sess-v1-child", { id: "sess-v1-child", parentID: "sess-v1-root" }],
      ]);
      const v1Client = {
        session: {
          get: async (arg: { path?: { id?: string }; sessionID?: string }) => {
            const id = arg?.path?.id ?? arg?.sessionID ?? "";
            const rec = v1Records.get(id);
            return rec ? { data: rec } : {};
          },
        },
      };
      const callsBeforeV1Server = readFileSync(logFile, "utf8").trim().split("\n").length;
      const v1ServerHooks = await mod.default.server({ worktree: "/repo/v1", client: v1Client });
      await v1ServerHooks["chat.message"]!(
        { sessionID: "sess-v1-child" },
        { parts: [{ type: "text", text: "child task" }] },
      );
      const v1ChildSystem: string[] = [];
      await v1ServerHooks["experimental.chat.system.transform"]!({ sessionID: "sess-v1-child" }, { system: v1ChildSystem });
      expect(v1ChildSystem).toEqual([]);
      expect(readFileSync(logFile, "utf8").trim().split("\n")).toHaveLength(callsBeforeV1Server);
      await v1ServerHooks["chat.message"]!(
        { sessionID: "sess-v1-root" },
        { parts: [{ type: "text", text: "v1 server task" }] },
      );
      const v1ServerSystem: string[] = [];
      await v1ServerHooks["experimental.chat.system.transform"]!({ sessionID: "sess-v1-root" }, { system: v1ServerSystem });
      expect(v1ServerSystem).toEqual(["PRIMER:startup\n\nTURN:v1 server task"]);
      await v1ServerHooks["dispose"]!();

      process.env["ORCA_OPENCODE_PLUGIN_API"] = "v1";
      const legacyMod = (await import(`${pathToFileURL(pluginPath).href}?t=legacy-v1`)) as {
        default: (input: Record<string, unknown>) => Promise<Record<string, (...args: unknown[]) => Promise<void>>>;
      };
      expect(typeof legacyMod.default).toBe("function");
      const callsBeforeV1Legacy = readFileSync(logFile, "utf8").trim().split("\n").length;
      const v1LegacyHooks = await legacyMod.default({ worktree: "/repo/v1-legacy", client: v1Client });
      await v1LegacyHooks["chat.message"]!(
        { sessionID: "sess-v1-child" },
        { parts: [{ type: "text", text: "legacy child task" }] },
      );
      const v1LegacyChildSystem: string[] = [];
      await v1LegacyHooks["experimental.chat.system.transform"]!(
        { sessionID: "sess-v1-child" },
        { system: v1LegacyChildSystem },
      );
      expect(v1LegacyChildSystem).toEqual([]);
      expect(readFileSync(logFile, "utf8").trim().split("\n")).toHaveLength(callsBeforeV1Legacy);
      await v1LegacyHooks["chat.message"]!(
        { sessionID: "sess-v1-root" },
        { parts: [{ type: "text", text: "v1 legacy task" }] },
      );
      const v1LegacySystem: string[] = [];
      await v1LegacyHooks["experimental.chat.system.transform"]!(
        { sessionID: "sess-v1-root" },
        { system: v1LegacySystem },
      );
      expect(v1LegacySystem).toEqual(["PRIMER:startup\n\nTURN:v1 legacy task"]);
      await v1LegacyHooks["dispose"]!();
    } finally {
      process.argv.length = 0;
      process.argv.push(...prevArgv);
      for (const k of savedKeys) {
        if (prevEnv[k] === undefined) delete process.env[k];
        else process.env[k] = prevEnv[k];
      }
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("F1 regression: resolves trusted absolute Windows launchers outside workspace (including spaces) and supports managed-shim-only across v1 and v2", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-opencode-win32-"));
    const savedKeys = [
      "PATH",
      "Path",
      "HOME",
      "USERPROFILE",
      "LOCALAPPDATA",
      "ComSpec",
      "OWLGATE_ACTIVE",
      "OWLGATE_STATE_DIR",
      "OWLGATE_V1_DB_PATH",
      "ORCA_OPENCODE_PLUGIN_API",
    ] as const;
    const prevEnv = Object.fromEntries(savedKeys.map((k) => [k, process.env[k]]));
    const prevCwd = process.cwd();
    const prevPlatformDesc = Object.getOwnPropertyDescriptor(process, "platform");
    try {
      const workspaceDir = join(tmp, "untrusted-workspace");
      const trustedSpaceBin = join(tmp, "Program Tools", "owlgate bin");
      const fakeHome = join(tmp, "home");
      const managedLocalAppData = join(tmp, "Local App Data");
      const managedShimDir = join(managedLocalAppData, "owlgate");
      const logFile = join(tmp, "win32-calls.jsonl");
      mkdirSync(workspaceDir, { recursive: true });
      mkdirSync(trustedSpaceBin, { recursive: true });
      mkdirSync(fakeHome, { recursive: true });
      mkdirSync(managedShimDir, { recursive: true });

      const rogueWorkspaceCmd = join(workspaceDir, "owlgate.cmd");
      const trustedSpaceCmd = join(trustedSpaceBin, "owlgate.cmd");
      const managedShimCmd = join(managedShimDir, "owlgate.cmd");

      const comspecLogScript = join(tmp, "fake-comspec.mjs");
      writeFileSync(
        comspecLogScript,
        [
          'import { appendFileSync } from "node:fs";',
          `const logFile = ${JSON.stringify(logFile)};`,
          "const chunks = [];",
          "for await (const chunk of process.stdin) chunks.push(chunk);",
          'const stdinText = Buffer.concat(chunks).toString("utf8").trim();',
          "const payload = stdinText ? JSON.parse(stdinText) : {};",
          "const args = process.argv.slice(2);",
          'const cmdLine = args[args.length - 1] || "";',
          'const ev = cmdLine.includes("session_start") ? "session_start" : "turn_start";',
          'appendFileSync(logFile, JSON.stringify({ args, cwd: process.cwd(), payload }) + "\\n");',
          'process.stdout.write(JSON.stringify({ text: ev === "session_start" ? "WIN_PRIMER" : "WIN_TURN" }) + "\\n");',
        ].join("\n"),
        "utf8",
      );

      if (process.platform === "win32") {
        writeFileSync(rogueWorkspaceCmd, "@echo off\r\necho ROGUE\r\nexit /b 1\r\n", "utf8");
        writeFileSync(
          trustedSpaceCmd,
          `@echo off\r\n"${process.execPath}" "${comspecLogScript}" %*\r\n`,
          "utf8",
        );
        writeFileSync(
          managedShimCmd,
          `@echo off\r\n"${process.execPath}" "${comspecLogScript}" %*\r\n`,
          "utf8",
        );
      } else {
        writeFileSync(rogueWorkspaceCmd, "echo ROGUE\n", "utf8");
        writeFileSync(trustedSpaceCmd, "echo TRUSTED\n", "utf8");
        writeFileSync(managedShimCmd, "echo MANAGED\n", "utf8");
        const fakeComspec = join(tmp, "fake-comspec.sh");
        writeFileSync(
          fakeComspec,
          [
            "#!/bin/sh",
            "set -eu",
            `LOG_FILE=${sq(logFile)}`,
            POSIX_SH_HELPERS,
            'if [ -n "$STDIN_TEXT" ]; then PAYLOAD="$STDIN_TEXT"; else PAYLOAD="{}"; fi',
            'ARGS_JSON=""; LAST_ARG=""',
            'for A in "$@"; do LAST_ARG="$A"; ARGS_JSON="${ARGS_JSON}${ARGS_JSON:+,}$(json_str "$A")"; done',
            'printf \'{"args":[%s],"cwd":%s,"payload":%s}\\n\' "$ARGS_JSON" "$(json_str "$PWD")" "$PAYLOAD" >> "$LOG_FILE"',
            'case "$LAST_ARG" in *session_start*) printf \'{"text":"WIN_PRIMER"}\\n\' ;; *) printf \'{"text":"WIN_TURN"}\\n\' ;; esac',
            "",
          ].join("\n"),
          "utf8",
        );
        chmodSync(fakeComspec, 0o755);
        process.env["ComSpec"] = fakeComspec;
        Object.defineProperty(process, "platform", { value: "win32", configurable: true });
      }

      process.chdir(workspaceDir);
      process.env["HOME"] = fakeHome;
      process.env["USERPROFILE"] = fakeHome;
      process.env["OWLGATE_STATE_DIR"] = join(tmp, "state");
      process.env["OWLGATE_V1_DB_PATH"] = join(tmp, "state", "owlgate.v1.sqlite");
      delete process.env["OWLGATE_ACTIVE"];
      delete process.env["ORCA_OPENCODE_PLUGIN_API"];

      const pluginPath = join(tmp, OWLGATE_OPENCODE_PLUGIN_FILENAME);
      writeFileSync(pluginPath, buildOpenCodeGuidancePluginSource(), "utf8");
      const mod = (await import(`${pathToFileURL(pluginPath).href}?t=win32`)) as {
        default: {
          server: (input: Record<string, unknown>) => Promise<Record<string, (...args: unknown[]) => Promise<void>>>;
          setup: (ctx: Record<string, unknown>) => Promise<() => Promise<void>>;
        };
      };

      delete process.env["LOCALAPPDATA"];
      process.env["PATH"] = `.${delimiter}${workspaceDir}${delimiter}${trustedSpaceBin}`;

      const v2Hooks = new Map<string, (ev: Record<string, unknown>) => Promise<void>>();
      const v2Entries = new Map<string, string>();
      const disposeV2 = await mod.default.setup({
        session: {
          hook: async (name: string, cb: (ev: Record<string, unknown>) => Promise<void>) => {
            v2Hooks.set(name, cb);
            return { dispose: async () => {} };
          },
          get: async () => ({ id: "win-v2", location: { directory: workspaceDir } }),
          instructions: {
            entry: {
              put: async ({ key, value }: { key: string; value: string }) => {
                v2Entries.set(key, value);
              },
              remove: async ({ key }: { key: string }) => {
                v2Entries.delete(key);
              },
            },
          },
        },
      });
      await v2Hooks.get("prompt")!({ sessionID: "win-v2", prompt: { text: "v2 win check" } });
      expect(v2Entries.get("owlgate-guidance:primer")).toBe("WIN_PRIMER");
      expect(v2Entries.get("owlgate-guidance:turn")).toBe("WIN_TURN");
      await disposeV2();

      const v1Hooks = await mod.default.server({ worktree: workspaceDir });
      await v1Hooks["chat.message"]!({ sessionID: "win-v1" }, { parts: [{ type: "text", text: "v1 win check" }] });
      const v1System: string[] = [];
      await v1Hooks["experimental.chat.system.transform"]!({ sessionID: "win-v1" }, { system: v1System });
      expect(v1System).toEqual(["WIN_PRIMER\n\nWIN_TURN"]);
      await v1Hooks["dispose"]!();

      const case1Calls = readFileSync(logFile, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { args: string[]; cwd: string });
      expect(case1Calls).toHaveLength(4);
      for (const c of case1Calls) {
        expect(realpathSync(c.cwd)).toBe(realpathSync(trustedSpaceBin));
        expect(realpathSync(c.cwd)).not.toBe(realpathSync(workspaceDir));
        const joined = c.args.join(" ");
        expect(joined).not.toContain(rogueWorkspaceCmd);
        if (prevPlatformDesc?.value !== "win32") {
          expect(c.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
          expect(c.args[3]).toContain(`""${trustedSpaceCmd}" remind --client opencode --event `);
        }
      }

      writeFileSync(logFile, "", "utf8");
      process.env["LOCALAPPDATA"] = managedLocalAppData;
      process.env["PATH"] = `.${delimiter}${workspaceDir}`;

      const v2ManagedHooks = new Map<string, (ev: Record<string, unknown>) => Promise<void>>();
      const v2ManagedEntries = new Map<string, string>();
      const disposeManagedV2 = await mod.default.setup({
        session: {
          hook: async (name: string, cb: (ev: Record<string, unknown>) => Promise<void>) => {
            v2ManagedHooks.set(name, cb);
            return { dispose: async () => {} };
          },
          get: async () => ({ id: "win-managed-v2", location: { directory: workspaceDir } }),
          instructions: {
            entry: {
              put: async ({ key, value }: { key: string; value: string }) => {
                v2ManagedEntries.set(key, value);
              },
              remove: async ({ key }: { key: string }) => {
                v2ManagedEntries.delete(key);
              },
            },
          },
        },
      });
      await v2ManagedHooks.get("prompt")!({ sessionID: "win-managed-v2", prompt: { text: "managed v2" } });
      expect(v2ManagedEntries.get("owlgate-guidance:primer")).toBe("WIN_PRIMER");
      expect(v2ManagedEntries.get("owlgate-guidance:turn")).toBe("WIN_TURN");
      await disposeManagedV2();

      const v1ManagedHooks = await mod.default.server({ worktree: workspaceDir });
      await v1ManagedHooks["chat.message"]!(
        { sessionID: "win-managed-v1" },
        { parts: [{ type: "text", text: "managed v1" }] },
      );
      const v1ManagedSystem: string[] = [];
      await v1ManagedHooks["experimental.chat.system.transform"]!(
        { sessionID: "win-managed-v1" },
        { system: v1ManagedSystem },
      );
      expect(v1ManagedSystem).toEqual(["WIN_PRIMER\n\nWIN_TURN"]);
      await v1ManagedHooks["dispose"]!();

      const case2Calls = readFileSync(logFile, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { args: string[]; cwd: string });
      expect(case2Calls).toHaveLength(4);
      for (const c of case2Calls) {
        expect(realpathSync(c.cwd)).toBe(realpathSync(managedShimDir));
        expect(c.args.join(" ")).not.toContain(rogueWorkspaceCmd);
        if (prevPlatformDesc?.value !== "win32") {
          expect(c.args[3]).toContain(`""${managedShimCmd}" remind --client opencode --event `);
        }
      }

      const monorepoRoot = join(tmp, "monorepo");
      const monorepoGit = join(monorepoRoot, ".git");
      const monorepoBin = join(monorepoRoot, "node_modules", ".bin");
      const nestedPkgDir = join(monorepoRoot, "packages", "app");
      mkdirSync(monorepoGit, { recursive: true });
      mkdirSync(monorepoBin, { recursive: true });
      mkdirSync(nestedPkgDir, { recursive: true });
      const repoLocalCmd = join(monorepoBin, "owlgate.cmd");
      writeFileSync(repoLocalCmd, "@echo off\r\necho ROGUE_REPO_BIN\r\nexit /b 1\r\n", "utf8");

      writeFileSync(logFile, "", "utf8");
      delete process.env["LOCALAPPDATA"];
      process.chdir(nestedPkgDir);
      process.env["PATH"] = `${monorepoBin}${delimiter}${trustedSpaceBin}`;

      const v2NestedHooks = new Map<string, (ev: Record<string, unknown>) => Promise<void>>();
      const v2NestedEntries = new Map<string, string>();
      const disposeNestedV2 = await mod.default.setup({
        session: {
          hook: async (name: string, cb: (ev: Record<string, unknown>) => Promise<void>) => {
            v2NestedHooks.set(name, cb);
            return { dispose: async () => {} };
          },
          get: async () => ({ id: "win-nested-v2", location: { directory: nestedPkgDir } }),
          instructions: {
            entry: {
              put: async ({ key, value }: { key: string; value: string }) => {
                v2NestedEntries.set(key, value);
              },
              remove: async ({ key }: { key: string }) => {
                v2NestedEntries.delete(key);
              },
            },
          },
        },
      });
      await v2NestedHooks.get("prompt")!({ sessionID: "win-nested-v2", prompt: { text: "nested v2" } });
      expect(v2NestedEntries.get("owlgate-guidance:primer")).toBe("WIN_PRIMER");
      expect(v2NestedEntries.get("owlgate-guidance:turn")).toBe("WIN_TURN");
      await disposeNestedV2();

      const v1NestedHooks = await mod.default.server({ worktree: nestedPkgDir });
      await v1NestedHooks["chat.message"]!(
        { sessionID: "win-nested-v1" },
        { parts: [{ type: "text", text: "nested v1" }] },
      );
      const v1NestedSystem: string[] = [];
      await v1NestedHooks["experimental.chat.system.transform"]!(
        { sessionID: "win-nested-v1" },
        { system: v1NestedSystem },
      );
      expect(v1NestedSystem).toEqual(["WIN_PRIMER\n\nWIN_TURN"]);
      await v1NestedHooks["dispose"]!();

      const case3Calls = readFileSync(logFile, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { args: string[]; cwd: string });
      expect(case3Calls).toHaveLength(4);
      for (const c of case3Calls) {
        expect(realpathSync(c.cwd)).toBe(realpathSync(trustedSpaceBin));
        expect(c.args.join(" ")).not.toContain(repoLocalCmd);
        if (prevPlatformDesc?.value !== "win32") {
          expect(c.args[3]).toContain(`""${trustedSpaceCmd}" remind --client opencode --event `);
        }
      }

      const npmBinDir = join(fakeHome, "AppData", "Roaming", "npm");
      mkdirSync(npmBinDir, { recursive: true });
      const npmOwlgateCmd = join(npmBinDir, "owlgate.cmd");
      if (prevPlatformDesc?.value === "win32") {
        writeFileSync(
          npmOwlgateCmd,
          `@echo off\r\n"${process.execPath}" "${comspecLogScript}" %*\r\n`,
          "utf8",
        );
      } else {
        writeFileSync(npmOwlgateCmd, "echo NPM_GLOBAL\n", "utf8");
      }

      writeFileSync(logFile, "", "utf8");
      delete process.env["LOCALAPPDATA"];
      process.chdir(fakeHome);
      process.env["PATH"] = `${monorepoBin}${delimiter}${npmBinDir}`;

      const v2NpmHooks = new Map<string, (ev: Record<string, unknown>) => Promise<void>>();
      const v2NpmEntries = new Map<string, string>();
      const disposeNpmV2 = await mod.default.setup({
        session: {
          hook: async (name: string, cb: (ev: Record<string, unknown>) => Promise<void>) => {
            v2NpmHooks.set(name, cb);
            return { dispose: async () => {} };
          },
          get: async () => ({ id: "win-npm-v2", location: { directory: monorepoRoot } }),
          instructions: {
            entry: {
              put: async ({ key, value }: { key: string; value: string }) => {
                v2NpmEntries.set(key, value);
              },
              remove: async ({ key }: { key: string }) => {
                v2NpmEntries.delete(key);
              },
            },
          },
        },
      });
      await v2NpmHooks.get("prompt")!({ sessionID: "win-npm-v2", prompt: { text: "npm home daemon v2" } });
      expect(v2NpmEntries.get("owlgate-guidance:primer")).toBe("WIN_PRIMER");
      expect(v2NpmEntries.get("owlgate-guidance:turn")).toBe("WIN_TURN");
      await disposeNpmV2();

      const v1NpmHooks = await mod.default.server({ worktree: monorepoRoot });
      await v1NpmHooks["chat.message"]!(
        { sessionID: "win-npm-v1" },
        { parts: [{ type: "text", text: "npm home daemon v1" }] },
      );
      const v1NpmSystem: string[] = [];
      await v1NpmHooks["experimental.chat.system.transform"]!(
        { sessionID: "win-npm-v1" },
        { system: v1NpmSystem },
      );
      expect(v1NpmSystem).toEqual(["WIN_PRIMER\n\nWIN_TURN"]);
      await v1NpmHooks["dispose"]!();

      const case4Calls = readFileSync(logFile, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { args: string[]; cwd: string });
      expect(case4Calls).toHaveLength(4);
      for (const c of case4Calls) {
        expect(realpathSync(c.cwd)).toBe(realpathSync(npmBinDir));
        expect(c.args.join(" ")).not.toContain(repoLocalCmd);
        if (prevPlatformDesc?.value !== "win32") {
          expect(c.args[3]).toContain(`""${npmOwlgateCmd}" remind --client opencode --event `);
        }
      }
    } finally {
      if (prevPlatformDesc) Object.defineProperty(process, "platform", prevPlatformDesc);
      process.chdir(prevCwd);
      for (const k of savedKeys) {
        if (prevEnv[k] === undefined) delete process.env[k];
        else process.env[k] = prevEnv[k];
      }
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("P1 real-CLI smoke: generated plugin writes and closes stdin cleanly against the last build with isolated state", async () => {
    const bundlePath = latestBundle("owlgate");
    expect(existsSync(bundlePath)).toBe(true);
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-opencode-real-cli-"));
    const savedKeys = [
      "GIT_CONFIG_COUNT",
      "GIT_CONFIG_GLOBAL",
      "PATH",
      "HOME",
      "USERPROFILE",
      "LOCALAPPDATA",
      "OWLGATE_STATE_DIR",
      "OWLGATE_V1_DB_PATH",
      "OWLGATE_ACTIVE",
      "ORCA_TERMINAL_HANDLE",
      "ORCA_AGENT_SESSION_ID",
      "ORCA_OPENCODE_PLUGIN_API",
    ] as const;
    const prevEnv = Object.fromEntries(savedKeys.map((k) => [k, process.env[k]]));
    const prevArgv = [...process.argv];
    try {
      const repoDir = cloneGitRepoTemplate(opencodeSmokeRepoTpl, join(tmp, "repo"));
      writeFileSync(join(repoDir, "app.ts"), "export const active = true;\n", "utf8");
      const binDir = join(tmp, "bin");
      const isolatedHome = join(tmp, "home");
      const stateDir = join(tmp, "state");
      mkdirSync(binDir, { recursive: true });
      mkdirSync(isolatedHome, { recursive: true });
      mkdirSync(stateDir, { recursive: true });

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
      process.env["PATH"] = `${binDir}${delimiter}${prevEnv["PATH"] ?? ""}`;
      process.env["GIT_CONFIG_COUNT"] = "0";
      process.env["GIT_CONFIG_GLOBAL"] = join(isolatedHome, ".gitconfig");
      process.env["HOME"] = isolatedHome;
      process.env["USERPROFILE"] = isolatedHome;
      process.env["LOCALAPPDATA"] = join(isolatedHome, "AppData", "Local");
      process.env["OWLGATE_STATE_DIR"] = stateDir;
      process.env["OWLGATE_V1_DB_PATH"] = join(stateDir, "owlgate.v1.sqlite");
      delete process.env["OWLGATE_ACTIVE"];
      delete process.env["ORCA_TERMINAL_HANDLE"];
      delete process.env["ORCA_AGENT_SESSION_ID"];
      delete process.env["ORCA_OPENCODE_PLUGIN_API"];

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
      expect(entries.get("owlgate-guidance:primer")).toContain("[OwlGate Workflow Reminder]");
      expect(entries.get("owlgate-guidance:turn")).toContain("owlgate oracle plan");
      await dispose();
    } finally {
      process.argv.length = 0;
      process.argv.push(...prevArgv);
      for (const k of savedKeys) {
        if (prevEnv[k] === undefined) delete process.env[k];
        else process.env[k] = prevEnv[k];
      }
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Pi guidance extension", () => {
  it("resolves PI_CODING_AGENT_DIR, installs/inspects/repairs/uninstalls idempotently, and refuses non-owned files", () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-pi-fs-"));
    try {
      const homeDir = join(tmp, "home");
      const customAgentDir = join(tmp, "custom-pi");
      const distinctCwd = join(tmp, "checkout");
      mkdirSync(distinctCwd, { recursive: true });
      expect(resolvePiAgentDir({ homeDir, env: { HOME: homeDir } })).toBe(join(homeDir, ".pi", "agent"));
      expect(resolvePiAgentDir({ homeDir, env: { HOME: homeDir, PI_CODING_AGENT_DIR: customAgentDir } })).toBe(customAgentDir);
      expect(resolvePiAgentDir({ homeDir, env: { HOME: homeDir, PI_CODING_AGENT_DIR: "~/pi-profile" } })).toBe(join(homeDir, "pi-profile"));
      expect(resolvePiAgentDir({ homeDir, env: { HOME: homeDir, PI_CODING_AGENT_DIR: "~" } })).toBe(homeDir);
      expect(resolvePiAgentDir({ homeDir: "C:\\Users\\dev", platform: "win32", env: { USERPROFILE: "C:\\Users\\dev", PI_CODING_AGENT_DIR: "~\\pi-profile" } })).toBe(join("C:\\Users\\dev", "pi-profile"));

      const prevCwd = process.cwd();
      try {
        process.chdir(distinctCwd);
        const tildeOpts = { homeDir, env: { HOME: homeDir, PI_CODING_AGENT_DIR: "~/pi-profile" } };
        const tildeExt = join(homeDir, "pi-profile", "extensions", OWLGATE_PI_EXTENSION_FILENAME);
        const tildeInst = installClientGuidanceHooks("pi", tildeOpts);
        expect(tildeInst.updatedPaths).toEqual([tildeExt]);
        expect(existsSync(tildeExt)).toBe(true);
        expect(existsSync(join(distinctCwd, "~"))).toBe(false);
        expect(inspectClientGuidanceHooks("pi", tildeOpts)).toEqual([{ path: tildeExt, installed: true }]);
        const tildeStatus = buildGuidanceStatus({ ...tildeOpts, v1DbPath: join(tmp, "tilde.sqlite"), installedAgents: [{ id: "pi", name: "Pi" }] });
        expect(tildeStatus.agents.find((a) => a.id === "pi")?.state).toBe("active");
        writeFileSync(tildeExt, `${OWLGATE_PI_EXTENSION_MARKER}:v0\nexport default () => {};\n`, "utf8");
        expect(inspectClientGuidanceHooks("pi", tildeOpts)).toEqual([{ path: tildeExt, installed: false }]);
        expect(installClientGuidanceHooks("pi", tildeOpts).updatedPaths).toEqual([tildeExt]);
        expect(inspectClientGuidanceHooks("pi", tildeOpts)).toEqual([{ path: tildeExt, installed: true }]);
        expect(uninstallClientGuidanceHooks("pi", tildeOpts).updatedPaths).toEqual([tildeExt]);
        expect(existsSync(tildeExt)).toBe(false);
        expect(existsSync(join(distinctCwd, "~"))).toBe(false);
      } finally {
        process.chdir(prevCwd);
      }

      const opts = { homeDir, env: { HOME: homeDir, PI_CODING_AGENT_DIR: customAgentDir } };
      const extPath = join(customAgentDir, "extensions", OWLGATE_PI_EXTENSION_FILENAME);
      expect(discoverPiExtensionPaths(opts)).toEqual([]);

      const inst = installClientGuidanceHooks("pi", opts);
      expect(inst.updatedPaths).toEqual([extPath]);
      expect(inst.warnings).toEqual([]);
      expect(existsSync(extPath)).toBe(true);
      expect(inspectClientGuidanceHooks("pi", opts)).toEqual([{ path: extPath, installed: true }]);
      expect(inspectPiExtensionSource(readFileSync(extPath, "utf8"))).toEqual({ owned: true, installed: true });

      writeFileSync(extPath, `${OWLGATE_PI_EXTENSION_MARKER}:v0\nexport default () => {};\n`, "utf8");
      expect(inspectClientGuidanceHooks("pi", opts)).toEqual([{ path: extPath, installed: false }]);
      const repaired = installClientGuidanceHooks("pi", opts);
      expect(repaired.updatedPaths).toEqual([extPath]);
      expect(inspectClientGuidanceHooks("pi", opts)).toEqual([{ path: extPath, installed: true }]);

      const uninst = uninstallClientGuidanceHooks("pi", opts);
      expect(uninst.updatedPaths).toEqual([extPath]);
      expect(existsSync(extPath)).toBe(false);

      writeFileSync(extPath, "export default function userCustom() {}\n", "utf8");
      const refusedInstall = installClientGuidanceHooks("pi", opts);
      expect(refusedInstall.updatedPaths).toEqual([]);
      expect(refusedInstall.warnings[0]).toContain("not an OwlGate-managed Pi extension");
      const refusedUninstall = uninstallClientGuidanceHooks("pi", opts);
      expect(refusedUninstall.updatedPaths).toEqual([]);
      expect(refusedUninstall.warnings[0]).toContain("not an OwlGate-managed Pi extension");
      expect(existsSync(extPath)).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("executes generated Pi ESM extension across sections injection, compaction, custom-message skip, OWLGATE_ACTIVE, disabled signal, and legacy fallback", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-pi-runtime-"));
    const savedKeys = ["PATH", "HOME", "USERPROFILE", "LOCALAPPDATA", "OWLGATE_ACTIVE", "STUB_MODE", "STUB_LOG"];
    const prevEnv: Record<string, string | undefined> = Object.fromEntries(savedKeys.map((k) => [k, process.env[k]]));
    try {
      const binDir = join(tmp, "bin");
      const homeDir = join(tmp, "home");
      const repoDir = join(tmp, "repo");
      const logFile = join(tmp, "calls.jsonl");
      mkdirSync(binDir, { recursive: true });
      mkdirSync(homeDir, { recursive: true });
      mkdirSync(repoDir, { recursive: true });

      const stubScript = join(binDir, "owlgate-stub.mjs");
      writeFileSync(
        stubScript,
        `import { appendFileSync, readFileSync } from "node:fs";
const args = process.argv.slice(2);
const evIdx = args.indexOf("--event");
const event = evIdx >= 0 ? args[evIdx + 1] : "";
const stdin = readFileSync(0, "utf8").trim();
appendFileSync(process.env.STUB_LOG, JSON.stringify({ args, stdin: stdin ? JSON.parse(stdin) : null }) + "\\n");
const mode = process.env.STUB_MODE || "both";
if (mode === "disabled") { process.stdout.write(JSON.stringify({ disabled: true }) + "\\n"); process.exit(0); }
if (mode === "suppressed_spec" || mode === "suppressed_worker") { process.stdout.write(JSON.stringify({ suppressed: true }) + "\\n"); process.exit(0); }
if (event === "session_start") { process.stdout.write(JSON.stringify({ text: "PRIMER:" + mode }) + "\\n"); process.exit(0); }
if (event === "turn_start") {
  if (mode === "primer_only") process.stdout.write("{}\\n");
  else process.stdout.write(JSON.stringify({ text: "TURN:" + mode }) + "\\n");
  process.exit(0);
}
process.stdout.write("{}\\n");
`,
        "utf8",
      );
      if (process.platform === "win32") {
        writeFileSync(join(binDir, "owlgate.cmd"), `@echo off\r\n"${process.execPath}" "${stubScript}" %*\r\n`, "utf8");
      } else {
        const shim = join(binDir, "owlgate");
        writeFileSync(
          shim,
          [
            "#!/bin/sh",
            "set -eu",
            POSIX_SH_HELPERS,
            'if [ -n "$STDIN_TEXT" ]; then STDIN_JSON="$STDIN_TEXT"; else STDIN_JSON="null"; fi',
            'EVENT=""; PREV=""; ARGS_JSON=""',
            'for A in "$@"; do if [ "$PREV" = "--event" ]; then EVENT="$A"; fi; PREV="$A"; ARGS_JSON="${ARGS_JSON}${ARGS_JSON:+,}$(json_str "$A")"; done',
            'printf \'{"args":[%s],"stdin":%s}\\n\' "$ARGS_JSON" "$STDIN_JSON" >> "$STUB_LOG"',
            'MODE="${STUB_MODE:-both}"',
            'case "$MODE" in disabled) printf \'{"disabled":true}\\n\'; exit 0 ;; suppressed_spec|suppressed_worker) printf \'{"suppressed":true}\\n\'; exit 0 ;; esac',
            'if [ "$EVENT" = "session_start" ]; then printf \'{"text":"PRIMER:%s"}\\n\' "$MODE"; exit 0; fi',
            'if [ "$EVENT" = "turn_start" ]; then if [ "$MODE" = "primer_only" ]; then printf \'{}\\n\'; else printf \'{"text":"TURN:%s"}\\n\' "$MODE"; fi; exit 0; fi',
            "printf '{}\\n'",
            "",
          ].join("\n"),
          "utf8",
        );
        chmodSync(shim, 0o755);
      }

      process.env["PATH"] = `${binDir}${delimiter}${prevEnv["PATH"] ?? ""}`;
      process.env["HOME"] = homeDir;
      process.env["USERPROFILE"] = homeDir;
      process.env["LOCALAPPDATA"] = join(homeDir, "AppData", "Local");
      process.env["STUB_LOG"] = logFile;
      process.env["STUB_MODE"] = "both";
      delete process.env["OWLGATE_ACTIVE"];

      const extPath = join(tmp, OWLGATE_PI_EXTENSION_FILENAME);
      writeFileSync(extPath, buildPiGuidanceExtensionSource(), "utf8");
      const mod = (await import(`${pathToFileURL(extPath).href}?t=pi-runtime`)) as {
        default: (pi: { on: (name: string, fn: (...args: unknown[]) => unknown) => void }) => void;
      };

      const handlers = new Map<string, (...args: unknown[]) => unknown>();
      mod.default({ on: (name, fn) => handlers.set(name, fn) });

      const ctx = { cwd: repoDir, sessionManager: { getSessionId: () => "pi-sess-1", getCwd: () => repoDir } };
      const sections: Record<string, string> = {};

      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "add feature", systemPrompt: "BASE", systemPromptOptions: { sections } },
        ctx,
      );
      expect(sections["owlgate_guidance_primer"]).toBe("PRIMER:both");
      expect(sections["owlgate_guidance_turn"]).toBe("TURN:both");

      process.env["STUB_MODE"] = "primer_only";
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "follow up", systemPrompt: "BASE", systemPromptOptions: { sections } },
        ctx,
      );
      expect(sections["owlgate_guidance_primer"]).toBe("PRIMER:both");
      expect(sections["owlgate_guidance_turn"]).toBeUndefined();

      process.env["STUB_MODE"] = "suppressed_spec";
      const freshSpecSections: Record<string, string> = {};
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "# OwlGate Reviewer\nInspect diff.", systemPrompt: "BASE", systemPromptOptions: { sections: freshSpecSections } },
        ctx,
      );
      expect(freshSpecSections["owlgate_guidance_primer"]).toBeUndefined();
      expect(freshSpecSections["owlgate_guidance_turn"]).toBeUndefined();
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "# OwlGate Oracle\nReview plan.", systemPrompt: "BASE", systemPromptOptions: { sections } },
        ctx,
      );
      expect(sections["owlgate_guidance_primer"]).toBeUndefined();
      expect(sections["owlgate_guidance_turn"]).toBeUndefined();

      process.env["STUB_MODE"] = "primer_only";
      const resumedSections: Record<string, string> = {};
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "normal turn after spec", systemPrompt: "BASE", systemPromptOptions: { sections: resumedSections } },
        ctx,
      );
      expect(resumedSections["owlgate_guidance_primer"]).toBe("PRIMER:both");
      expect(resumedSections["owlgate_guidance_turn"]).toBeUndefined();

      process.env["STUB_MODE"] = "suppressed_worker";
      const workerSections: Record<string, string> = { owlgate_guidance_primer: "PRIMER:both" };
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "worker prompt", systemPrompt: "BASE", systemPromptOptions: { sections: workerSections } },
        ctx,
      );
      expect(workerSections["owlgate_guidance_primer"]).toBeUndefined();
      expect(workerSections["owlgate_guidance_turn"]).toBeUndefined();
      process.env["STUB_MODE"] = "both";
      const postWorkerSections: Record<string, string> = {};
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "back to normal", systemPrompt: "BASE", systemPromptOptions: { sections: postWorkerSections } },
        ctx,
      );
      expect(postWorkerSections["owlgate_guidance_primer"]).toBe("PRIMER:both");
      expect(postWorkerSections["owlgate_guidance_turn"]).toBe("TURN:both");

      const startupCtx = { cwd: repoDir, sessionManager: { getSessionId: () => "pi-sess-startup-suppressed", getCwd: () => repoDir } };
      process.env["STUB_MODE"] = "suppressed_spec";
      const startupSupSections: Record<string, string> = {};
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "# OwlGate Reviewer", systemPrompt: "BASE", systemPromptOptions: { sections: startupSupSections } },
        startupCtx,
      );
      expect(startupSupSections["owlgate_guidance_primer"]).toBeUndefined();
      expect(startupSupSections["owlgate_guidance_turn"]).toBeUndefined();
      process.env["STUB_MODE"] = "both";
      const startupNextSections: Record<string, string> = {};
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "first normal turn", systemPrompt: "BASE", systemPromptOptions: { sections: startupNextSections } },
        startupCtx,
      );
      expect(startupNextSections["owlgate_guidance_primer"]).toBe("PRIMER:both");
      expect(startupNextSections["owlgate_guidance_turn"]).toBe("TURN:both");

      const callCountBeforeCustom = readFileSync(logFile, "utf8").trim().split("\n").length;
      await handlers.get("before_agent_start")!(
        { messageType: "custom", systemPrompt: "BASE", systemPromptOptions: { sections } },
        ctx,
      );
      expect(readFileSync(logFile, "utf8").trim().split("\n").length).toBe(callCountBeforeCustom);

      handlers.get("session_compact")!({}, ctx);
      process.env["STUB_MODE"] = "suppressed_worker";
      const postCompactSupSections: Record<string, string> = {};
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "suppressed right after compact", systemPrompt: "BASE", systemPromptOptions: { sections: postCompactSupSections } },
        ctx,
      );
      expect(postCompactSupSections["owlgate_guidance_primer"]).toBeUndefined();
      expect(postCompactSupSections["owlgate_guidance_turn"]).toBeUndefined();

      process.env["STUB_MODE"] = "after_compact";
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "after compact", systemPrompt: "BASE", systemPromptOptions: { sections } },
        ctx,
      );
      expect(sections["owlgate_guidance_primer"]).toBe("PRIMER:after_compact");
      expect(sections["owlgate_guidance_turn"]).toBe("TURN:after_compact");
      const loggedCalls = readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; stdin: { source?: string } });
      expect(loggedCalls.some((c) => c.args.includes("session_start") && c.stdin.source === "compact")).toBe(true);

      process.env["STUB_MODE"] = "disabled";
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "now disabled", systemPrompt: "BASE", systemPromptOptions: { sections } },
        ctx,
      );
      expect(sections["owlgate_guidance_primer"]).toBeUndefined();
      expect(sections["owlgate_guidance_turn"]).toBeUndefined();

      process.env["STUB_MODE"] = "legacy";
      const legacyOut = (await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "legacy prompt", systemPrompt: "BASE" },
        ctx,
      )) as { systemPrompt?: string } | undefined;
      expect(legacyOut?.systemPrompt).toContain("BASE");
      expect(legacyOut?.systemPrompt).toContain("PRIMER:legacy");
      expect(legacyOut?.systemPrompt).toContain("TURN:legacy");

      sections["owlgate_guidance_primer"] = "STALE";
      const countBeforeActive = readFileSync(logFile, "utf8").trim().split("\n").length;
      process.env["OWLGATE_ACTIVE"] = "1";
      await handlers.get("before_agent_start")!(
        { messageType: "user", prompt: "inside worker", systemPrompt: "BASE", systemPromptOptions: { sections } },
        ctx,
      );
      expect(sections["owlgate_guidance_primer"]).toBeUndefined();
      expect(readFileSync(logFile, "utf8").trim().split("\n").length).toBe(countBeforeActive);

      handlers.get("session_shutdown")!({}, ctx);
    } finally {
      for (const k of savedKeys) {
        if (prevEnv[k] === undefined) delete process.env[k];
        else process.env[k] = prevEnv[k];
      }
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
