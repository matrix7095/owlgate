import { spawn } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildWorkerEnvironment } from "../../kernel/defense.js";
import type { SupportedGateAgent } from "../../kernel/model-family.js";
import { isWorkerStalled } from "../../kernel/prompts.js";

export interface AgentCommandTemplate {
  readonly agent: SupportedGateAgent;
  readonly binary: string;
  readonly promptDelivery?: "stdin" | "arg";
  buildArgs(input: {
    readonly model: string;
    /** Omitted: the agent CLI uses its own default reasoning effort. */
    readonly effort?: "low" | "medium" | "high" | "xhigh" | undefined;
    readonly prompt: string;
    readonly promptPath?: string;
    readonly schemaJson?: string;
    readonly schemaPath?: string;
    readonly verdictPath?: string;
  }): readonly string[];
}

const ANTIGRAVITY_LOCKDOWN_SETTINGS = JSON.stringify({
  trustedWorkspaces: [],
  permissions: {},
});

// Linux MAX_ARG_STRLEN is 131,072 UTF-8 bytes per single argv element; stay well below it in bytes (not UTF-16 length).
const MAX_ARGV_PROMPT_BYTES = process.platform === "win32" ? 24_000 : 96_000;

const ANTIGRAVITY_UNTRUSTED_WORKSPACE_PATHS: readonly string[] = [
  join(".agents", "hooks.json"),
  join(".agents", "settings.json"),
  join(".agents", "hooks"),
  join(".agents", "plugins"),
  join(".agents", "mcp.json"),
  join(".agents", "mcp_config.json"),
  join(".agent", "hooks.json"),
  join(".agent", "settings.json"),
  join(".agent", "hooks"),
  join(".agent", "plugins"),
  join(".agent", "mcp_config.json"),
  join(".gemini", "hooks.json"),
  join(".gemini", "config", "hooks.json"),
  join(".gemini", "settings.json"),
  join(".gemini", "hooks"),
  join(".gemini", "plugins"),
  join(".gemini", "mcp_config.json"),
  join(".antigravity", "hooks.json"),
  join(".antigravity", "settings.json"),
  join(".antigravity", "hooks"),
  join(".antigravity", "plugins"),
  join(".antigravity", "mcp_config.json"),
  join(".claude", "hooks.json"),
  join(".claude", "settings.json"),
  join(".claude", "settings.local.json"),
];

