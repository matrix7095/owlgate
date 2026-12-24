import { open, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RoundRecord } from "../../../ports/store.js";
import type { TraceResult } from "../review-diagnostics.js";
import { readTranscript } from "./trace-steps.js";

const MAX_BYTES = 32 * 1024 * 1024, MAX_FILES = 6;
/** An old installation can have thousands of conversations, so the search has limits of its own. */
const MAX_LOOKUPS = 4096, MAX_SEARCH_MS = 3000, NEAR_MS = 120_000, DAY_MS = 86_400_000;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const nothing = (reason: TraceResult["reason"]): TraceResult => ({ events: [], reason });
class LimitReached extends Error {}

/** Shows what the reviewer did in a round, from the transcript that its agent wrote on this machine. */
export async function readReviewTrace(round: RoundRecord, includeExcerpts: boolean, home = homedir()): Promise<TraceResult> {
  const { agent, endedAt, orcaTaskId, orcaDispatchId, headSha } = round;
  if (agent !== "codex" && agent !== "antigravity") return nothing("unsupported");
  if (!endedAt || !orcaTaskId || !orcaDispatchId || !headSha) return nothing("unavailable");
  try {
    const search = new TranscriptSearch(round), files = await (agent === "codex" ? search.codex(await realpath(home)) : search.antigravity(await realpath(home)));
    if (files.length > MAX_FILES) return nothing("limit");
    let bytesLeft = MAX_BYTES, found: TraceResult | null = null;
    for (const path of files) {
      const contents = await readWhole(path, bytesLeft);
      if (contents === null) return nothing("unavailable");
      bytesLeft -= contents.length;
      const trace = readTranscript(contents.toString("utf8"), round, includeExcerpts);
      if (trace && found) return nothing("ambiguous");
      found ??= trace;
    }
    return found ?? nothing("unavailable");
  } catch (err) { return nothing(err instanceof LimitReached ? "limit" : "unavailable"); }
}

/** Null when it is not a plain file at this very place, or changes while it is read. */
async function readWhole(path: string, maxBytes: number): Promise<Buffer | null> {
  if ((await realpath(path)) !== path || !(await stat(path)).isFile()) return null;
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    if (size > maxBytes) throw new LimitReached();
    const contents = Buffer.alloc(size), { bytesRead } = await file.read(contents, 0, size, 0);
    return bytesRead === size ? contents : null;
  } finally { await file.close(); }
}

/** Finds the transcripts that can belong to a round. A link is never followed, because it can lead out of the folder of the agent. */
class TranscriptSearch {
  private readonly deadline = Date.now() + MAX_SEARCH_MS;
  private lookups = 0;
  constructor(private readonly round: RoundRecord) {}

  /** One folder for each conversation. */
  async antigravity(home: string): Promise<readonly string[]> {
    const root = join(home, ".gemini", "antigravity-cli", "brain"), { sessionId } = this.round, files: string[] = [], logOf = (id: string) => join(root, id, ".system_generated", "logs", "transcript_full.jsonl");
    if (!(await isRealPath(root))) return [];
    if (sessionId) return UUID.test(sessionId) ? [logOf(sessionId)] : [];
    for (const entry of await readdir(root, { withFileTypes: true })) {
      const file = logOf(entry.name);
      if (entry.isDirectory() && UUID.test(entry.name) && (await isRealPath(file)) && (await this.isNear(file))) files.push(file);
      if (files.length > MAX_FILES) break;
    }
    return files;
  }
  /** One folder for each day, in local time. */
  async codex(home: string): Promise<readonly string[]> {
    const root = join(home, ".codex", "sessions"), { sessionId, startedAt } = this.round, files: string[] = [];
    if (!(await isRealPath(root))) return [];
    for (const offset of [0, -1, 1]) {
      const day = new Date(Date.parse(startedAt) + offset * DAY_MS), folder = join(root, String(day.getFullYear()), twoDigits(day.getMonth() + 1), twoDigits(day.getDate()));
      if (!(await isRealPath(folder))) continue;
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        const file = join(folder, entry.name);
        if (entry.isFile() && entry.name.endsWith(".jsonl") && (sessionId ? entry.name.endsWith(`${sessionId}.jsonl`) : await this.isNear(file))) files.push(file);
      }
    }
    return files;
  }

  /** Whether the file was made or last written at the time of the round. */
  private async isNear(path: string): Promise<boolean> {
    if (++this.lookups > MAX_LOOKUPS || Date.now() > this.deadline) throw new LimitReached();
    const { birthtimeMs, mtimeMs } = await stat(path), { startedAt, endedAt } = this.round;
    return Math.abs(birthtimeMs - Date.parse(startedAt)) <= NEAR_MS || Math.abs(mtimeMs - Date.parse(endedAt ?? "")) <= NEAR_MS;
  }
}
const isRealPath = async (path: string): Promise<boolean> => (await realpath(path).catch(() => null)) === path;
const twoDigits = (value: number): string => String(value).padStart(2, "0");
