import fs, { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { RoundRecord } from "../../ports/store.js";
import { expandLeadingTilde } from "./path.js";
import {
  canonicalSessionCwd, type JsonlUsageState, parseClaudeUsageTokensIncremental, parseCodexUsageTokens,
  parsePiHeader, parsePiUsageTokensIncremental, readSliceUtf8,
} from "./session-token-parsers.js";

const MATCH_WINDOW_MS = 120_000, HEAD_BYTES = 16_384, AGY_META_BYTES = 512, AGY_NEEDLE_BYTES = 32_768, CLAUDE_NEEDLE_BYTES = 65_536, PI_NEEDLE_BYTES = 65_536, CODEX_NEEDLE_BYTES = 262_144;
const MAX_NEEDLE_CANDIDATES = 6, AGY_MAX_DIRS = 40, DIR_CACHE_TTL_MS = 2_000, MAX_FILE_CACHE = 2_048, MAX_DIR_CACHE = 128;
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

interface IndexedFile { readonly path: string; readonly startMs: number; readonly mtimeMs: number; readonly size: number; readonly cwdNorm?: string; readonly requireCwdMatch?: boolean; readonly sessionId?: string; }
interface AgyDirEntry { readonly convId: string; readonly transcriptPath: string; readonly createdMs: number; readonly mtimeMs: number; readonly size: number; }
interface DirScanState { readonly force: boolean; usedCache: boolean; }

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

interface CachedDir<T> { readonly dirMtimeMs: number; readonly checkedAt: number; readonly lastMissRescanAt: number; readonly items: readonly T[]; }
const setBounded = <K, V>(map: Map<K, V>, max: number, key: K, val: V): V => { if (!map.has(key) && map.size >= max) map.delete(map.keys().next().value!); map.set(key, val); return val; };
const SHARED_TOKEN_CACHE = new Map<string, { readonly size: number; readonly mtimeMs: number; readonly tokens: number | null; readonly state?: JsonlUsageState | null }>(), SHARED_PREFIX_CACHE = new Map<string, { readonly size: number; readonly mtimeMs: number; readonly text: string }>();
const SHARED_HEADER_CACHE = new Map<string, { readonly size: number; readonly mtimeMs: number; readonly item: IndexedFile | null }>(), SHARED_AGY_ENTRY_CACHE = new Map<string, { readonly size: number; readonly mtimeMs: number; readonly entry: AgyDirEntry }>();
const SHARED_JSONL_DIR_CACHE = new Map<string, CachedDir<IndexedFile>>(), SHARED_AGY_ROOT_CACHE = new Map<string, CachedDir<AgyDirEntry>>();
const SHARED_RESOLVERS = new Map<string, LocalTranscriptTokenResolver>();

function scanDirWithCache<T>(
  cache: Map<string, CachedDir<T>>, key: string, dir: string, state: DirScanState,
  itemKey: (x: T) => string, refreshKnown: (prev: readonly T[]) => readonly T[], enumerate: () => readonly T[],
): readonly T[] {
  const dirSt = fs.statSync(dir, { throwIfNoEntry: false });
  if (!dirSt?.isDirectory()) return [];
  const now = Date.now(), cached = cache.get(key);
  if (cached && cached.dirMtimeMs === dirSt.mtimeMs) {
    if (!state.force) {
      state.usedCache = true;
      if (now - cached.checkedAt < DIR_CACHE_TTL_MS) return cached.items;
      const refreshed = refreshKnown(cached.items);
      setBounded(cache, MAX_DIR_CACHE, key, { dirMtimeMs: dirSt.mtimeMs, checkedAt: now, lastMissRescanAt: cached.lastMissRescanAt, items: refreshed });
      return refreshed;
    }
    if (now - cached.lastMissRescanAt < DIR_CACHE_TTL_MS) return cached.items;
  }
  const items = enumerate();
  const changed = !cached || cached.dirMtimeMs !== dirSt.mtimeMs || items.length !== cached.items.length || items.some((x, i) => itemKey(x) !== itemKey(cached.items[i]!));
  setBounded(cache, MAX_DIR_CACHE, key, { dirMtimeMs: dirSt.mtimeMs, checkedAt: now, lastMissRescanAt: state.force && !changed ? now : 0, items });
  return items;
}

function collectRoundNeedles(r: TranscriptRoundInput): readonly string[] {
  const out: string[] = [];
  for (const v of [r.orcaTaskId, r.terminalHandle, r.orcaDispatchId]) {
    const t = typeof v === "string" ? v.trim() : "";
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

function loadJsonlItem(
  kind: string, fp: string,
  parse: (fp: string, st: { readonly birthtimeMs: number; readonly mtimeMs: number; readonly size: number }, head: string) => IndexedFile | null,
): IndexedFile | null {
  try {
    const st = fs.statSync(fp, { throwIfNoEntry: false });
    if (!st?.isFile()) return null;
    const hKey = `${kind}\0${fp}`, prev = SHARED_HEADER_CACHE.get(hKey);
    if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs) return prev.item;
    const item = parse(fp, st, readSliceUtf8(fp, 0, HEAD_BYTES));
    setBounded(SHARED_HEADER_CACHE, MAX_FILE_CACHE, hKey, { size: st.size, mtimeMs: st.mtimeMs, item });
    return item;
  } catch { return null; }
}

function scanJsonlDirCached(
  kind: string, dir: string, state: DirScanState,
  parse: (fp: string, st: { readonly birthtimeMs: number; readonly mtimeMs: number; readonly size: number }, head: string) => IndexedFile | null,
): readonly IndexedFile[] {
  return scanDirWithCache(
    SHARED_JSONL_DIR_CACHE, `${kind}\0${dir}`, dir, state, (x) => x.path,
    (prev) => prev.map((it) => loadJsonlItem(kind, it.path, parse)).filter((it): it is IndexedFile => it !== null),
    () => {
      const out: IndexedFile[] = [];
      try { for (const name of fs.readdirSync(dir)) { if (!name.endsWith(".jsonl")) continue; const item = loadJsonlItem(kind, join(dir, name), parse); if (item) out.push(item); } } catch {}
      return out;
    },
  );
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

export class LocalTranscriptTokenResolver {
  private readonly homeDir: string;
  private readonly env: Readonly<Record<string, string | undefined>>;

  constructor(homeDir = homedir(), env: Readonly<Record<string, string | undefined>> = process.env) {
    this.homeDir = homeDir;
    this.env = env;
  }

  private readPrefixCached(filePath: string, maxBytes: number): string {
    const st = fs.statSync(filePath, { throwIfNoEntry: false });
    if (!st?.isFile()) return "";
    const key = `${filePath}\0${maxBytes}`, cached = SHARED_PREFIX_CACHE.get(key);
    if (cached && cached.size === st.size && cached.mtimeMs === st.mtimeMs) return cached.text;
    let text = "";
    try { text = readSliceUtf8(filePath, 0, maxBytes); } catch {}
    setBounded(SHARED_PREFIX_CACHE, MAX_FILE_CACHE, key, { size: st.size, mtimeMs: st.mtimeMs, text });
    return text;
  }

  private hasNeedle(filePath: string, maxBytes: number, needles: readonly string[]): boolean {
    if (needles.length === 0) return false;
    const text = this.readPrefixCached(filePath, maxBytes);
    return needles.some((n) => text.includes(n));
  }

  private listClaudeFiles(worktreePath: string, state: DirScanState): readonly IndexedFile[] {
    const encoded = worktreePath.replace(/[^a-zA-Z0-9-]/g, "-");
    return scanJsonlDirCached("claude", join(this.homeDir, ".claude", "projects", encoded), state, (path, st, head) => {
      const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(head);
      const ts = m ? Date.parse(m[1]!) : st.birthtimeMs;
      const sessionId = extractClaudeSessionId(path, head);
      return Number.isFinite(ts) ? { path, startMs: ts, mtimeMs: st.mtimeMs, size: st.size, ...(sessionId ? { sessionId } : {}) } : null;
    });
  }

  private listCodexFilesForDate(d: Date, state: DirScanState): readonly IndexedFile[] {
    const pad = (n: number) => String(n).padStart(2, "0");
    const key = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    return scanJsonlDirCached("codex", join(this.homeDir, ".codex", "sessions", key), state, (path, st, head) => {
      const tsM = /"timestamp"\s*:\s*"([^"]+)"/.exec(head), cwdM = /"cwd"\s*:\s*"([^"]+)"/.exec(head);
      const ts = tsM ? Date.parse(tsM[1]!) : Number.NaN;
      const sessionId = extractCodexSessionId(path, head);
      return cwdM && Number.isFinite(ts)
        ? { path, cwdNorm: canonicalSessionCwd(cwdM[1]!), startMs: ts, mtimeMs: st.mtimeMs, size: st.size, ...(sessionId ? { sessionId } : {}) }
        : null;
    });
  }

  private listPiFiles(worktreePath: string, state: DirScanState): readonly IndexedFile[] {
    const resolvedWt = /^[A-Za-z]:[\\/]/.test(worktreePath) || worktreePath.startsWith("/")
      ? worktreePath.replace(/[\\/]+$/, "") || worktreePath
      : resolve(worktreePath);
    const encoded = `--${resolvedWt.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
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
      const items = scanJsonlDirCached(requireCwdMatch ? "pi:req" : "pi:opt", dir, state, (path, st, head) => {
        const hdr = parsePiHeader(path, head);
        const ts = Number.isFinite(hdr.timestampMs) ? hdr.timestampMs : st.birthtimeMs;
        return Number.isFinite(ts)
          ? { path, startMs: ts, mtimeMs: st.mtimeMs, size: st.size, ...(hdr.cwdNorm ? { cwdNorm: hdr.cwdNorm } : {}), ...(requireCwdMatch ? { requireCwdMatch: true } : {}), ...(hdr.sessionId ? { sessionId: hdr.sessionId } : {}) }
          : null;
      });
      for (const it of items) if (!seenFiles.has(it.path)) { seenFiles.add(it.path); out.push(it); }
    }
    return out;
  }

  private listAgyBrainDirs(state: DirScanState): readonly AgyDirEntry[] {
    const brainRoot = join(this.homeDir, ".gemini", "antigravity-cli", "brain");
    const loadAgy = (convId: string, transcriptPath: string): AgyDirEntry | null => {
      try {
        const st = fs.statSync(transcriptPath, { throwIfNoEntry: false });
        if (!st?.isFile()) return null;
        const prev = SHARED_AGY_ENTRY_CACHE.get(transcriptPath);
        if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs) return prev.entry;
        const createdM = /"created_at"\s*:\s*"([^"]+)"/.exec(readSliceUtf8(transcriptPath, 0, AGY_META_BYTES));
        const parsedCreated = createdM ? Date.parse(createdM[1]!) : Number.NaN;
        const createdMs = Number.isFinite(parsedCreated) ? parsedCreated : (Number.isFinite(st.birthtimeMs) && st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs);
        const entry: AgyDirEntry = { convId, transcriptPath, createdMs, mtimeMs: st.mtimeMs, size: st.size };
        setBounded(SHARED_AGY_ENTRY_CACHE, MAX_FILE_CACHE, transcriptPath, { size: st.size, mtimeMs: st.mtimeMs, entry });
        return entry;
      } catch { return null; }
    };
    return scanDirWithCache(
      SHARED_AGY_ROOT_CACHE, brainRoot, brainRoot, state, (x) => x.transcriptPath,
      (prev) => prev.map((e) => loadAgy(e.convId, e.transcriptPath)).filter((e): e is AgyDirEntry => e !== null).sort((a, b) => b.createdMs - a.createdMs),
      () => {
        const out: AgyDirEntry[] = [];
        try {
          for (const convId of fs.readdirSync(brainRoot)) {
            if (!convId || convId.startsWith(".")) continue;
            const entry = loadAgy(convId, join(brainRoot, convId, ".system_generated", "logs", "transcript.jsonl"));
            if (entry) out.push(entry);
          }
        } catch {}
        return out.sort((a, b) => b.createdMs - a.createdMs);
      },
    );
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
    const targetMtimeMs = Number.isFinite(endMs) ? endMs : startMs;
    for (const force of [false, true]) {
      const scanState: DirScanState = { force, usedCache: false };
      const allActive = this.listAgyBrainDirs(scanState)
        .filter((d) => d.mtimeMs >= minMs && d.createdMs <= maxCreatedMs);
      const primary = allActive
        .filter((d) => d.createdMs >= minMs)
        .sort((a, b) => Math.abs(a.createdMs - startMs) - Math.abs(b.createdMs - startMs))
        .slice(0, AGY_MAX_DIRS);
      for (const c of primary) {
        const prefix = this.readPrefixCached(c.transcriptPath, AGY_NEEDLE_BYTES);
        if (needles.some((n) => prefix.includes(n))) return c.convId;
      }
      const reused = allActive
        .filter((d) => d.createdMs < minMs)
        .sort((a, b) => Math.abs(a.mtimeMs - targetMtimeMs) - Math.abs(b.mtimeMs - targetMtimeMs))
        .slice(0, AGY_MAX_DIRS);
      for (const c of reused) {
        const prefix = this.readPrefixCached(c.transcriptPath, AGY_NEEDLE_BYTES);
        if (needles.some((n) => prefix.includes(n))) return c.convId;
      }
      if (!scanState.usedCache) break;
    }
    return null;
  }

  private getFileTokens(agent: "claude" | "codex" | "pi", filePath: string): number | null {
    const st = fs.statSync(filePath, { throwIfNoEntry: false });
    if (!st?.isFile()) return null;
    const key = `${agent}\0${filePath}`, hit = SHARED_TOKEN_CACHE.get(key);
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.tokens;
    if (agent === "codex") {
      const val = parseCodexUsageTokens(filePath, st.size);
      setBounded(SHARED_TOKEN_CACHE, MAX_FILE_CACHE, key, { size: st.size, mtimeMs: st.mtimeMs, tokens: val });
      return val;
    }
    // Claude and Pi transcripts are append-only while a session runs: resume from the last parse.
    const parse = agent === "claude" ? parseClaudeUsageTokensIncremental : parsePiUsageTokensIncremental;
    const { tokens, state } = parse(filePath, hit?.state ?? null);
    SHARED_TOKEN_CACHE.delete(key);
    setBounded(SHARED_TOKEN_CACHE, MAX_FILE_CACHE, key, { size: st.size, mtimeMs: st.mtimeMs, tokens, state });
    return tokens;
  }

  private matchTranscriptFile(
    agent: "claude" | "codex" | "pi",
    files: readonly IndexedFile[],
    r: TranscriptRoundInput,
    startMs: number,
    endMs: number,
    accept: (f: IndexedFile) => boolean,
    requireVerifiedMatch = false,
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
    if (requireVerifiedMatch) return { file: null, verifiedSessionId: null };
    const closest = pickClosest(files, startMs, accept);
    if (!closest) return { file: null, verifiedSessionId: null };
    const allowUnverifiedSession = !stored && inWindow.length === 1 && closest.startMs >= startMs - 15_000;
    return { file: closest, verifiedSessionId: allowUnverifiedSession ? (closest.sessionId ?? null) : null };
  }

  resolveCaseRoundTranscripts(
    worktreePath: string,
    rounds: readonly TranscriptRoundInput[],
    opts?: { readonly requireVerifiedMatch?: boolean },
  ): { readonly caseTokens: number | null; readonly roundTokens: readonly (number | null)[]; readonly roundSessionIds: readonly (string | null)[] } {
    if (!worktreePath || rounds.length === 0) {
      return { caseTokens: null, roundTokens: rounds.map(() => null), roundSessionIds: rounds.map(() => null) };
    }
    const targetNorm = canonicalSessionCwd(worktreePath), seen = new Set<string>();
    const sessionByTerminal = new Map<string, string>();
    const roundTokens: (number | null)[] = [], roundSessionIds: (string | null)[] = [];
    let total = 0, found = false;
    for (const r of rounds) {
      const ag = r.agent?.trim().toLowerCase(), startMs = Date.parse(r.startedAt);
      const endMs = r.endedAt ? Date.parse(r.endedAt) : Number.NaN;
      const handle = r.terminalHandle?.trim() || "";
      const inheritedSid = handle ? (sessionByTerminal.get(handle) ?? null) : null;
      if (!Number.isFinite(startMs) || inheritedSid) {
        roundTokens.push(null);
        roundSessionIds.push(inheritedSid);
        continue;
      }
      if (ag === "antigravity") {
        const agyId = this.matchAgySessionId(r, startMs, endMs, collectRoundNeedles(r));
        if (agyId && handle) sessionByTerminal.set(handle, agyId);
        roundTokens.push(null);
        roundSessionIds.push(agyId);
        continue;
      }
      if (ag !== "claude" && ag !== "codex" && ag !== "pi") {
        roundTokens.push(null);
        roundSessionIds.push(null);
        continue;
      }
      const listFiles = (st: DirScanState) => ag === "claude"
        ? this.listClaudeFiles(worktreePath, st)
        : ag === "pi"
          ? this.listPiFiles(worktreePath, st)
          : [0, -86_400_000, 86_400_000].flatMap((dt) => this.listCodexFilesForDate(new Date(startMs + dt), st));
      const accept = ag === "claude"
        ? (f: IndexedFile) => f.mtimeMs >= startMs - 60_000 && (!Number.isFinite(endMs) || f.startMs <= endMs + 60_000)
        : ag === "pi"
          ? (f: IndexedFile) => (f.requireCwdMatch ? f.cwdNorm === targetNorm : (f.cwdNorm ? f.cwdNorm === targetNorm : true)) && f.mtimeMs >= startMs - 60_000 && (!Number.isFinite(endMs) || f.startMs <= endMs + 60_000)
          : (f: IndexedFile) => f.cwdNorm === targetNorm;
      const requireVerified = opts?.requireVerifiedMatch === true;
      const scanState: DirScanState = { force: false, usedCache: false };
      let { file: matched, verifiedSessionId } = this.matchTranscriptFile(ag, listFiles(scanState), r, startMs, endMs, accept, requireVerified);
      if (!matched && scanState.usedCache) {
        ({ file: matched, verifiedSessionId } = this.matchTranscriptFile(ag, listFiles({ force: true, usedCache: false }), r, startMs, endMs, accept, requireVerified));
      }
      const resolvedSid = verifiedSessionId;
      if (resolvedSid && handle) sessionByTerminal.set(handle, resolvedSid);
      roundSessionIds.push(resolvedSid);
      if (!matched || seen.has(matched.path)) { roundTokens.push(null); continue; }
      seen.add(matched.path);
      const tok = this.getFileTokens(ag, matched.path);
      roundTokens.push(tok);
      if (tok !== null) { total += tok; found = true; }
    }
    return { caseTokens: found ? total : null, roundTokens, roundSessionIds };
  }
}

export function getSharedTranscriptTokenResolver(
  homeDir = homedir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): LocalTranscriptTokenResolver {
  const key = `${homeDir}\0${env["PI_CODING_AGENT_SESSION_DIR"] ?? ""}\0${env["PI_CODING_AGENT_DIR"] ?? ""}`;
  return SHARED_RESOLVERS.get(key) ?? setBounded(SHARED_RESOLVERS, 16, key, new LocalTranscriptTokenResolver(homeDir, env));
}