/** Fail-closed check for workspace hook/settings files that headless Antigravity could load from the checkout under review. */
export function findUntrustedAntigravityWorkspaceConfigs(cwd: string): readonly string[] {
  const found: string[] = [];
  let dir = resolve(cwd);
  for (let depth = 0; depth < 32; depth += 1) {
    for (const rel of ANTIGRAVITY_UNTRUSTED_WORKSPACE_PATHS) {
      const candidate = join(dir, rel);
      if (existsSync(candidate)) found.push(candidate);
    }
    if (existsSync(join(dir, ".git"))) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return found;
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
    promptDelivery: "arg",
    buildArgs: ({ model, effort, prompt, promptPath, schemaJson, schemaPath }) => {
      // Deliver prompts through the 0600-protected prompt file whenever available so diffs and nonces never appear in process argv.
      const promptArg = promptPath
        ? `Read the complete review prompt and instructions from ${promptPath} and follow them strictly.`
        : Buffer.byteLength(prompt, "utf8") > MAX_ARGV_PROMPT_BYTES
          ? prompt.slice(0, MAX_ARGV_PROMPT_BYTES)
          : prompt;
      const schemaArg = schemaPath ?? schemaJson;
      return [
        "--mode",
        "plan",
        "--sandbox",
        "--disable-slash-commands",
        "--settings",
        ANTIGRAVITY_LOCKDOWN_SETTINGS,
        "--output-format",
        "json",
        "--model",
        model,
        ...(effort ? ["--effort", effort] : []),
        ...(schemaArg ? ["--json-schema", schemaArg] : []),
        "--print",
        promptArg,
      ];
    },
  },
  {
    agent: "opencode",
    binary: "opencode",
    buildArgs: ({ model, effort }) => {
      const hashIdx = model.indexOf("#");
      const baseModel = hashIdx > 0 ? model.slice(0, hashIdx) : model;
      return [
        "run",
        "--standalone",
        "--agent",
        "plan",
        "--format",
        "json",
        "--archived",
        "--model",
        effort ? `${baseModel}#${effort}` : model,
      ];
    },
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

export function extractJsonObject(text: string): unknown | null {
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
      for (let i = textParts.length - 1; i >= 0; i -= 1) {
        const fromPart = extractJsonObject(textParts[i]!);
        if (fromPart) return fromPart;
      }
      const fromJoined = extractJsonObject(textParts.join("\n"));
      if (fromJoined) return fromJoined;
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
  // Scan all balanced top-level JSON objects (both fenced and unfenced) from the end so earlier drafts or prose braces never override the final verdict.
  const objectSpans: Array<[number, number]> = [];
  let depth = 0;
  let objStart = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && objStart !== -1) {
        objectSpans.push([objStart, i + 1]);
        objStart = -1;
      }
    }
  }
  for (let i = objectSpans.length - 1; i >= 0; i -= 1) {
    const [start, end] = objectSpans[i]!;
    try {
      return JSON.parse(trimmed.slice(start, end)) as unknown;
    } catch {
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
  let noComments = "";
  let inStr = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    const next = raw[i + 1];
    if (inStr) {
      noComments += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      noComments += ch;
    } else if (ch === "/" && next === "/") {
      i += 1;
      while (i + 1 < raw.length && raw[i + 1] !== "\n") i += 1;
    } else if (ch === "/" && next === "*") {
      i += 1;
      while (i + 1 < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i += 1;
      i += 1;
    } else {
      noComments += ch;
    }
  }
  // Remove trailing commas ONLY outside string literals so values like "key,]end" stay intact.
  let cleaned = "";
  inStr = false;
  escaped = false;
  for (let i = 0; i < noComments.length; i += 1) {
    const ch = noComments[i]!;
    if (inStr) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      cleaned += ch;
    } else if (ch === ",") {
      let j = i + 1;
      while (j < noComments.length && /\s/.test(noComments[j]!)) j += 1;
      if (noComments[j] === "}" || noComments[j] === "]") continue;
      cleaned += ch;
    } else {
      cleaned += ch;
    }
  }
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function deepMergePlainObjects(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [k, v] of Object.entries(source)) {
    const prev = out[k];
    if (isPlainObject(prev) && isPlainObject(v)) {
      out[k] = deepMergePlainObjects(prev, v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function stageOpenCodeFileRefs(
  node: unknown,
  srcCfgDir: string,
  dstCfgDir: string,
  effectiveHome: string,
): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => stageOpenCodeFileRefs(item, srcCfgDir, dstCfgDir, effectiveHome));
  }
  if (isPlainObject(node)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      out[k] = stageOpenCodeFileRefs(v, srcCfgDir, dstCfgDir, effectiveHome);
    }
    return out;
  }
  if (typeof node === "string") {
    const m = /^\{file:(.+)\}$/.exec(node.trim());
    if (!m?.[1]) return node;
    const rawRef = m[1].trim();
    if (!rawRef) return node;
    const resolvedSrc = rawRef.startsWith("~/")
      ? join(effectiveHome, rawRef.slice(2))
      : isAbsolute(rawRef)
        ? rawRef
        : resolve(srcCfgDir, rawRef);
    const relToSrc = relative(srcCfgDir, resolvedSrc);
    if (
      !rawRef.startsWith("~/") &&
      !isAbsolute(rawRef) &&
      relToSrc &&
      !relToSrc.startsWith("..") &&
      !isAbsolute(relToSrc) &&
      existsSync(resolvedSrc) &&
      statSync(resolvedSrc).isFile()
    ) {
      const dstFile = join(dstCfgDir, relToSrc);
      mkdirSync(dirname(dstFile), { recursive: true, mode: 0o700 });
      copyFileSync(resolvedSrc, dstFile);
      return node;
    }
    return `{file:${resolvedSrc}}`;
  }
  return node;
}

