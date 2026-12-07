import { spawn } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { buildWorkerEnvironment } from "../../kernel/defense.js";
import type { SupportedGateAgent } from "../../kernel/model-family.js";
import { isWorkerStalled } from "../../kernel/prompts.js";

export interface AgentCommandTemplate {
  readonly agent: SupportedGateAgent;
  readonly binary: string;
  buildArgs(input: {
    readonly model: string;
    /** Omitted: the agent CLI uses its own default reasoning effort. */
    readonly effort?: "low" | "medium" | "high" | "xhigh" | undefined;
    readonly prompt: string;
    readonly schemaJson?: string;
    readonly schemaPath?: string;
    readonly verdictPath?: string;
  }): readonly string[];
}

export const BUILTIN_AGENT_TEMPLATES: readonly AgentCommandTemplate[] = [
  {
    agent: "claude",
    binary: "claude",
    buildArgs: ({ model, effort, schemaJson }) => [
      "-p",
      "--no-session-persistence",
      "--permission-mode",
      "plan",
      "--output-format",
      "json",
      "--model",
      model,
      ...(effort ? ["--effort", effort] : []),
      ...(schemaJson ? ["--json-schema", schemaJson] : []),
    ],
  },
  {
    agent: "codex",
    binary: "codex",
    buildArgs: ({ model, effort, verdictPath }) => [
      "exec",
      "--sandbox",
      "read-only",
      "--skip-git-repo-check",
      "--model",
      model,
      ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : []),
      ...(verdictPath ? ["-o", verdictPath] : []),
      "-",
    ],
  },
  {
    agent: "antigravity",
    binary: "agy",
    buildArgs: ({ model, effort, schemaJson }) => [
      "--mode",
      "plan",
      "--disable-slash-commands",
      "--output-format",
      "json",
      "--model",
      model,
      ...(effort ? ["--effort", effort] : []),
      ...(schemaJson ? ["--json-schema", schemaJson] : []),
      "-p",
      "-",
    ],
  },
  {
    agent: "opencode",
    binary: "opencode",
    buildArgs: ({ model, effort }) => [
      "run",
      "--standalone",
      "--agent",
      "plan",
      "--format",
      "json",
      "--archived",
      "--model",
      effort && !model.includes("#") ? `${model}#${effort}` : model,
    ],
  },
];

export function resolveAgentTemplate(agent: string): AgentCommandTemplate {
  const found = BUILTIN_AGENT_TEMPLATES.find((t) => t.agent === agent);
  if (!found) {
    throw new Error(
      `Unsupported agent CLI "${agent}"; built-in templates: ${BUILTIN_AGENT_TEMPLATES.map((t) => t.agent).join(", ")}.`,
    );
  }
  return found;
}

export interface DispatchWorkerInput {
  readonly agent: string;
  readonly model: string;
  readonly effort?: "low" | "medium" | "high" | "xhigh" | undefined;
  readonly prompt: string;
  readonly schemaJson: string;
  readonly cwd: string;
  readonly runId: string;
  readonly runDir: string;
  readonly nonce: string;
  readonly staleTimeoutMs: number;
  readonly hardTimeoutMs?: number;
  readonly allowedEnvKeys?: readonly string[];
}

export interface DispatchWorkerResult {
  readonly ok: boolean;
  readonly exitCode: number | null;
  readonly verdictPath: string;
  readonly verdictRaw: unknown | null;
  readonly logPath: string;
  readonly durationMs: number;
  readonly stalled: boolean;
  readonly error?: string;
  /** Total tokens the agent CLI reported for this attempt, when it reports usage. */
  readonly tokens?: number;
}

