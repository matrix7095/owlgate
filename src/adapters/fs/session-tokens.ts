import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { RoundRecord } from "../../ports/store.js";
import { expandLeadingTilde, normalizeWorktreePath } from "./path.js";

const MATCH_WINDOW_MS = 120_000, HEAD_BYTES = 16_384, AGY_META_BYTES = 512, AGY_NEEDLE_BYTES = 32_768, CLAUDE_NEEDLE_BYTES = 65_536, PI_NEEDLE_BYTES = 65_536, CODEX_NEEDLE_BYTES = 262_144, CODEX_TAIL_BYTES = 131_072;
const MAX_NEEDLE_CANDIDATES = 6, AGY_MAX_DIRS = 40;
const UUID_TAIL_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

export type TranscriptRoundInput = Pick<RoundRecord, "agent" | "startedAt" | "endedAt" | "sessionId" | "terminalHandle"> & {
  readonly orcaTaskId?: string | null;
  readonly orcaDispatchId?: string | null;
};

export function computeRoundsDurationMs(
  rounds: readonly Pick<RoundRecord, "startedAt" | "endedAt" | "agent" | "result">[],
  opts: { readonly running?: boolean; readonly nowMs?: number } = {},
): number | null {
  let total = 0, hasMeasured = false;
  const nowMs = opts.nowMs ?? Date.now();
  for (let i = 0; i < rounds.length; i += 1) {
    const r = rounds[i]!, startMs = Date.parse(r.startedAt);
    if (!Number.isFinite(startMs)) continue;
    const endMs = r.endedAt ? Date.parse(r.endedAt) : opts.running && i === rounds.length - 1 ? nowMs : Number.NaN;
    if (Number.isFinite(endMs) && endMs > startMs) { total += endMs - startMs; hasMeasured = true; }
  }
  return hasMeasured ? total : null;
}

function readSliceUtf8(filePath: string, offset: number, len: number): string {
  if (len <= 0) return "";
  const fd = openSync(filePath, "r");
  try { const buf = Buffer.alloc(len); return buf.toString("utf8", 0, readSync(fd, buf, 0, len, offset)); }
  finally { closeSync(fd); }
}

interface IndexedFile { readonly path: string; readonly startMs: number; readonly mtimeMs: number; readonly size: number; readonly cwdNorm?: string; readonly requireCwdMatch?: boolean; readonly sessionId?: string; }
interface AgyDirEntry { readonly convId: string; readonly transcriptPath: string; readonly createdMs: number; readonly mtimeMs: number; }

function extractClaudeSessionId(fp: string, head: string): string | undefined {
  const m = /"sessionId"\s*:\s*"([^"]+)"/.exec(head);
  if (m?.[1]?.trim()) return m[1].trim();
  const base = fp.split(/[\\/]/).pop() ?? "";
  return base.endsWith(".jsonl") && base.length > 6 ? base.slice(0, -6) : undefined;
}

function extractCodexSessionId(fp: string, head: string): string | undefined {
  const m = /"(?:session_id|id)"\s*:\s*"([^"]+)"/.exec(head);
  if (m?.[1]?.trim()) return m[1].trim();
  return UUID_TAIL_RE.exec(fp)?.[1];
}

function parsePiHeader(fp: string, head: string): { readonly sessionId?: string; readonly timestampMs: number; readonly cwdNorm?: string } {
  const firstLine = head.split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (firstLine) {
    try {
      const parsed = JSON.parse(firstLine) as { readonly type?: unknown; readonly id?: unknown; readonly timestamp?: unknown; readonly cwd?: unknown };
      if (parsed && typeof parsed === "object" && parsed.type === "session") {
        const sessionId = typeof parsed.id === "string" && parsed.id.trim() ? parsed.id.trim() : undefined;
        const timestampMs = typeof parsed.timestamp === "string" ? Date.parse(parsed.timestamp) : Number.NaN;
        const cwdNorm = typeof parsed.cwd === "string" && parsed.cwd.trim() ? normalizeWorktreePath(parsed.cwd) : undefined;
        return { ...(sessionId ? { sessionId } : {}), timestampMs, ...(cwdNorm ? { cwdNorm } : {}) };
      }
    } catch {}
  }
  const base = fp.split(/[\\/]/).pop() ?? "";
  const m = /_([^_]+)\.jsonl$/.exec(base);
  const fallbackId = m?.[1]?.trim() || (base.endsWith(".jsonl") && base.length > 6 ? base.slice(0, -6) : undefined);
  return { ...(fallbackId ? { sessionId: fallbackId } : {}), timestampMs: Number.NaN };
}

