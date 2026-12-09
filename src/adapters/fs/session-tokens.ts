import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RoundRecord } from "../../ports/store.js";
import { normalizeWorktreePath } from "./path.js";

const MATCH_WINDOW_MS = 120_000;
const HEAD_BYTES = 16_384;
const CODEX_TAIL_BYTES = 131_072;

export function computeRoundsDurationMs(
  rounds: readonly Pick<RoundRecord, "startedAt" | "endedAt" | "agent" | "result">[],
  opts: { readonly running?: boolean; readonly nowMs?: number } = {},
): number | null {
  let total = 0;
  let hasMeasured = false;
  const nowMs = opts.nowMs ?? Date.now();
  for (let i = 0; i < rounds.length; i += 1) {
    const r = rounds[i]!;
    const startMs = Date.parse(r.startedAt);
    if (!Number.isFinite(startMs)) continue;
    const endMs = r.endedAt
      ? Date.parse(r.endedAt)
      : opts.running && i === rounds.length - 1
        ? nowMs
        : Number.NaN;
    if (Number.isFinite(endMs) && endMs > startMs) {
      total += endMs - startMs;
      hasMeasured = true;
    }
  }
  return hasMeasured ? total : null;
}

function readSliceUtf8(filePath: string, offset: number, len: number): string {
  if (len <= 0) return "";
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(len);
    return buf.toString("utf8", 0, readSync(fd, buf, 0, len, offset));
  } finally {
    closeSync(fd);
  }
}

interface IndexedFile {
  readonly path: string;
  readonly startMs: number;
  readonly mtimeMs: number;
  readonly size: number;
  readonly cwdNorm?: string;
}

function scanJsonlDir<T>(
  dir: string,
  parse: (
    fp: string,
    st: { readonly birthtimeMs: number; readonly mtimeMs: number; readonly size: number },
    head: string,
  ) => T | null,
): T[] {
  if (!existsSync(dir)) return [];
  const out: T[] = [];
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".jsonl")) continue;
      const fp = join(dir, name);
      try {
        const item = parse(fp, statSync(fp), readSliceUtf8(fp, 0, HEAD_BYTES));
        if (item) out.push(item);
      } catch {
      }
    }
  } catch {
  }
  return out;
}

function pickClosest<T extends { readonly startMs: number }>(
  items: readonly T[],
  startedMs: number,
  accept: (f: T) => boolean,
): T | null {
  let best: T | null = null;
  let bestDelta = MATCH_WINDOW_MS;
  for (const f of items) {
    if (!accept(f)) continue;
    const delta = Math.abs(f.startMs - startedMs);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = f;
    }
  }
  return best;
}

