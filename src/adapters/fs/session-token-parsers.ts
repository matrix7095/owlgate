import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { normalizeWorktreePath } from "./path.js";

const CODEX_TAIL_BYTES = 131_072;
export const canonicalSessionCwd = (raw: string): string => {
  const norm = normalizeWorktreePath(raw);
  return /^[A-Za-z]:(\/|$)/.test(norm) || norm.startsWith("//") ? norm.toLowerCase() : norm;
};
export function readSliceUtf8(filePath: string, offset: number, len: number): string {
  if (len <= 0) return "";
  const fd = openSync(filePath, "r");
  try { const buf = Buffer.alloc(len); return buf.toString("utf8", 0, readSync(fd, buf, 0, len, offset)); }
  finally { closeSync(fd); }
}
export function parsePiHeader(fp: string, head: string): { readonly sessionId?: string; readonly timestampMs: number; readonly cwdNorm?: string } {
  const firstLine = head.split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (firstLine) {
    try {
      const parsed = JSON.parse(firstLine) as { readonly type?: unknown; readonly id?: unknown; readonly timestamp?: unknown; readonly cwd?: unknown };
      if (parsed && typeof parsed === "object" && parsed.type === "session") {
        const sessionId = typeof parsed.id === "string" && parsed.id.trim() ? parsed.id.trim() : undefined;
        const timestampMs = typeof parsed.timestamp === "string" ? Date.parse(parsed.timestamp) : Number.NaN;
        const cwdNorm = typeof parsed.cwd === "string" && parsed.cwd.trim() ? canonicalSessionCwd(parsed.cwd) : undefined;
        return { ...(sessionId ? { sessionId } : {}), timestampMs, ...(cwdNorm ? { cwdNorm } : {}) };
      }
    } catch {}
  }
  const base = fp.split(/[\\/]/).pop() ?? "", m = /_([^_]+)\.jsonl$/.exec(base);
  const fallbackId = m?.[1]?.trim() || (base.endsWith(".jsonl") && base.length > 6 ? base.slice(0, -6) : undefined);
  return { ...(fallbackId ? { sessionId: fallbackId } : {}), timestampMs: Number.NaN };
}
function sumPiUsageObj(u: unknown): number {
  if (!u || typeof u !== "object" || Array.isArray(u)) return 0;
  const rec = u as Record<string, unknown>, tot = rec["totalTokens"];
  if (typeof tot === "number" && Number.isFinite(tot) && tot > 0) return Math.round(tot);
  const parts = ["input", "output", "cacheRead", "cacheWrite"].reduce((acc, k) => acc + (typeof rec[k] === "number" && Number.isFinite(rec[k]) && rec[k] > 0 ? rec[k] : 0), 0);
  return parts > 0 ? Math.round(parts) : 0;
}
type UsageExtract = (parsed: Record<string, unknown>) => { readonly id: string | null; readonly tokens: number } | null;

/**
 * Running totals for one append-only JSONL transcript. `offset` points just past the last complete
 * line already counted, so a poll of a growing transcript only reads the bytes appended since.
 */
export interface JsonlUsageState {
  readonly ino: number;
  readonly head: string;
  readonly offset: number;
  readonly byId: ReadonlyMap<string, number>;
  readonly anonymous: number;
}

const STATE_HEAD_BYTES = 256;
const READ_CHUNK_BYTES = 4 * 1024 * 1024;

