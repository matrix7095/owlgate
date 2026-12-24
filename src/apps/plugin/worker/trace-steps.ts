import type { RoundRecord } from "../../../ports/store.js";
import type { TraceEvent, TraceResult } from "../review-diagnostics.js";

const MAX_EVENTS = 180, MAX_EXCERPTS = 5;
type Fields = Record<string, unknown>;
type Fact =
  | { readonly kind: "tool"; readonly name: string; readonly args: unknown; readonly id?: string }
  | { readonly kind: "result"; readonly id: string; readonly text: string }
  | { readonly kind: "reply" }
  | { readonly kind: "usage"; readonly input: number | undefined; readonly output: number | undefined; readonly cacheRead: number | undefined };
/** One line of a transcript. `task` is what a person asked; it is null when something else spoke in that role. */
interface Step { readonly at: number; readonly task?: string | null; readonly endsTurn?: boolean; /** An agent can write the same step twice. */ readonly id?: string; readonly facts: readonly Fact[] }

const object = (value: unknown): Fields => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {});
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const count = (value: unknown): number | undefined => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined);
const messageOf = ({ content }: { readonly content?: unknown }): string => (Array.isArray(content) ? content.map((part) => text(object(part)["text"])).join("\n") : text(content)).replace(/\r\n/g, "\n");
const usageOf = (raw: Fields, cacheKey: string): Fact => ({ kind: "usage", input: count(raw["input_tokens"]), output: count(raw["output_tokens"]), cacheRead: count(raw[cacheKey]) });

const CODEX_TURN_ENDS = ["task_started", "task_complete", "turn_aborted"];
function readCodex(row: Fields): Step {
  const at = Date.parse(text(row["timestamp"])), item = object(row["payload"]), type = text(item["type"]), id = text(item["call_id"]);
  switch (row["type"]) {
    case "session_meta": return { at, endsTurn: true, facts: [] };
    case "event_msg": return { at, endsTurn: CODEX_TURN_ENDS.includes(type), facts: [] };
    case "token_usage_record": {
      const response = text(item["response_id"]);
      return { at, id: response, facts: response ? [usageOf(object(item["usage"]), "cached_input_tokens")] : [] };
    }
    case "response_item":
      if (type === "function_call" || type === "custom_tool_call") return { at, facts: [{ kind: "tool", name: text(item["name"]), args: item["arguments"] ?? item["input"], id }] };
      if (type === "function_call_output" || type === "custom_tool_call_output") return { at, facts: [{ kind: "result", id, text: text(item["output"]) }] };
      if (type === "message" && item["role"] === "user") return { at, task: messageOf(item), facts: [] };
      return { at, facts: type === "message" && item["role"] === "assistant" ? [{ kind: "reply" }] : [] };
    default: return { at, facts: [] };
  }
}
function readAntigravity(row: Fields): Step {
  const at = Date.parse(text(row["created_at"])), { type, source, tool_calls: calls } = row as { readonly type?: unknown; readonly source?: unknown; readonly tool_calls?: unknown };
  if (type === "USER_INPUT") return { at, task: source === "USER_EXPLICIT" ? messageOf(row) : null, facts: [] };
  if (type !== "PLANNER_RESPONSE" || source !== "MODEL") return { at, facts: [] };
  const id = String(count(row["step_index"]) ?? ""), tools = (Array.isArray(calls) ? calls : []).map((call): Fact => ({ kind: "tool", name: text(object(call)["name"]), args: object(call)["args"] }));
  return { at, id, facts: [...tools, ...(id ? [usageOf(row, "cache_read_tokens")] : [])] };
}

/** The prompt of a review names its task, dispatch, case, round and commit. All of them have to match. */
function isTaskOf(prompt: string, { orcaTaskId, orcaDispatchId, headSha, caseId, round }: RoundRecord): boolean {
  const tasks = prompt.match(/Your task ID is:\s*([\w-]+)/g) ?? [];
  return tasks.length === 1 && tasks[0]!.split(/\s+/).at(-1) === orcaTaskId && Boolean(orcaDispatchId) && prompt.split(/[^\w-]+/).includes(orcaDispatchId!) &&
    Boolean(headSha) && prompt.includes(`- case_id: \`${caseId}\`\n- round: \`${round}\``) && prompt.includes(`- head_sha: \`${headSha}\``);
}