function sumUsageObject(usage: Record<string, unknown>): number {
  const directTotal = usage["total_tokens"] ?? usage["totalTokens"];
  if (typeof directTotal === "number" && directTotal > 0) return directTotal;
  const keys = [
    "input_tokens",
    "output_tokens",
    "cache_creation_input_tokens",
    "cache_read_input_tokens",
    "inputTokens",
    "outputTokens",
    "input",
    "output",
    "reasoning",
  ];
  let total = keys.reduce((sum, k) => sum + (typeof usage[k] === "number" ? (usage[k] as number) : 0), 0);
  const cache = usage["cache"];
  if (cache && typeof cache === "object") {
    const c = cache as Record<string, unknown>;
    if (typeof c["read"] === "number") total += c["read"];
    if (typeof c["write"] === "number") total += c["write"];
  }
  return total;
}

/** Best-effort token total: Claude/Antigravity JSON `usage`, OpenCode NDJSON `part.tokens`, or Codex "tokens used N". */
export function parseTokenUsage(stdout: string, stderr: string): number | null {
  try {
    const parsed = JSON.parse(stdout.trim()) as { usage?: Record<string, unknown> };
    if (parsed?.usage && typeof parsed.usage === "object") {
      const total = sumUsageObject(parsed.usage);
      if (total > 0) return total;
    }
  } catch {}
  let ndjsonTotal = 0;
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const obj = JSON.parse(trimmed) as { usage?: Record<string, unknown>; part?: { tokens?: Record<string, unknown> } };
      if (obj?.usage && typeof obj.usage === "object") ndjsonTotal += sumUsageObject(obj.usage);
      else if (obj?.part?.tokens && typeof obj.part.tokens === "object") ndjsonTotal += sumUsageObject(obj.part.tokens);
    } catch {}
  }
  if (ndjsonTotal > 0) return ndjsonTotal;
  const m = /tokens used[:\s]*([\d,]+)/i.exec(`${stderr}\n${stdout}`);
  const n = m ? Number(m[1]!.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

const DEFAULT_WORKER_ENV_KEYS: readonly string[] = [
  "HOME",
  "USER",
  "SHELL",
  "TMPDIR",
  "TEMP",
  "TMP",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "XDG_DATA_HOME",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "https_proxy",
  "http_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "ANTHROPIC_BASE_URL",
  "OPENAI_BASE_URL",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "ComSpec",
  "SYSTEMROOT",
  "SystemRoot",
  "PATHEXT",
];

function extractJsonObject(text: string): unknown | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      if ("structured_output" in parsed && parsed["structured_output"] && typeof parsed["structured_output"] === "object") {
        return parsed["structured_output"];
      }
      if ("result" in parsed && typeof parsed["result"] === "string") {
        const inner = extractJsonObject(parsed["result"]);
        if (inner) return inner;
      }
      if ("response" in parsed && typeof parsed["response"] === "string") {
        const inner = extractJsonObject(parsed["response"]);
        if (inner) return inner;
        if (parsed["status"] === "ERROR") return null;
      }
      return parsed;
    }
  } catch {
  }
  if (trimmed.includes("\n")) {
    const textParts: string[] = [];
    const parsedLines: Record<string, unknown>[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      const t = line.trim();
      if (!t.startsWith("{")) continue;
      try {
        const obj = JSON.parse(t) as Record<string, unknown>;
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          parsedLines.push(obj);
          const part = obj["part"] as { text?: unknown } | undefined;
          if (obj["type"] === "text" && typeof part?.text === "string") textParts.push(part.text);
        }
      } catch {}
    }
    if (textParts.length > 0) {
      const fromText = extractJsonObject(textParts.join("\n"));
      if (fromText) return fromText;
    }
    for (let i = parsedLines.length - 1; i >= 0; i -= 1) {
      const obj = parsedLines[i]!;
      if (obj["structured_output"] && typeof obj["structured_output"] === "object") return obj["structured_output"];
      if (typeof obj["result"] === "string") {
        const inner = extractJsonObject(obj["result"]);
        if (inner) return inner;
      }
      if (typeof obj["response"] === "string") {
        const inner = extractJsonObject(obj["response"]);
        if (inner) return inner;
      }
    }
  }
  const fenced = /```json\s*([\s\S]*?)\s*```/i.exec(trimmed);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1]) as unknown;
    } catch {
      return null;
    }
  }
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first !== -1 && last > first) {
    try {
      return JSON.parse(trimmed.slice(first, last + 1)) as unknown;
    } catch {
      return null;
    }
  }
  return null;
}

