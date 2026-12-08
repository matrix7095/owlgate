import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RoundRecord } from "../../ports/store.js";
import { normalizeWorktreePath } from "./path.js";

const MATCH_WINDOW_MS = 120_000;
const CLAUDE_HEAD_BYTES = 16_384;
const CODEX_HEAD_BYTES = 16_384;
const CODEX_TAIL_BYTES = 131_072;

export function computeRoundsDurationMs(
  rounds: readonly Pick<RoundRecord, "startedAt" | "endedAt" | "agent" | "result">[],
  opts: { readonly running?: boolean; readonly nowMs?: number } = {},
): number | null {
  if (rounds.length === 0) return null;
  let total = 0;
  let hasMeasured = false;
  const nowMs = opts.nowMs ?? Date.now();
  for (let i = 0; i < rounds.length; i += 1) {
    const r = rounds[i]!;
    const startMs = Date.parse(r.startedAt);
    if (!Number.isFinite(startMs)) continue;
    if (r.endedAt) {
      const endMs = Date.parse(r.endedAt);
      if (Number.isFinite(endMs) && endMs > startMs) {
        total += endMs - startMs;
        hasMeasured = true;
      }
    } else if (opts.running && i === rounds.length - 1 && nowMs > startMs) {
      total += nowMs - startMs;
      hasMeasured = true;
    }
  }
  return hasMeasured ? total : null;
}

function readHeadUtf8(filePath: string, maxBytes: number): string {
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(maxBytes);
    const n = readSync(fd, buf, 0, maxBytes, 0);
    return buf.toString("utf8", 0, n);
  } finally {
    closeSync(fd);
  }
}

function readTailUtf8(filePath: string, size: number, maxBytes: number): string {
  const len = Math.min(size, maxBytes);
  if (len <= 0) return "";
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(len);
    const n = readSync(fd, buf, 0, len, size - len);
    return buf.toString("utf8", 0, n);
  } finally {
    closeSync(fd);
  }
}

function encodeClaudeProjectDir(worktreePath: string): string {
  return worktreePath.replace(/[^a-zA-Z0-9-]/g, "-");
}

interface IndexedClaudeFile {
  readonly path: string;
  readonly startMs: number;
  readonly mtimeMs: number;
}

interface IndexedCodexFile {
  readonly path: string;
  readonly cwdNorm: string;
  readonly startMs: number;
  readonly mtimeMs: number;
  readonly size: number;
}

function parseClaudeUsageTokens(filePath: string): number | null {
  try {
    const content = readFileSync(filePath, "utf8");
    const byMsgId = new Map<string, number>();
    let anonymousSum = 0;
    for (const line of content.split("\n")) {
      if (!line.includes('"usage"')) continue;
      let parsed: {
        readonly message?: {
          readonly id?: string;
          readonly usage?: {
            readonly input_tokens?: number;
            readonly output_tokens?: number;
            readonly cache_creation_input_tokens?: number;
            readonly cache_read_input_tokens?: number;
          };
        };
      };
      try {
        parsed = JSON.parse(line) as typeof parsed;
      } catch {
        continue;
      }
      const u = parsed.message?.usage;
      if (!u) continue;
      const tot =
        (typeof u.input_tokens === "number" ? u.input_tokens : 0) +
        (typeof u.output_tokens === "number" ? u.output_tokens : 0) +
        (typeof u.cache_creation_input_tokens === "number" ? u.cache_creation_input_tokens : 0) +
        (typeof u.cache_read_input_tokens === "number" ? u.cache_read_input_tokens : 0);
      if (tot <= 0) continue;
      const msgId = typeof parsed.message?.id === "string" && parsed.message.id ? parsed.message.id : null;
      if (msgId) {
        const prev = byMsgId.get(msgId) ?? 0;
        if (tot > prev) byMsgId.set(msgId, tot);
      } else {
        anonymousSum += tot;
      }
    }
    let total = anonymousSum;
    for (const v of byMsgId.values()) total += v;
    return total > 0 ? total : null;
  } catch {
    return null;
  }
}

function parseCodexUsageTokens(filePath: string, size: number): number | null {
  try {
    const tail = readTailUtf8(filePath, size, CODEX_TAIL_BYTES);
    const lines = tail.split("\n");
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i]!;
      if (!line.includes("total_token_usage")) continue;
      try {
        const o = JSON.parse(line) as {
          readonly payload?: {
            readonly info?: {
              readonly total_token_usage?: { readonly total_tokens?: number };
            };
          };
        };
        const t = o.payload?.info?.total_token_usage?.total_tokens;
        if (typeof t === "number" && Number.isFinite(t) && t > 0) return Math.round(t);
      } catch {
      }
    }
  } catch {
  }
  return null;
}

export class LocalTranscriptTokenResolver {
  private readonly homeDir: string;
  private readonly claudeDirCache = new Map<string, readonly IndexedClaudeFile[]>();
  private readonly codexDateCache = new Map<string, readonly IndexedCodexFile[]>();
  private readonly tokenCache = new Map<string, number | null>();

  constructor(homeDir = homedir()) {
    this.homeDir = homeDir;
  }

