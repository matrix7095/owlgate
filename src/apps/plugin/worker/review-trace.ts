import { open, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RoundRecord } from "../../../ports/store.js";
import type { TraceEvent, TraceResult } from "../review-diagnostics.js";

const MAX_BYTES = 32 * 1024 * 1024, MAX_FILES = 6, MAX_EVENTS = 180;
// Long-lived installations may have thousands of conversation directories.
// Metadata lookups and actual transcript reads have independent budgets.
const MAX_LOOKUPS = 4096, MAX_DISCOVERY_MS = 3000;
const unavailable: TraceResult = { events: [], reason: "unavailable" };
const limit: TraceResult = { events: [], reason: "limit" };
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

type LogRecord = Record<string, unknown>;
const object = (v: unknown): LogRecord =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v as LogRecord : {};
const text = (v: unknown) => typeof v === "string" ? v : "";
const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined;

function messageContent(item: LogRecord): string {
  const content = item["content"];
  return Array.isArray(content) ? content.map((part) => text(object(part)["text"])).join("\n") : text(content);
}

function matchesTask(body: string, r: RoundRecord) {
  const task = body.match(/Your task ID is:\s*([\w-]+)/g);
  return task?.length === 1 && task[0]!.split(/\s+/).at(-1) === r.orcaTaskId &&
    !!r.orcaDispatchId && body.split(/[^\w-]+/).includes(r.orcaDispatchId) &&
    !!r.headSha && body.includes("- case_id: `" + r.caseId + "`\n- round: `" + r.round + "`") &&
    body.includes("- head_sha: `" + r.headSha + "`");
}

// Source-only selection: known tool status lines, never arbitrary prose, paths,
// instructions, commands, system messages or the model's private reasoning.
function statusExcerpt(output: string) {
  return output.match(/^(?:Process exited with code \d{1,3}|Total output lines: \d{1,8}|Wall time: \d{1,6}(?:\.\d{1,4})? seconds)$/m)?.[0];
}

function parseSegment(contents: string, r: RoundRecord, includeExcerpts: boolean): TraceResult | null {
  const codex = r.agent === "codex", start = Date.parse(r.startedAt), end = Date.parse(r.endedAt ?? "");
  const events: TraceEvent[] = [], excerpts: { event: number; text: string }[] = [];
  const calls = new Map<string, number>(), seen = new Map<string, number>(), usage = new Set<string>();
  let matched = false, active = false, toolCount = 0;
  for (const [line] of contents.matchAll(/[^\n]+/g)) {
    if (!line.trim()) continue;
    const row = object(JSON.parse(line));
    const kind = row["type"], p = codex ? object(row["payload"]) : row;
    const time = Date.parse(text(codex ? row["timestamp"] : row["created_at"]));
    const input = codex ? kind === "response_item" && p["type"] === "message" && p["role"] === "user" : kind === "USER_INPUT";
    if (input) {
      active = false;
      if (!codex && row["source"] !== "USER_EXPLICIT") continue;
      if (!matchesTask(messageContent(p).replace(/\r\n/g, "\n"), r)) continue;
      if (matched || !(time >= start && time <= end)) return { events: [], reason: "ambiguous" };
      matched = active = true;
      continue;
    }
    if (codex && (kind === "session_meta" || (kind === "event_msg" && ["task_started", "task_complete", "turn_aborted"].includes(text(p["type"]))))) active = false;
    if (!active || !(time >= start && time <= end) || events.length >= MAX_EVENTS) continue;
    const atMs = time - start;
    const tool = (name: string, args: unknown, id?: string) => {
      const call = ++toolCount;
      if (id) calls.set(id, call);
      const key = args ? JSON.stringify([name, args]) : "";
      const repeatedCall = key ? seen.get(key) : undefined;
      if (key) seen.set(key, call);
      const category = /^(read_file|view_file|read)$/.test(name) ? "read" : /^(run_command|exec_command|shell|shell_command)$/.test(name)
        ? "shell" : /^(grep_search|search|find_by_name)$/.test(name) ? "search" : "other";
      events.push({ kind: "tool", atMs, call, tool: category, ...(repeatedCall ? { repeatedCall } : {}) });
    };
    if (codex && kind === "response_item") {
      const callId = text(p["call_id"]);
      if (p["type"] === "function_call" || p["type"] === "custom_tool_call") {
        tool(text(p["name"]), p["arguments"] ?? p["input"], callId);
      } else if (p["type"] === "function_call_output" || p["type"] === "custom_tool_call_output") {
        const call = calls.get(callId);
        if (!call) continue;
        const out = text(p["output"]);
        events.push({ kind: "result", atMs, call, ...(/output truncated|tokens truncated/i.test(out) ? { truncated: true } : {}) });
        const excerpt = includeExcerpts && statusExcerpt(out);
        if (excerpt && excerpts.length < 5) excerpts.push({ event: events.length, text: excerpt });
      } else if (p["role"] === "assistant" && p["type"] === "message") events.push({ kind: "reply", atMs });
    }
    const agyResponse = !codex && kind === "PLANNER_RESPONSE" && row["source"] === "MODEL";
    if (agyResponse && usage.has(String(count(p["step_index"])))) continue;
    if (agyResponse && Array.isArray(p["tool_calls"])) {
      for (const t of p["tool_calls"]) {
        if (events.length >= MAX_EVENTS) break;
        tool(text(object(t)["name"]), object(t)["args"]);
      }
    }
    if (events.length >= MAX_EVENTS || !(agyResponse || (codex && kind === "token_usage_record"))) continue;
    const id = codex ? text(p["response_id"]) : String(count(p["step_index"]) ?? "");
    if (!id || usage.has(id)) continue;
    usage.add(id);
    const u = codex ? object(p["usage"]) : p;
    const inputTokens = count(u["input_tokens"]), output = count(u["output_tokens"]), cache = count(u[codex ? "cached_input_tokens" : "cache_read_tokens"]);
    if (inputTokens !== undefined && output !== undefined) {
      events.push({ kind: "usage", atMs, input: inputTokens, output, ...(cache !== undefined ? { cacheRead: cache } : {}) });
    }
  }
  return matched && events.length ? { reason: "partial", events, ...(includeExcerpts ? { excerpts } : {}) } : null;
}