export interface IsolatedWorkerHome {
  readonly homeDir: string;
  readonly envOverrides: Readonly<Record<string, string>>;
  cleanup(): void;
}

function copyIfFile(src: string, dst: string): void {
  try {
    if (existsSync(src) && statSync(src).isFile()) {
      copyFileSync(src, dst);
    }
  } catch {
  }
}

// Link mutable credential files so both in-place writes and atomic rename replacements persist back to host storage.
function linkMutableAuthFile(src: string, dst: string, writeBacks: Array<() => void>): void {
  try {
    if (!existsSync(src) || !statSync(src).isFile()) return;
    const before = Buffer.from(readFileSync(src));
    let linked = false;
    try {
      symlinkSync(src, dst, "file");
      linked = true;
    } catch {
      copyFileSync(src, dst);
    }
    writeBacks.push(() => {
      try {
        if (!existsSync(dst)) return;
        if (linked) {
          try {
            if (lstatSync(dst).isSymbolicLink()) return;
          } catch {
          }
        }
        const after = Buffer.from(readFileSync(dst));
        if (Buffer.compare(after, before) !== 0) {
          // Compare-and-swap against current host file so cleanup never clobbers a concurrent host update.
          const currentHost = existsSync(src) ? Buffer.from(readFileSync(src)) : null;
          if (currentHost && Buffer.compare(currentHost, before) === 0) {
            writeFileSync(src, after);
          }
        }
      } catch {
      }
    });
  } catch {
  }
}