  private listClaudeFiles(worktreePath: string): readonly IndexedClaudeFile[] {
    const encoded = encodeClaudeProjectDir(worktreePath);
    const cached = this.claudeDirCache.get(encoded);
    if (cached) return cached;
    const dir = join(this.homeDir, ".claude", "projects", encoded);
    const out: IndexedClaudeFile[] = [];
    if (existsSync(dir)) {
      try {
        for (const name of readdirSync(dir)) {
          if (!name.endsWith(".jsonl")) continue;
          const fp = join(dir, name);
          try {
            const st = statSync(fp);
            const head = readHeadUtf8(fp, CLAUDE_HEAD_BYTES);
            const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(head);
            const ts = m ? Date.parse(m[1]!) : st.birthtimeMs;
            if (Number.isFinite(ts)) {
              out.push({ path: fp, startMs: ts, mtimeMs: st.mtimeMs });
            }
          } catch {
          }
        }
      } catch {
      }
    }
    this.claudeDirCache.set(encoded, out);
    return out;
  }

  private listCodexFilesForDate(dateObj: Date): readonly IndexedCodexFile[] {
    const key = `${dateObj.getFullYear()}/${String(dateObj.getMonth() + 1).padStart(2, "0")}/${String(dateObj.getDate()).padStart(2, "0")}`;
    const cached = this.codexDateCache.get(key);
    if (cached) return cached;
    const dir = join(this.homeDir, ".codex", "sessions", key);
    const out: IndexedCodexFile[] = [];
    if (existsSync(dir)) {
      try {
        for (const name of readdirSync(dir)) {
          if (!name.endsWith(".jsonl")) continue;
          const fp = join(dir, name);
          try {
            const st = statSync(fp);
            const head = readHeadUtf8(fp, CODEX_HEAD_BYTES);
            const tsM = /"timestamp"\s*:\s*"([^"]+)"/.exec(head);
            const cwdM = /"cwd"\s*:\s*"([^"]+)"/.exec(head);
            if (!tsM || !cwdM) continue;
            const ts = Date.parse(tsM[1]!);
            if (!Number.isFinite(ts)) continue;
            out.push({
              path: fp,
              cwdNorm: normalizeWorktreePath(cwdM[1]!),
              startMs: ts,
              mtimeMs: st.mtimeMs,
              size: st.size,
            });
          } catch {
          }
        }
      } catch {
      }
    }
    this.codexDateCache.set(key, out);
    return out;
  }

  private matchClaudeFile(worktreePath: string, startedMs: number, endedMs: number | null): string | null {
    const files = this.listClaudeFiles(worktreePath);
    let best: IndexedClaudeFile | null = null;
    let bestDelta = MATCH_WINDOW_MS;
    for (const f of files) {
      if (f.mtimeMs < startedMs - 60_000) continue;
      if (endedMs !== null && f.startMs > endedMs + 60_000) continue;
      const delta = Math.abs(f.startMs - startedMs);
      if (delta < bestDelta) {
        bestDelta = delta;
        best = f;
      }
    }
    return best?.path ?? null;
  }

  private matchCodexFile(worktreePath: string, startedMs: number): IndexedCodexFile | null {
    const targetNorm = normalizeWorktreePath(worktreePath);
    const dates = [
      new Date(startedMs),
      new Date(startedMs - 86_400_000),
      new Date(startedMs + 86_400_000),
    ];
    let best: IndexedCodexFile | null = null;
    let bestDelta = MATCH_WINDOW_MS;
    for (const d of dates) {
      for (const f of this.listCodexFilesForDate(d)) {
        if (f.cwdNorm !== targetNorm) continue;
        const delta = Math.abs(f.startMs - startedMs);
        if (delta < bestDelta) {
          bestDelta = delta;
          best = f;
        }
      }
    }
    return best;
  }

  private getFileTokens(agent: "claude" | "codex", filePath: string, size = 0): number | null {
    if (this.tokenCache.has(filePath)) return this.tokenCache.get(filePath) ?? null;
    const val = agent === "claude" ? parseClaudeUsageTokens(filePath) : parseCodexUsageTokens(filePath, size);
    this.tokenCache.set(filePath, val);
    return val;
  }

  resolveCaseTokens(
    worktreePath: string,
    rounds: readonly Pick<RoundRecord, "agent" | "startedAt" | "endedAt" | "sessionId" | "terminalHandle">[],
  ): number | null {
    if (!worktreePath || rounds.length === 0) return null;
    const seenPaths = new Set<string>();
    let total = 0;
    let found = false;

    for (const r of rounds) {
      const ag = r.agent?.trim().toLowerCase();
      if (ag !== "claude" && ag !== "codex") continue;
      const startMs = Date.parse(r.startedAt);
      if (!Number.isFinite(startMs)) continue;
      const endMs = r.endedAt ? Date.parse(r.endedAt) : null;
      if (ag === "claude") {
        const fp = this.matchClaudeFile(worktreePath, startMs, endMs !== null && Number.isFinite(endMs) ? endMs : null);
        if (!fp || seenPaths.has(fp)) continue;
        seenPaths.add(fp);
        const tok = this.getFileTokens("claude", fp);
        if (tok !== null) {
          total += tok;
          found = true;
        }
      } else {
        const f = this.matchCodexFile(worktreePath, startMs);
        if (!f || seenPaths.has(f.path)) continue;
        seenPaths.add(f.path);
        const tok = this.getFileTokens("codex", f.path, f.size);
        if (tok !== null) {
          total += tok;
          found = true;
        }
      }
    }
    return found ? total : null;
  }
}
