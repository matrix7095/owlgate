import { closeSync, openSync, readFileSync, readSync } from "node:fs";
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
function sumJsonlUsageById(
  filePath: string,
  extract: (parsed: Record<string, unknown>) => { readonly id: string | null; readonly tokens: number } | null,
  lineFilter?: (line: string) => boolean,
): number | null {
  try {
    const byId = new Map<string, number>();
    let total = 0;
    const bytes = readFileSync(filePath);
    let offset = 0;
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
      else total += entry.tokens;
    }
    for (const v of byId.values()) total += v;
    return total > 0 ? total : null;
  } catch { return null; }
}
export function parsePiUsageTokens(filePath: string): number | null {
  return sumJsonlUsageById(filePath, (p) => {
    const msg = p["message"] as { readonly role?: unknown; readonly usage?: unknown } | undefined;
    const tokens = p["type"] === "message" ? (msg?.role === "assistant" ? sumPiUsageObj(msg.usage) : 0)
      : p["type"] === "usage" || p["type"] === "compaction" || p["type"] === "branch_summary" ? sumPiUsageObj(p["usage"]) : 0;
    return tokens > 0 ? { id: typeof p["id"] === "string" && p["id"].trim() ? p["id"].trim() : null, tokens } : null;
  });
}
export function parseClaudeUsageTokens(filePath: string): number | null {
  return sumJsonlUsageById(filePath, (p) => {
    const msg = p["message"] as { readonly id?: string; readonly usage?: Record<string, unknown> } | undefined, u = msg?.usage;
    if (!u) return null;
    const tokens = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].reduce((a, k) => a + (typeof u[k] === "number" ? u[k] : 0), 0);
    return tokens > 0 ? { id: typeof msg?.id === "string" && msg.id ? msg.id : null, tokens } : null;
  }, (line) => line.includes('"input_tokens"') || line.includes('"output_tokens"') || line.includes('"cache_read_input_tokens"') || line.includes('"cache_creation_input_tokens"'));
}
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