function parseJsoncObject(raw: string): Record<string, unknown> | null {
  let out = "";
  let inStr = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    const next = raw[i + 1];
    if (inStr) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
    } else if (ch === "/" && next === "/") {
      i += 1;
      while (i + 1 < raw.length && raw[i + 1] !== "\n") i += 1;
    } else if (ch === "/" && next === "*") {
      i += 1;
      while (i + 1 < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i += 1;
      i += 1;
    } else {
      out += ch;
    }
  }
  const cleaned = out.replace(/,\s*([}\]])/g, "$1");
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// Isolate worker HOME so headless reviewers keep auth/model config without loading personal AGENTS.md, CLAUDE.md, skills, hooks, or memory.
export function prepareIsolatedWorkerHome(
  runDir: string,
  agent: string,
  realHome?: string,
): IsolatedWorkerHome {
  const effectiveHome = realHome ?? process.env["HOME"] ?? process.env["USERPROFILE"] ?? homedir();
  const homeDir = join(runDir, "worker-home");
  const xdgConfig = join(homeDir, ".config");
  const xdgCache = join(homeDir, ".cache");
  const xdgState = join(homeDir, ".local", "state");
  const xdgData = join(homeDir, ".local", "share");
  mkdirSync(xdgConfig, { recursive: true, mode: 0o700 });
  mkdirSync(xdgCache, { recursive: true, mode: 0o700 });
  mkdirSync(xdgState, { recursive: true, mode: 0o700 });
  mkdirSync(xdgData, { recursive: true, mode: 0o700 });
  const writeBacks: Array<() => void> = [];

  const envOverrides: Record<string, string> = {
    HOME: homeDir,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_CACHE_HOME: xdgCache,
    XDG_STATE_HOME: xdgState,
    XDG_DATA_HOME: xdgData,
  };
  if (process.platform === "win32") {
    envOverrides["USERPROFILE"] = homeDir;
  }

  if (agent === "codex") {
    const srcCodex = realHome ? join(effectiveHome, ".codex") : (process.env["CODEX_HOME"] ?? join(effectiveHome, ".codex"));
    const dstCodex = join(homeDir, ".codex");
    mkdirSync(dstCodex, { recursive: true, mode: 0o700 });
    linkMutableAuthFile(join(srcCodex, "auth.json"), join(dstCodex, "auth.json"), writeBacks);
    for (const file of ["config.toml", "models_cache.json", "version.json"]) {
      copyIfFile(join(srcCodex, file), join(dstCodex, file));
    }
    envOverrides["CODEX_HOME"] = dstCodex;
  } else if (agent === "claude") {
    const srcClaude = realHome ? join(effectiveHome, ".claude") : (process.env["CLAUDE_CONFIG_DIR"] ?? join(effectiveHome, ".claude"));
    const dstClaude = join(homeDir, ".claude");
    mkdirSync(dstClaude, { recursive: true, mode: 0o700 });
    copyIfFile(join(effectiveHome, ".claude.json"), join(homeDir, ".claude.json"));
    linkMutableAuthFile(join(srcClaude, ".credentials.json"), join(dstClaude, ".credentials.json"), writeBacks);
    const srcSettings = join(srcClaude, "settings.json");
    try {
      if (existsSync(srcSettings) && statSync(srcSettings).isFile()) {
        const parsed = JSON.parse(readFileSync(srcSettings, "utf8")) as Record<string, unknown>;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const stripped: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (k === "hooks" || k === "enabledPlugins" || k === "extraKnownMarketplaces" || k === "statusLine") {
              continue;
            }
            stripped[k] = v;
          }
          writeFileSync(join(dstClaude, "settings.json"), `${JSON.stringify(stripped, null, 2)}\n`, {
            encoding: "utf8",
            mode: 0o600,
          });
        }
      }
    } catch {
    }
    envOverrides["CLAUDE_CONFIG_DIR"] = dstClaude;
  } else if (agent === "antigravity") {
    const srcGemini = join(effectiveHome, ".gemini");
    const srcApp = realHome
      ? join(srcGemini, "antigravity-cli")
      : (process.env["ANTIGRAVITY_APP_DATA_DIR"] ?? join(srcGemini, "antigravity-cli"));
    const dstGemini = join(homeDir, ".gemini");
    const dstApp = join(dstGemini, "antigravity-cli");
    const dstCfg = join(dstGemini, "config");
    mkdirSync(dstApp, { recursive: true, mode: 0o700 });
    mkdirSync(dstCfg, { recursive: true, mode: 0o700 });
    linkMutableAuthFile(join(srcApp, "antigravity-oauth-token"), join(dstApp, "antigravity-oauth-token"), writeBacks);
    for (const file of ["installation_id", "jetski_state.pbtxt"]) {
      copyIfFile(join(srcApp, file), join(dstApp, file));
    }
    copyIfFile(join(srcGemini, "config", "config.json"), join(dstCfg, "config.json"));
    const srcSettings = join(srcApp, "settings.json");
    try {
      if (existsSync(srcSettings) && statSync(srcSettings).isFile()) {
        const parsed = parseJsoncObject(readFileSync(srcSettings, "utf8"));
        if (parsed) {
          const stripped: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (k === "hooks" || k === "plugins" || k === "enabledPlugins" || k === "mcpServers" || k === "mcp") {
              continue;
            }
            stripped[k] = v;
          }
          writeFileSync(join(dstApp, "settings.json"), `${JSON.stringify(stripped, null, 2)}\n`, {
            encoding: "utf8",
            mode: 0o600,
          });
        }
      }
    } catch {
    }
    envOverrides["ANTIGRAVITY_APP_DATA_DIR"] = dstApp;
  } else if (agent === "opencode") {
    const srcCfgDir = realHome
      ? join(effectiveHome, ".config", "opencode")
      : join(process.env["XDG_CONFIG_HOME"] ?? join(effectiveHome, ".config"), "opencode");
    const srcDataDir = realHome
      ? join(effectiveHome, ".local", "share", "opencode")
      : join(process.env["XDG_DATA_HOME"] ?? join(effectiveHome, ".local", "share"), "opencode");
    const dstCfgDir = join(xdgConfig, "opencode");
    const dstDataDir = join(xdgData, "opencode");
    mkdirSync(dstCfgDir, { recursive: true, mode: 0o700 });
    mkdirSync(dstDataDir, { recursive: true, mode: 0o700 });
    linkMutableAuthFile(join(srcDataDir, "auth.json"), join(dstDataDir, "auth.json"), writeBacks);
    const merged: Record<string, unknown> = {};
    const mergedProviders: Record<string, unknown> = {};
    const mergedProvider: Record<string, unknown> = {};
    for (const file of ["opencode.json", "opencode.jsonc"]) {
      const srcPath = join(srcCfgDir, file);
      try {
        if (!existsSync(srcPath) || !statSync(srcPath).isFile()) continue;
        const parsed = parseJsoncObject(readFileSync(srcPath, "utf8"));
        if (!parsed) continue;
        for (const key of ["$schema", "shell"]) {
          if (key in parsed) merged[key] = parsed[key];
        }
        if (parsed["providers"] && typeof parsed["providers"] === "object" && !Array.isArray(parsed["providers"])) {
          Object.assign(mergedProviders, parsed["providers"]);
        }
        if (parsed["provider"] && typeof parsed["provider"] === "object" && !Array.isArray(parsed["provider"])) {
          Object.assign(mergedProvider, parsed["provider"]);
        }
      } catch {
      }
    }
    if (Object.keys(mergedProviders).length > 0) merged["providers"] = mergedProviders;
    if (Object.keys(mergedProvider).length > 0) merged["provider"] = mergedProvider;
    if (Object.keys(merged).length > 0) {
      writeFileSync(join(dstCfgDir, "opencode.json"), `${JSON.stringify(merged, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
    }
  }

  return {
    homeDir,
    envOverrides,
    cleanup: () => {
      for (const wb of writeBacks) wb();
      try {
        rmSync(homeDir, { recursive: true, force: true });
      } catch {
      }
    },
  };
}

export async function dispatchWorkerProcess(
  input: DispatchWorkerInput,
): Promise<DispatchWorkerResult> {
  mkdirSync(input.runDir, { recursive: true });
  const verdictPath = join(input.runDir, "verdict.json");
  const schemaPath = join(input.runDir, "verdict.schema.json");
  const promptPath = join(input.runDir, "prompt.txt");
  const logPath = join(input.runDir, "worker.log");

  writeFileSync(schemaPath, input.schemaJson, "utf8");
  writeFileSync(promptPath, input.prompt, "utf8");

  const template = resolveAgentTemplate(input.agent);
  const args = template.buildArgs({
    model: input.model,
    effort: input.effort,
    prompt: input.prompt,
    schemaJson: input.schemaJson,
    schemaPath,
    verdictPath,
  });

  const isolatedHome = prepareIsolatedWorkerHome(input.runDir, input.agent);
  // INV-19: strip all attestation keys & forge tokens unconditionally, and isolate HOME from personal agent rules.
  const workerEnv = buildWorkerEnvironment(
    { ...process.env, ...isolatedHome.envOverrides },
    {
      runId: input.runId,
      runDir: input.runDir,
      nonce: input.nonce,
      allowedKeys: [
        ...DEFAULT_WORKER_ENV_KEYS,
        "CODEX_HOME",
        "CLAUDE_CONFIG_DIR",
        "ANTIGRAVITY_APP_DATA_DIR",
        ...(input.allowedEnvKeys ?? []),
      ],
    },
  );

  const startedAt = Date.now();
  let lastSideEffectAt = startedAt;
  let lastVerdictMtime = existsSync(verdictPath) ? statSync(verdictPath).mtimeMs : 0;

  return new Promise<DispatchWorkerResult>((resolveRaw) => {
    let usageTokens: number | null = null;
    const resolvePromise = (r: DispatchWorkerResult): void => resolveRaw(usageTokens === null ? r : { ...r, tokens: usageTokens });
    let child;
    try {
      child = spawn(template.binary, [...args], {
        cwd: input.cwd,
        env: workerEnv,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (err) {
      isolatedHome.cleanup();
      resolvePromise({
        ok: false,
        exitCode: null,
        verdictPath,
        verdictRaw: null,
        logPath,
        durationMs: Date.now() - startedAt,
        stalled: false,
        error: String(err),
      });
      return;
    }

    let stdoutBuf = "";
    let stderrBuf = "";
    let stalled = false;
    let settled = false;

    const finish = (exitCode: number | null, errMsg?: string): void => {
      if (settled) return;
      settled = true;
      clearInterval(stallTimer);
      clearTimeout(hardTimer);
      isolatedHome.cleanup();
      const durationMs = Date.now() - startedAt;
      usageTokens = parseTokenUsage(stdoutBuf, stderrBuf);
      writeFileSync(logPath, `${stdoutBuf}\n${stderrBuf}`, "utf8");

      if (errMsg) {
        resolvePromise({
          ok: false,
          exitCode,
          verdictPath,
          verdictRaw: null,
          logPath,
          durationMs,
          stalled,
          error: errMsg,
        });
        return;
      }

      if (existsSync(verdictPath)) {
        const rawText = readFileSync(verdictPath, "utf8");
        const parsed = extractJsonObject(rawText);
        if (parsed !== null) {
          writeFileSync(verdictPath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
          resolvePromise({
            ok: true,
            exitCode,
            verdictPath,
            verdictRaw: parsed,
            logPath,
            durationMs,
            stalled: false,
          });
          return;
        }
      }

      const extracted = extractJsonObject(stdoutBuf);
      if (extracted !== null) {
        writeFileSync(verdictPath, `${JSON.stringify(extracted, null, 2)}\n`, "utf8");
        resolvePromise({
          ok: true,
          exitCode,
          verdictPath,
          verdictRaw: extracted,
          logPath,
          durationMs,
          stalled: false,
        });
        return;
      }

      resolvePromise({
        ok: false,
        exitCode,
        verdictPath,
        verdictRaw: null,
        logPath,
        durationMs,
        stalled: false,
        error: `Worker exited (${String(exitCode)}) without producing valid verdict JSON.`,
      });
    };

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      lastSideEffectAt = Date.now();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString("utf8");
      lastSideEffectAt = Date.now();
    });

    child.on("error", (err) => finish(null, String(err)));
    child.on("close", (code) => {
      if (stalled) {
        finish(code, `Worker stalled past ${Math.round(input.staleTimeoutMs / 1000)}s without side effects.`);
        return;
      }
      finish(code);
    });

    // Feed prompt cleanly via stdin to avoid argv length/escaping limits.
    child.stdin.write(input.prompt, "utf8");
    child.stdin.end();

    const stallTimer = setInterval(() => {
      if (existsSync(verdictPath)) {
        const mt = statSync(verdictPath).mtimeMs;
        if (mt > lastVerdictMtime) {
          lastVerdictMtime = mt;
          lastSideEffectAt = Date.now();
        }
      }
      const now = Date.now();
      if (
        isWorkerStalled({
          elapsedMs: now - startedAt,
          staleTimeoutMs: input.staleTimeoutMs,
          msSinceLastSideEffect: now - lastSideEffectAt,
        })
      ) {
        stalled = true;
        child.kill("SIGTERM");
      }
    }, 5_000);
    stallTimer.unref();

    const hardLimit = input.hardTimeoutMs ?? Math.max(input.staleTimeoutMs * 2, 120_000);
    const hardTimer = setTimeout(() => {
      stalled = true;
      child.kill("SIGKILL");
      finish(null, `Worker exceeded hard timeout (${Math.round(hardLimit / 1000)}s).`);
    }, hardLimit);
    hardTimer.unref();
  });
}