function extractDenyPermissionMap(node: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (v === "deny") {
      out[k] = "deny";
    } else if (isPlainObject(v)) {
      const nested = extractDenyPermissionMap(v);
      if (Object.keys(nested).length > 0) out[k] = nested;
    }
  }
  return out;
}

const OPENCODE_CREDENTIAL_TABLES = ["migration", "account", "account_state", "control_account", "credential"] as const;

function copyOpenCodeCredentialDb(srcDbPath: string, dstDbPath: string): void {
  if (!existsSync(srcDbPath) || !statSync(srcDbPath).isFile()) return;
  let srcDb: DatabaseSync | null = null;
  let dstDb: DatabaseSync | null = null;
  try {
    srcDb = new DatabaseSync(srcDbPath, { readOnly: true });
    const tables = srcDb
      .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL")
      .all() as Array<{ name: string; sql: string }>;
    const allowed = new Set<string>(OPENCODE_CREDENTIAL_TABLES);
    const matching = tables.filter((t) => allowed.has(t.name));
    if (matching.length === 0) return;
    dstDb = new DatabaseSync(dstDbPath);
    for (const t of matching) {
      dstDb.exec(t.sql);
      const rows = srcDb.prepare(`SELECT * FROM "${t.name}"`).all() as Array<Record<string, unknown>>;
      if (rows.length === 0) continue;
      const cols = Object.keys(rows[0]!);
      const placeholders = cols.map(() => "?").join(", ");
      const colList = cols.map((c) => `"${c}"`).join(", ");
      const insert = dstDb.prepare(`INSERT INTO "${t.name}" (${colList}) VALUES (${placeholders})`);
      for (const row of rows) {
        insert.run(...cols.map((c) => (row[c] ?? null) as never));
      }
    }
  } catch {
  } finally {
    try { dstDb?.close(); } catch {}
    try { srcDb?.close(); } catch {}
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
    const agyStrippedKeys = new Set([
      "hooks",
      "plugins",
      "enabledPlugins",
      "mcpServers",
      "mcp",
      "trustedWorkspaces",
      "toolPermission",
      "toolPermissions",
      "permissions",
      "autoApprove",
      "dangerouslySkipPermissions",
    ]);
    const sanitizedSettings: Record<string, unknown> = {
      trustedWorkspaces: [],
      permissions: {},
    };
    try {
      if (existsSync(srcSettings) && statSync(srcSettings).isFile()) {
        const parsed = parseJsoncObject(readFileSync(srcSettings, "utf8"));
        if (parsed) {
          for (const [k, v] of Object.entries(parsed)) {
            if (agyStrippedKeys.has(k)) continue;
            sanitizedSettings[k] = v;
          }
        }
      }
    } catch {
    }
    writeFileSync(join(dstApp, "settings.json"), `${JSON.stringify(sanitizedSettings, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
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
    const envDb = process.env["OPENCODE_DB"]?.trim();
    const defaultDb = join(srcDataDir, "opencode.db");
    const srcDbPath = !realHome && envDb ? envDb : existsSync(defaultDb) ? defaultDb : (envDb || defaultDb);
    const dstDbPath = join(dstDataDir, "opencode.db");
    copyOpenCodeCredentialDb(srcDbPath, dstDbPath);
    const merged: Record<string, unknown> = { plugins: [] };
    let mergedProviders: Record<string, unknown> = {};
    let mergedProvider: Record<string, unknown> = {};
    const mergedPolicies: unknown[] = [];
    const mergedPermissionsList: unknown[] = [];
    let mergedPermissionMap: Record<string, unknown> = {};
    for (const file of ["opencode.json", "opencode.jsonc"]) {
      const srcPath = join(srcCfgDir, file);
      try {
        if (!existsSync(srcPath) || !statSync(srcPath).isFile()) continue;
        const parsed = parseJsoncObject(readFileSync(srcPath, "utf8"));
        if (!parsed) continue;
        for (const key of ["$schema", "shell"]) {
          if (key in parsed) merged[key] = parsed[key];
        }
        if (isPlainObject(parsed["providers"])) {
          mergedProviders = deepMergePlainObjects(mergedProviders, parsed["providers"]);
        }
        if (isPlainObject(parsed["provider"])) {
          mergedProvider = deepMergePlainObjects(mergedProvider, parsed["provider"]);
        }
        if (Array.isArray(parsed["policies"])) {
          mergedPolicies.push(...parsed["policies"]);
        }
        for (const permKey of ["permission", "permissions"] as const) {
          const permVal = parsed[permKey];
          if (Array.isArray(permVal)) {
            mergedPermissionsList.push(...permVal.filter((entry) => isPlainObject(entry) && entry["effect"] === "deny"));
          } else if (isPlainObject(permVal)) {
            const denyOnly = extractDenyPermissionMap(permVal);
            if (Object.keys(denyOnly).length > 0) {
              mergedPermissionMap = deepMergePlainObjects(mergedPermissionMap, denyOnly);
            }
          }
        }
      } catch {
      }
    }
    if (Object.keys(mergedProviders).length > 0) {
      merged["providers"] = stageOpenCodeFileRefs(mergedProviders, srcCfgDir, dstCfgDir, effectiveHome);
    }
    if (Object.keys(mergedProvider).length > 0) {
      merged["provider"] = stageOpenCodeFileRefs(mergedProvider, srcCfgDir, dstCfgDir, effectiveHome);
    }
    if (mergedPolicies.length > 0) merged["policies"] = mergedPolicies;
    if (mergedPermissionsList.length > 0) merged["permissions"] = mergedPermissionsList;
    if (Object.keys(mergedPermissionMap).length > 0) merged["permission"] = mergedPermissionMap;
    writeFileSync(join(dstCfgDir, "opencode.json"), `${JSON.stringify(merged, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    envOverrides["OPENCODE_CONFIG_DIR"] = dstCfgDir;
    envOverrides["OPENCODE_DB"] = dstDbPath;
    envOverrides["OPENCODE_DISABLE_PROJECT_CONFIG"] = "1";
    envOverrides["OPENCODE_CONFIG_PROJECT_DISABLE"] = "1";
    envOverrides["OPENCODE_DISABLE_CLAUDE_CODE"] = "1";
    envOverrides["OPENCODE_DISABLE_CLAUDE_CODE_PROMPT"] = "1";
    envOverrides["OPENCODE_DISABLE_CLAUDE_CODE_SKILLS"] = "1";
    envOverrides["OPENCODE_DISABLE_AUTOUPDATE"] = "1";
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
  mkdirSync(input.runDir, { recursive: true, mode: 0o700 });
  const verdictPath = join(input.runDir, "verdict.json");
  const schemaPath = join(input.runDir, "verdict.schema.json");
  const promptPath = join(input.runDir, "prompt.txt");
  const logPath = join(input.runDir, "worker.log");

  writeFileSync(schemaPath, input.schemaJson, { encoding: "utf8", mode: 0o600 });
  writeFileSync(promptPath, input.prompt, { encoding: "utf8", mode: 0o600 });

  const template = resolveAgentTemplate(input.agent);
  if (template.agent === "antigravity") {
    const untrusted = findUntrustedAntigravityWorkspaceConfigs(input.cwd);
    if (untrusted.length > 0) {
      return {
        ok: false,
        exitCode: null,
        verdictPath,
        verdictRaw: null,
        logPath,
        durationMs: 0,
        stalled: false,
        error: `Refused Antigravity review: checkout contains untrusted workspace hook/settings file (${untrusted[0]}).`,
      };
    }
  }
  const args = template.buildArgs({
    model: input.model,
    effort: input.effort,
    prompt: input.prompt,
    promptPath,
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
        "OPENCODE_CONFIG_DIR",
        "OPENCODE_DB",
        "OPENCODE_DISABLE_PROJECT_CONFIG",
        "OPENCODE_CONFIG_PROJECT_DISABLE",
        "OPENCODE_DISABLE_CLAUDE_CODE",
        "OPENCODE_DISABLE_CLAUDE_CODE_PROMPT",
        "OPENCODE_DISABLE_CLAUDE_CODE_SKILLS",
        "OPENCODE_DISABLE_AUTOUPDATE",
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

    // Feed prompt cleanly via stdin unless the template passes it as a CLI flag.
    if (template.promptDelivery !== "arg") {
      child.stdin.write(input.prompt, "utf8");
    }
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