async function candidates(home: string, r: RoundRecord) {
  const agy = r.agent === "antigravity", start = Date.parse(r.startedAt);
  const root = agy ? join(home, ".gemini", "antigravity-cli", "brain") : join(home, ".codex", "sessions");
  const files: string[] = [];
  const deadline = Date.now() + MAX_DISCOVERY_MS;
  let lookups = 0;
  async function nearRound(path: string) {
    if (++lookups > MAX_LOOKUPS || Date.now() > deadline) throw new RangeError("lookup limit");
    const meta = await stat(path);
    return Math.abs(meta.birthtimeMs - start) <= 120_000 ||
      Math.abs(meta.mtimeMs - Date.parse(r.endedAt!)) <= 120_000;
  }
  if (await realpath(root) !== root) return [];
  if (agy) {
    const log = (id: string) => join(root, id, ".system_generated", "logs", "transcript_full.jsonl");
    if (r.sessionId) return uuid.test(r.sessionId) ? [log(r.sessionId)] : [];
    for (const dir of await readdir(root, { withFileTypes: true })) {
      if (!dir.isDirectory() || !uuid.test(dir.name)) continue;
      const file = log(dir.name);
      if (await realpath(file).catch(() => null) === file && await nearRound(file)) files.push(file);
      if (files.length > MAX_FILES) break;
    }
  } else {
    for (const offset of [0, -1, 1]) {
      const day = new Date(start + offset * 86400000);
      const folder = join(root, String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0"));
      if (await realpath(folder).catch(() => null) !== folder) continue;
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
        const file = join(folder, entry.name);
        if (r.sessionId ? entry.name.endsWith(r.sessionId + ".jsonl") : await nearRound(file)) files.push(file);
      }
    }
  }
  return files;
}

export async function readReviewTrace(r: RoundRecord, includeExcerpts: boolean, home = homedir()): Promise<TraceResult> {
  if (r.agent !== "codex" && r.agent !== "antigravity") return { reason: "unsupported", events: [] };
  if (!r.endedAt || !r.orcaTaskId || !r.orcaDispatchId || !r.headSha) return unavailable;
  try {
    const files = await candidates(await realpath(home), r);
    if (files.length > MAX_FILES) return limit;
    let remaining = MAX_BYTES, found: TraceResult | null = null;
    for (const path of files) {
      if (await realpath(path) !== path || !(await stat(path)).isFile()) return unavailable;
      const file = await open(path, "r");
      try {
        const s = await file.stat();
        if (!s.isFile() || (remaining -= s.size) < 0) return limit;
        const buffer = Buffer.alloc(s.size);
        const { bytesRead } = await file.read(buffer, 0, s.size, 0);
        if (bytesRead !== s.size) return unavailable;
        const result = parseSegment(buffer.toString("utf8"), r, includeExcerpts);
        if (!result) continue;
        if (found) return { reason: "ambiguous", events: [] };
        found = result;
      } finally { await file.close(); }
    }
    return found ?? unavailable;
  } catch (error) { return error instanceof RangeError ? limit : unavailable; }
}