function parseClaudeUsageTokens(filePath: string): number | null {
  try {
    const byMsgId = new Map<string, number>();
    let anonymousSum = 0;
    for (const line of readFileSync(filePath, "utf8").split("\n")) {
      if (!line.includes('"usage"')) continue;
      let parsed: { readonly message?: { readonly id?: string; readonly usage?: Record<string, unknown> } };
      try {
        parsed = JSON.parse(line) as typeof parsed;
      } catch {
        continue;
      }
      const u = parsed.message?.usage;
      if (!u) continue;
      const tot = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].reduce(
        (acc, k) => acc + (typeof u[k] === "number" ? u[k] : 0),
        0,
      );
      if (tot <= 0) continue;
      const msgId = typeof parsed.message?.id === "string" && parsed.message.id ? parsed.message.id : null;
      if (msgId) byMsgId.set(msgId, Math.max(byMsgId.get(msgId) ?? 0, tot));
      else anonymousSum += tot;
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
    const len = Math.min(size, CODEX_TAIL_BYTES);
    const lines = readSliceUtf8(filePath, size - len, len).split("\n");
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i]!;
      if (!line.includes("total_token_usage")) continue;
      try {
        const o = JSON.parse(line) as {
          readonly payload?: { readonly info?: { readonly total_token_usage?: { readonly total_tokens?: number } } };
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
  private readonly claudeDirCache = new Map<string, readonly IndexedFile[]>();
  private readonly codexDateCache = new Map<string, readonly IndexedFile[]>();
  private readonly tokenCache = new Map<string, number | null>();

  constructor(homeDir = homedir()) {
    this.homeDir = homeDir;
  }

  private listClaudeFiles(worktreePath: string): readonly IndexedFile[] {
    const encoded = worktreePath.replace(/[^a-zA-Z0-9-]/g, "-");
    const cached = this.claudeDirCache.get(encoded);
    if (cached) return cached;
    const out = scanJsonlDir(join(this.homeDir, ".claude", "projects", encoded), (path, st, head) => {
      const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(head);
      const ts = m ? Date.parse(m[1]!) : st.birthtimeMs;
      return Number.isFinite(ts) ? { path, startMs: ts, mtimeMs: st.mtimeMs, size: 0 } : null;
    });
    this.claudeDirCache.set(encoded, out);
    return out;
  }

  private listCodexFilesForDate(d: Date): readonly IndexedFile[] {
    const pad = (n: number) => String(n).padStart(2, "0");
    const key = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    const cached = this.codexDateCache.get(key);
    if (cached) return cached;
    const out = scanJsonlDir(join(this.homeDir, ".codex", "sessions", key), (path, st, head) => {
      const tsM = /"timestamp"\s*:\s*"([^"]+)"/.exec(head);
      const cwdM = /"cwd"\s*:\s*"([^"]+)"/.exec(head);
      const ts = tsM ? Date.parse(tsM[1]!) : Number.NaN;
      return cwdM && Number.isFinite(ts)
        ? { path, cwdNorm: normalizeWorktreePath(cwdM[1]!), startMs: ts, mtimeMs: st.mtimeMs, size: st.size }
        : null;
    });
    this.codexDateCache.set(key, out);
    return out;
  }

  private getFileTokens(agent: "claude" | "codex", filePath: string, size = 0): number | null {
    if (this.tokenCache.has(filePath)) return this.tokenCache.get(filePath) ?? null;
    const val = agent === "claude" ? parseClaudeUsageTokens(filePath) : parseCodexUsageTokens(filePath, size);
    this.tokenCache.set(filePath, val);
    return val;
  }

  resolveCaseRoundTokens(
    worktreePath: string,
    rounds: readonly Pick<RoundRecord, "agent" | "startedAt" | "endedAt" | "sessionId" | "terminalHandle">[],
  ): { readonly caseTokens: number | null; readonly roundTokens: readonly (number | null)[] } {
    if (!worktreePath || rounds.length === 0) return { caseTokens: null, roundTokens: rounds.map(() => null) };
    const targetNorm = normalizeWorktreePath(worktreePath);
    const seenPaths = new Set<string>();
    const roundTokens: (number | null)[] = [];
    let total = 0;
    let found = false;

    for (const r of rounds) {
      const ag = r.agent?.trim().toLowerCase();
      if (ag !== "claude" && ag !== "codex") {
        roundTokens.push(null);
        continue;
      }
      const startMs = Date.parse(r.startedAt);
      if (!Number.isFinite(startMs)) {
        roundTokens.push(null);
        continue;
      }
      const endMs = r.endedAt ? Date.parse(r.endedAt) : Number.NaN;
      const matched =
        ag === "claude"
          ? pickClosest(
              this.listClaudeFiles(worktreePath),
              startMs,
              (f) => f.mtimeMs >= startMs - 60_000 && (!Number.isFinite(endMs) || f.startMs <= endMs + 60_000),
            )
          : pickClosest(
              [0, -86_400_000, 86_400_000].flatMap((dt) => this.listCodexFilesForDate(new Date(startMs + dt))),
              startMs,
              (f) => f.cwdNorm === targetNorm,
            );
      if (!matched || seenPaths.has(matched.path)) {
        roundTokens.push(null);
        continue;
      }
      seenPaths.add(matched.path);
      const tok = this.getFileTokens(ag, matched.path, matched.size);
      roundTokens.push(tok);
      if (tok !== null) {
        total += tok;
        found = true;
      }
    }
    return { caseTokens: found ? total : null, roundTokens };
  }

  resolveCaseTokens(
    worktreePath: string,
    rounds: readonly Pick<RoundRecord, "agent" | "startedAt" | "endedAt" | "sessionId" | "terminalHandle">[],
  ): number | null {
    return this.resolveCaseRoundTokens(worktreePath, rounds).caseTokens;
  }
}