function sumPiUsageObj(u: unknown): number {
  if (!u || typeof u !== "object" || Array.isArray(u)) return 0;
  const rec = u as Record<string, unknown>;
  const tot = rec["totalTokens"];
  if (typeof tot === "number" && Number.isFinite(tot) && tot > 0) return Math.round(tot);
  const parts = ["input", "output", "cacheRead", "cacheWrite"].reduce((acc, k) => acc + (typeof rec[k] === "number" && Number.isFinite(rec[k]) && rec[k] > 0 ? rec[k] : 0), 0);
  return parts > 0 ? Math.round(parts) : 0;
}

function parsePiUsageTokens(filePath: string): number | null {
  try {
    const byEntryId = new Map<string, number>();
    let total = 0;
    for (const line of readFileSync(filePath, "utf8").split("\n")) {
      if (!line.includes('"usage"')) continue;
      let parsed: {
        readonly type?: unknown;
        readonly id?: unknown;
        readonly usage?: unknown;
        readonly message?: { readonly role?: unknown; readonly usage?: unknown };
      };
      try { parsed = JSON.parse(line) as typeof parsed; } catch { continue; }
      let tokens = 0;
      if (parsed.type === "message") {
        if (parsed.message?.role === "assistant") tokens = sumPiUsageObj(parsed.message.usage);
      } else if (parsed.type === "usage" || parsed.type === "compaction" || parsed.type === "branch_summary") {
        tokens = sumPiUsageObj(parsed.usage);
      }
      if (tokens <= 0) continue;
      const entryId = typeof parsed.id === "string" && parsed.id.trim() ? parsed.id.trim() : null;
      if (entryId) byEntryId.set(entryId, Math.max(byEntryId.get(entryId) ?? 0, tokens));
      else total += tokens;
    }
    for (const v of byEntryId.values()) total += v;
    return total > 0 ? total : null;
  } catch { return null; }
}

function collectRoundNeedles(r: TranscriptRoundInput): readonly string[] {
  const out: string[] = [];
  for (const v of [r.orcaTaskId, r.terminalHandle, r.orcaDispatchId]) {
    const t = typeof v === "string" ? v.trim() : "";
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

function scanJsonlDir<T>(dir: string, parse: (fp: string, st: { readonly birthtimeMs: number; readonly mtimeMs: number; readonly size: number }, head: string) => T | null): T[] {
  if (!existsSync(dir)) return [];
  const out: T[] = [];
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".jsonl")) continue;
      const fp = join(dir, name);
      try { const item = parse(fp, statSync(fp), readSliceUtf8(fp, 0, HEAD_BYTES)); if (item) out.push(item); } catch {}
    }
  } catch {}
  return out;
}

function pickClosest<T extends { readonly startMs: number }>(items: readonly T[], startedMs: number, accept: (f: T) => boolean): T | null {
  let best: T | null = null, bestDelta = MATCH_WINDOW_MS;
  for (const f of items) {
    if (!accept(f)) continue;
    const delta = Math.abs(f.startMs - startedMs);
    if (delta < bestDelta) { bestDelta = delta; best = f; }
  }
  return best;
}