const TOOLS: ReadonlyArray<readonly [NonNullable<TraceEvent["tool"]>, RegExp]> = [
  ["read", /^(read_file|view_file|read)$/], ["shell", /^(run_command|exec_command|shell|shell_command)$/], ["search", /^(grep_search|search|find_by_name)$/],
];
/** Only the known status lines of a tool may be shown: never prose, paths, commands, instructions or the reasoning of the model. */
const STATUS_LINE = /^(?:Process exited with code \d{1,3}|Total output lines: \d{1,8}|Wall time: \d{1,6}(?:\.\d{1,4})? seconds)$/m;

/** Collects what the panel may show of one review. */
class TraceLog {
  readonly events: TraceEvent[] = [];
  readonly excerpts: Array<{ readonly event: number; readonly text: string }> = [];
  private readonly calls = new Map<string, number>();
  private readonly lastSame = new Map<string, number>();
  private readonly seen = new Set<string>();
  private toolCount = 0;

  add({ id, facts }: Step, atMs: number): void {
    if (id && this.seen.has(id)) return;
    if (id) this.seen.add(id);
    for (const fact of facts) {
      if (this.events.length >= MAX_EVENTS) return;
      const event = this.describe(fact);
      if (event) this.events.push({ kind: fact.kind, atMs, ...event });
      const excerpt = event && fact.kind === "result" ? STATUS_LINE.exec(fact.text)?.[0] : undefined;
      if (excerpt && this.excerpts.length < MAX_EXCERPTS) this.excerpts.push({ event: this.events.length, text: excerpt });
    }
  }
  private describe(fact: Fact): Omit<TraceEvent, "kind" | "atMs"> | null {
    if (fact.kind === "tool") return this.describeTool(fact);
    if (fact.kind === "result") {
      const call = this.calls.get(fact.id);
      return call ? { call, ...(/output truncated|tokens truncated/i.test(fact.text) ? { truncated: true } : {}) } : null;
    }
    if (fact.kind === "reply") return {};
    const { input, output, cacheRead } = fact;
    return input === undefined || output === undefined ? null : { input, output, ...(cacheRead === undefined ? {} : { cacheRead }) };
  }
  private describeTool({ name, args, id }: Extract<Fact, { kind: "tool" }>): Omit<TraceEvent, "kind" | "atMs"> {
    const call = ++this.toolCount, key = args ? JSON.stringify([name, args]) : "", repeatedCall = this.lastSame.get(key);
    if (id) this.calls.set(id, call);
    if (key) this.lastSame.set(key, call);
    return { call, tool: TOOLS.find(([, names]) => names.test(name))?.[0] ?? "other", ...(repeatedCall ? { repeatedCall } : {}) };
  }
}

/** Finds the review in a transcript. Null when it is not there; a line that is not JSON fails. */
export function readTranscript(contents: string, round: RoundRecord, includeExcerpts: boolean): TraceResult | null {
  const read = round.agent === "codex" ? readCodex : readAntigravity, start = Date.parse(round.startedAt), end = Date.parse(round.endedAt ?? ""), log = new TraceLog();
  let isFound = false, isActive = false;
  for (const line of contents.split("\n")) {
    if (!line.trim()) continue;
    const step = read(object(JSON.parse(line))), isInTime = step.at >= start && step.at <= end;
    if (step.task !== undefined) {
      isActive = step.task !== null && isTaskOf(step.task, round);
      if (isActive && (isFound || !isInTime)) return { events: [], reason: "ambiguous" };
      isFound ||= isActive;
    } else if (step.endsTurn) isActive = false;
    else if (isActive && isInTime) log.add(step, step.at - start);
  }
  return isFound && log.events.length > 0 ? { reason: "partial", events: log.events, ...(includeExcerpts ? { excerpts: log.excerpts } : {}) } : null;
}