function scanUsageLines(
  bytes: Buffer, byId: Map<string, number>, extract: UsageExtract, lineFilter: ((line: string) => boolean) | undefined,
): number {
  let offset = 0, anonymous = 0;
  while (offset < bytes.length) {
    const marker = bytes.indexOf('"usage"', offset);
    if (marker < 0) break;
    const start = marker === offset ? offset : bytes.lastIndexOf(10, marker - 1) + 1;
    const newline = bytes.indexOf(10, marker);
    const end = newline < 0 ? bytes.length : newline;
    offset = end + 1;
    const line = bytes.toString("utf8", start, end);
    if (lineFilter && !lineFilter(line)) continue;
    let parsed: Record<string, unknown>;
    try { parsed = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    const entry = extract(parsed);
    if (!entry || entry.tokens <= 0) continue;
    if (entry.id) byId.set(entry.id, Math.max(byId.get(entry.id) ?? 0, entry.tokens));
    else anonymous += entry.tokens;
  }
  return anonymous;
}

const totalOf = (byId: ReadonlyMap<string, number>, anonymous: number): number => {
  let total = anonymous;
  for (const v of byId.values()) total += v;
  return total;
};

/**
 * Sums usage like a full read of the file, but resumes from `prev` when the file is the same one
 * (same inode and first bytes) and has only grown. A trailing line without a newline is counted
 * in the result but not committed to the state, since the writer may still be appending to it.
 */
export function sumJsonlUsageIncremental(
  filePath: string, extract: UsageExtract, lineFilter?: (line: string) => boolean, prev?: JsonlUsageState | null,
): { readonly tokens: number | null; readonly state: JsonlUsageState | null } {
  let fd: number | null = null;
  try {
    fd = openSync(filePath, "r");
    const st = fstatSync(fd), size = st.size;
    const headLen = Math.min(size, STATE_HEAD_BYTES), headBuf = Buffer.alloc(headLen);
    const head = headBuf.toString("latin1", 0, readSync(fd, headBuf, 0, headLen, 0));
    const resume = prev && prev.ino === st.ino && prev.offset <= size && prev.head === head.slice(0, prev.head.length);
    const byId = new Map(resume ? prev.byId : []);
    let anonymous = resume ? prev.anonymous : 0, pos = resume ? prev.offset : 0, carry = Buffer.alloc(0);
    while (pos < size) {
      const want = Math.min(READ_CHUNK_BYTES, size - pos), chunk = Buffer.alloc(want);
      const got = readSync(fd, chunk, 0, want, pos);
      if (got <= 0) break;
      pos += got;
      const buf = carry.length > 0 ? Buffer.concat([carry, chunk.subarray(0, got)]) : chunk.subarray(0, got);
      const lastNl = buf.lastIndexOf(10);
      if (lastNl < 0) { carry = buf; continue; }
      anonymous += scanUsageLines(buf.subarray(0, lastNl + 1), byId, extract, lineFilter);
      carry = Buffer.from(buf.subarray(lastNl + 1));
    }
    const committed = pos - carry.length;
    const state: JsonlUsageState = { ino: st.ino, head: committed >= headLen ? head : head.slice(0, committed), offset: committed, byId, anonymous };
    const tailById = carry.length > 0 ? new Map(byId) : byId;
    const tailAnon = carry.length > 0 ? scanUsageLines(carry, tailById, extract, lineFilter) : 0;
    const total = totalOf(tailById, anonymous + tailAnon);
    return { tokens: total > 0 ? total : null, state };
  } catch { return { tokens: null, state: null }; }
  finally { if (fd !== null) { try { closeSync(fd); } catch {} } }
}

const extractPiUsage: UsageExtract = (p) => {
  const msg = p["message"] as { readonly role?: unknown; readonly usage?: unknown } | undefined;
  const tokens = p["type"] === "message" ? (msg?.role === "assistant" ? sumPiUsageObj(msg.usage) : 0)
    : p["type"] === "usage" || p["type"] === "compaction" || p["type"] === "branch_summary" ? sumPiUsageObj(p["usage"]) : 0;
  return tokens > 0 ? { id: typeof p["id"] === "string" && p["id"].trim() ? p["id"].trim() : null, tokens } : null;
};
const extractClaudeUsage: UsageExtract = (p) => {
  const msg = p["message"] as { readonly id?: string; readonly usage?: Record<string, unknown> } | undefined, u = msg?.usage;
  if (!u) return null;
  const tokens = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].reduce((a, k) => a + (typeof u[k] === "number" ? u[k] : 0), 0);
  return tokens > 0 ? { id: typeof msg?.id === "string" && msg.id ? msg.id : null, tokens } : null;
};
const claudeLineFilter = (line: string): boolean =>
  line.includes('"input_tokens"') || line.includes('"output_tokens"') || line.includes('"cache_read_input_tokens"') || line.includes('"cache_creation_input_tokens"');

export const parsePiUsageTokensIncremental = (filePath: string, prev?: JsonlUsageState | null) =>
  sumJsonlUsageIncremental(filePath, extractPiUsage, undefined, prev);
export const parseClaudeUsageTokensIncremental = (filePath: string, prev?: JsonlUsageState | null) =>
  sumJsonlUsageIncremental(filePath, extractClaudeUsage, claudeLineFilter, prev);
export const parsePiUsageTokens = (filePath: string): number | null => parsePiUsageTokensIncremental(filePath).tokens;
export const parseClaudeUsageTokens = (filePath: string): number | null => parseClaudeUsageTokensIncremental(filePath).tokens;
export function parseCodexUsageTokens(filePath: string, size: number): number | null {
  try {
    const len = Math.min(size, CODEX_TAIL_BYTES), lines = readSliceUtf8(filePath, size - len, len).split("\n");
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (!lines[i]!.includes("total_token_usage")) continue;
      try {
        const o = JSON.parse(lines[i]!) as { readonly payload?: { readonly info?: { readonly total_token_usage?: { readonly total_tokens?: number } } } };
        const t = o.payload?.info?.total_token_usage?.total_tokens;
        if (typeof t === "number" && Number.isFinite(t) && t > 0) return Math.round(t);
      } catch {}
    }
  } catch {}
  return null;
}