function parseClaudeUsageTokens(filePath: string): number | null {
  try {
    const byMsgId = new Map<string, number>();
    let total = 0;
    for (const line of readFileSync(filePath, "utf8").split("\n")) {
      if (!line.includes('"usage"')) continue;
      let parsed: { readonly message?: { readonly id?: string; readonly usage?: Record<string, unknown> } };
      try { parsed = JSON.parse(line) as typeof parsed; } catch { continue; }
      const u = parsed.message?.usage;
      if (!u) continue;
      const tot = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].reduce((a, k) => a + (typeof u[k] === "number" ? u[k] : 0), 0);
      if (tot <= 0) continue;
      const msgId = typeof parsed.message?.id === "string" && parsed.message.id ? parsed.message.id : null;
      if (msgId) byMsgId.set(msgId, Math.max(byMsgId.get(msgId) ?? 0, tot)); else total += tot;
    }
    for (const v of byMsgId.values()) total += v;
    return total > 0 ? total : null;
  } catch { return null; }
}

function parseCodexUsageTokens(filePath: string, size: number): number | null {
  try {
    const len = Math.min(size, CODEX_TAIL_BYTES);
    const lines = readSliceUtf8(filePath, size - len, len).split("\n");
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

export class LocalTranscriptTokenResolver {
  private readonly homeDir: string;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly claudeDirCache = new Map<string, readonly IndexedFile[]>();
  private readonly codexDateCache = new Map<string, readonly IndexedFile[]>();
  private readonly piDirCache = new Map<string, readonly IndexedFile[]>();
  private readonly tokenCache = new Map<string, number | null>();
  private readonly prefixCache = new Map<string, string>();
  private agyDirsCache: readonly AgyDirEntry[] | null = null;

  constructor(homeDir = homedir(), env: Readonly<Record<string, string | undefined>> = process.env) {
    this.homeDir = homeDir;
    this.env = env;
  }

  private readPrefixCached(filePath: string, maxBytes: number): string {
    const key = `${filePath}\0${maxBytes}`;
    const cached = this.prefixCache.get(key);
    if (cached !== undefined) return cached;
    let text = "";
    try { text = readSliceUtf8(filePath, 0, maxBytes); } catch {}
    this.prefixCache.set(key, text);
    return text;
  }

  private hasNeedle(filePath: string, maxBytes: number, needles: readonly string[]): boolean {
    if (needles.length === 0) return false;
    const text = this.readPrefixCached(filePath, maxBytes);
    return needles.some((n) => text.includes(n));
  }

  private listClaudeFiles(worktreePath: string): readonly IndexedFile[] {
    const encoded = worktreePath.replace(/[^a-zA-Z0-9-]/g, "-");
    const cached = this.claudeDirCache.get(encoded);
    if (cached) return cached;
    const out = scanJsonlDir(join(this.homeDir, ".claude", "projects", encoded), (path, st, head) => {
      const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(head);
      const ts = m ? Date.parse(m[1]!) : st.birthtimeMs;
      const sessionId = extractClaudeSessionId(path, head);
      return Number.isFinite(ts) ? { path, startMs: ts, mtimeMs: st.mtimeMs, size: st.size, ...(sessionId ? { sessionId } : {}) } : null;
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
      const tsM = /"timestamp"\s*:\s*"([^"]+)"/.exec(head), cwdM = /"cwd"\s*:\s*"([^"]+)"/.exec(head);
      const ts = tsM ? Date.parse(tsM[1]!) : Number.NaN;
      const sessionId = extractCodexSessionId(path, head);
      return cwdM && Number.isFinite(ts)
        ? { path, cwdNorm: normalizeWorktreePath(cwdM[1]!), startMs: ts, mtimeMs: st.mtimeMs, size: st.size, ...(sessionId ? { sessionId } : {}) }
        : null;
    });
    this.codexDateCache.set(key, out);
    return out;
  }

  private listPiFiles(worktreePath: string): readonly IndexedFile[] {
    const resolvedWt = /^[A-Za-z]:[\\/]/.test(worktreePath) || worktreePath.startsWith("/")
      ? worktreePath.replace(/[\\/]+$/, "") || worktreePath
      : resolve(worktreePath);
    const encoded = `--${resolvedWt.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
    const cached = this.piDirCache.get(encoded);
    if (cached) return cached;
    const dirs: { readonly dir: string; readonly requireCwdMatch: boolean }[] = [];
    const seenDirs = new Set<string>();
    const addDir = (d: string | undefined, requireCwdMatch: boolean) => {
      const t = d?.trim();
      if (!t || seenDirs.has(t)) return;
      seenDirs.add(t);
      dirs.push({ dir: t, requireCwdMatch });
    };
    const rawSessionDir = this.env["PI_CODING_AGENT_SESSION_DIR"]?.trim();
    const rawAgentDir = this.env["PI_CODING_AGENT_DIR"]?.trim();
    const envSessionDir = rawSessionDir ? expandLeadingTilde(rawSessionDir, this.homeDir) : undefined;
    const envAgentDir = rawAgentDir ? expandLeadingTilde(rawAgentDir, this.homeDir) : undefined;
    const defaultDirs = new Set([
      ...(envAgentDir ? [join(envAgentDir, "sessions", encoded)] : []),
      join(this.homeDir, ".pi", "agent", "sessions", encoded),
    ]);
    if (envSessionDir) addDir(envSessionDir, !defaultDirs.has(envSessionDir));
    if (envAgentDir) addDir(join(envAgentDir, "sessions", encoded), false);
    addDir(join(this.homeDir, ".pi", "agent", "sessions", encoded), false);
    const seenFiles = new Set<string>();
    const out: IndexedFile[] = [];
    for (const { dir, requireCwdMatch } of dirs) {
      const items = scanJsonlDir(dir, (path, st, head) => {
        if (seenFiles.has(path)) return null;
        seenFiles.add(path);
        const hdr = parsePiHeader(path, head);
        const ts = Number.isFinite(hdr.timestampMs) ? hdr.timestampMs : st.birthtimeMs;
        return Number.isFinite(ts)
          ? { path, startMs: ts, mtimeMs: st.mtimeMs, size: st.size, ...(hdr.cwdNorm ? { cwdNorm: hdr.cwdNorm } : {}), ...(requireCwdMatch ? { requireCwdMatch: true } : {}), ...(hdr.sessionId ? { sessionId: hdr.sessionId } : {}) }
          : null;
      });
      out.push(...items);
    }
    this.piDirCache.set(encoded, out);
    return out;
  }

  private listAgyBrainDirs(): readonly AgyDirEntry[] {
    if (this.agyDirsCache !== null) return this.agyDirsCache;
    const brainRoot = join(this.homeDir, ".gemini", "antigravity-cli", "brain");
    if (!existsSync(brainRoot)) return (this.agyDirsCache = []);
    const out: AgyDirEntry[] = [];
    try {
      for (const convId of readdirSync(brainRoot)) {
        if (!convId || convId.startsWith(".")) continue;
        const transcriptPath = join(brainRoot, convId, ".system_generated", "logs", "transcript.jsonl");
        try {
          const st = statSync(transcriptPath);
          if (!st.isFile()) continue;
          const metaHead = readSliceUtf8(transcriptPath, 0, AGY_META_BYTES);
          const createdM = /"created_at"\s*:\s*"([^"]+)"/.exec(metaHead);
          const parsedCreated = createdM ? Date.parse(createdM[1]!) : Number.NaN;
          const createdMs = Number.isFinite(parsedCreated) ? parsedCreated : (Number.isFinite(st.birthtimeMs) && st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs);
          out.push({ convId, transcriptPath, createdMs, mtimeMs: st.mtimeMs });
        } catch {}
      }
    } catch {}
    out.sort((a, b) => b.createdMs - a.createdMs);
    return (this.agyDirsCache = out);
  }

  private matchAgySessionId(r: TranscriptRoundInput, startMs: number, endMs: number, needles: readonly string[]): string | null {
    const stored = r.sessionId?.trim() || "";
    if (stored) {
      const directPath = join(this.homeDir, ".gemini", "antigravity-cli", "brain", stored, ".system_generated", "logs", "transcript.jsonl");
      if (existsSync(directPath)) return stored;
    }
    if (needles.length === 0) return null;
    const minMs = startMs - 120_000;
    const maxCreatedMs = Number.isFinite(endMs) ? endMs + 120_000 : Number.POSITIVE_INFINITY;
    const candidates = this.listAgyBrainDirs()
      .filter((d) => d.mtimeMs >= minMs && d.createdMs >= minMs && d.createdMs <= maxCreatedMs)
      .sort((a, b) => Math.abs(a.createdMs - startMs) - Math.abs(b.createdMs - startMs))
      .slice(0, AGY_MAX_DIRS);
    for (const c of candidates) {
      const prefix = this.readPrefixCached(c.transcriptPath, AGY_NEEDLE_BYTES);
      if (needles.some((n) => prefix.includes(n))) return c.convId;
    }
    return null;
  }

  private getFileTokens(agent: "claude" | "codex" | "pi", filePath: string, size = 0): number | null {
    if (this.tokenCache.has(filePath)) return this.tokenCache.get(filePath) ?? null;
    const val = agent === "claude" ? parseClaudeUsageTokens(filePath) : agent === "codex" ? parseCodexUsageTokens(filePath, size) : parsePiUsageTokens(filePath);
    this.tokenCache.set(filePath, val);
    return val;
  }

  private matchTranscriptFile(
    agent: "claude" | "codex" | "pi",
    files: readonly IndexedFile[],
    r: TranscriptRoundInput,
    startMs: number,
    endMs: number,
    accept: (f: IndexedFile) => boolean,
  ): { readonly file: IndexedFile | null; readonly verifiedSessionId: string | null } {
    const stored = r.sessionId?.trim() || "";
    if (stored) {
      const exact = files.find((f) => f.sessionId === stored && accept(f));
      if (exact) return { file: exact, verifiedSessionId: stored };
    }
    const needles = collectRoundNeedles(r);
    const maxBytes = agent === "claude" ? CLAUDE_NEEDLE_BYTES : agent === "pi" ? PI_NEEDLE_BYTES : CODEX_NEEDLE_BYTES;
    const inWindow = files
      .filter((f) => accept(f) && Math.abs(f.startMs - startMs) < MATCH_WINDOW_MS)
      .sort((a, b) => {
        const aAfter = a.startMs >= startMs - 15_000 ? 0 : 1;
        const bAfter = b.startMs >= startMs - 15_000 ? 0 : 1;
        return aAfter - bAfter || Math.abs(a.startMs - startMs) - Math.abs(b.startMs - startMs);
      });
    if (needles.length > 0) {
      const needlePool = inWindow.length > 0
        ? inWindow.slice(0, MAX_NEEDLE_CANDIDATES)
        : files
            .filter((f) => accept(f) && f.mtimeMs >= startMs - 60_000 && (!Number.isFinite(endMs) || f.startMs <= endMs + 60_000))
            .sort((a, b) => Math.abs(a.mtimeMs - (Number.isFinite(endMs) ? endMs : startMs)) - Math.abs(b.mtimeMs - (Number.isFinite(endMs) ? endMs : startMs)))
            .slice(0, MAX_NEEDLE_CANDIDATES);
      for (const cand of needlePool) {
        if (this.hasNeedle(cand.path, maxBytes, needles)) {
          return { file: cand, verifiedSessionId: cand.sessionId ?? null };
        }
      }
    }
    const closest = pickClosest(files, startMs, accept);
    if (!closest) return { file: null, verifiedSessionId: null };
    const allowUnverifiedSession = !stored && inWindow.length === 1 && closest.startMs >= startMs - 15_000;
    return { file: closest, verifiedSessionId: allowUnverifiedSession ? (closest.sessionId ?? null) : null };
  }

  resolveCaseRoundTranscripts(
    worktreePath: string,
    rounds: readonly TranscriptRoundInput[],
  ): { readonly caseTokens: number | null; readonly roundTokens: readonly (number | null)[]; readonly roundSessionIds: readonly (string | null)[] } {
    if (!worktreePath || rounds.length === 0) {
      return { caseTokens: null, roundTokens: rounds.map(() => null), roundSessionIds: rounds.map(() => null) };
    }
    const targetNorm = normalizeWorktreePath(worktreePath), seen = new Set<string>();
    const sessionByTerminal = new Map<string, string>();
    const roundTokens: (number | null)[] = [], roundSessionIds: (string | null)[] = [];
    let total = 0, found = false;
    for (const r of rounds) {
      const ag = r.agent?.trim().toLowerCase(), startMs = Date.parse(r.startedAt);
      const endMs = r.endedAt ? Date.parse(r.endedAt) : Number.NaN;
      const handle = r.terminalHandle?.trim() || "";
      if (!Number.isFinite(startMs)) { roundTokens.push(null); roundSessionIds.push(handle ? (sessionByTerminal.get(handle) ?? null) : null); continue; }
      if (ag === "antigravity") {
        roundTokens.push(null);
        const inherited = handle ? (sessionByTerminal.get(handle) ?? null) : null;
        const agyId = inherited ?? this.matchAgySessionId(r, startMs, endMs, collectRoundNeedles(r));
        if (agyId && handle) sessionByTerminal.set(handle, agyId);
        roundSessionIds.push(agyId);
        continue;
      }
      if (ag !== "claude" && ag !== "codex" && ag !== "pi") {
        roundTokens.push(null);
        roundSessionIds.push(handle ? (sessionByTerminal.get(handle) ?? null) : null);
        continue;
      }
      const inheritedSid = handle ? (sessionByTerminal.get(handle) ?? null) : null;
      if (inheritedSid) {
        roundSessionIds.push(inheritedSid);
        roundTokens.push(null);
        continue;
      }
      const files = ag === "claude"
        ? this.listClaudeFiles(worktreePath)
        : ag === "pi"
          ? this.listPiFiles(worktreePath)
          : [0, -86_400_000, 86_400_000].flatMap((dt) => this.listCodexFilesForDate(new Date(startMs + dt)));
      const accept = ag === "claude"
        ? (f: IndexedFile) => f.mtimeMs >= startMs - 60_000 && (!Number.isFinite(endMs) || f.startMs <= endMs + 60_000)
        : ag === "pi"
          ? (f: IndexedFile) => (f.requireCwdMatch ? f.cwdNorm === targetNorm : (f.cwdNorm ? f.cwdNorm === targetNorm : true)) && f.mtimeMs >= startMs - 60_000 && (!Number.isFinite(endMs) || f.startMs <= endMs + 60_000)
          : (f: IndexedFile) => f.cwdNorm === targetNorm;
      const { file: matched, verifiedSessionId } = this.matchTranscriptFile(ag, files, r, startMs, endMs, accept);
      const resolvedSid = verifiedSessionId;
      if (resolvedSid && handle) sessionByTerminal.set(handle, resolvedSid);
      roundSessionIds.push(resolvedSid);
      if (!matched || seen.has(matched.path)) { roundTokens.push(null); continue; }
      seen.add(matched.path);
      const tok = this.getFileTokens(ag, matched.path, matched.size);
      roundTokens.push(tok);
      if (tok !== null) { total += tok; found = true; }
    }
    return { caseTokens: found ? total : null, roundTokens, roundSessionIds };
  }

  resolveCaseRoundTokens(
    worktreePath: string,
    rounds: readonly TranscriptRoundInput[],
  ): { readonly caseTokens: number | null; readonly roundTokens: readonly (number | null)[] } {
    const { caseTokens, roundTokens } = this.resolveCaseRoundTranscripts(worktreePath, rounds);
    return { caseTokens, roundTokens };
  }
}
