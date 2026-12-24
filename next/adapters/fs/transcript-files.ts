import fs from "node:fs";
import { basename, join, resolve } from "node:path";
import { expandLeadingTilde } from "./path.js";
import { canonicalSessionCwd, parsePiHeader, readSliceUtf8 } from "./session-token-parsers.js";
import { BoundedMap, StatCache } from "./stat-cache.js";

/** Lists the session transcripts that the agents leave on disk. */

export interface Transcript {
  readonly path: string; readonly startMs: number; readonly mtimeMs: number;
  readonly sessionId?: string; readonly cwd?: string;
  /** The folder is shared by projects, so a transcript without a working directory does not count. */
  readonly needsCwd?: true;
}
/** One look at the folders. A listing can come from the cache; `fresh` asks for a new one. */
export interface Scan { readonly fresh: boolean; usedCache: boolean }
type FileInfo = Pick<fs.Stats, "birthtimeMs" | "mtimeMs" | "size">;
interface Format { readonly id: string; readonly headBytes: number; readonly parse: (path: string, info: FileInfo, head: string) => Transcript | null }

const LIST_TTL_MS = 2_000, HEAD_BYTES = 16_384;
const HEADERS = new StatCache<Transcript | null>(2_048);
const LISTS = new BoundedMap<string, { readonly dirMtimeMs: number; readonly checkedAt: number; readonly lastMissAt: number; readonly items: readonly Transcript[] }>(128);

function loadTranscript({ id, headBytes, parse }: Format, path: string): Transcript | null {
  try {
    const info = fs.statSync(path, { throwIfNoEntry: false });
    return info?.isFile() ? HEADERS.read(`${id}\0${path}`, info, () => parse(path, info, readSliceUtf8(path, 0, headBytes))) : null;
  } catch { return null; }
}
const loadAll = (format: Format, paths: readonly string[]): readonly Transcript[] => paths.map((p) => loadTranscript(format, p)).filter((t) => t !== null);

function pathsIn(dir: string, pathOf: (name: string) => string | null): readonly string[] {
  try { return fs.readdirSync(dir).map(pathOf).filter((p) => p !== null); } catch { return []; }
}

/** The folder's own time does not change when a transcript grows, so a cached listing checks its files again after a while. */
function listFolder(format: Format, dir: string, scan: Scan, pathOf: (name: string) => string | null): readonly Transcript[] {
  const info = fs.statSync(dir, { throwIfNoEntry: false });
  if (!info?.isDirectory()) return [];
  const key = `${format.id}\0${dir}`, dirMtimeMs = info.mtimeMs, now = Date.now(), found = LISTS.get(key), cached = found?.dirMtimeMs === dirMtimeMs ? found : undefined;
  const keep = (items: readonly Transcript[], lastMissAt: number) => {
    LISTS.set(key, { dirMtimeMs, checkedAt: now, lastMissAt, items });
    return items;
  };
  if (cached && !scan.fresh) {
    scan.usedCache = true;
    return now - cached.checkedAt < LIST_TTL_MS ? cached.items : keep(loadAll(format, cached.items.map((t) => t.path)), cached.lastMissAt);
  }
  if (cached && now - cached.lastMissAt < LIST_TTL_MS) return cached.items;
  const items = loadAll(format, pathsIn(dir, pathOf)), isSame = cached?.items.length === items.length && items.every((t, i) => t.path === cached.items[i]!.path);
  return keep(items, scan.fresh && isSame ? now : 0);
}
const listJsonl = (format: Format, dir: string, scan: Scan) => listFolder(format, dir, scan, (name) => (name.endsWith(".jsonl") ? join(dir, name) : null));

const matchIn = (text: string, re: RegExp): string | undefined => re.exec(text)?.[1]?.trim() || undefined;
const timeIn = (head: string, key: string): number | undefined => {
  const text = new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`).exec(head)?.[1];
  return text === undefined ? undefined : Date.parse(text);
};
const optional = (sessionId: string | undefined, cwd?: string) => ({ ...(sessionId ? { sessionId } : {}), ...(cwd ? { cwd } : {}) });

const CLAUDE: Format = { id: "claude", headBytes: HEAD_BYTES, parse: (path, { birthtimeMs, mtimeMs }, head) => {
  const startMs = timeIn(head, "timestamp") ?? birthtimeMs;
  return Number.isFinite(startMs) ? { path, startMs, mtimeMs, ...optional(matchIn(head, /"sessionId"\s*:\s*"([^"]+)"/) ?? /([^\\/]+)\.jsonl$/.exec(path)?.[1]) } : null;
} };
const CODEX: Format = { id: "codex", headBytes: HEAD_BYTES, parse: (path, { mtimeMs }, head) => {
  const startMs = timeIn(head, "timestamp") ?? Number.NaN, cwd = /"cwd"\s*:\s*"([^"]+)"/.exec(head)?.[1];
  if (cwd === undefined || !Number.isFinite(startMs)) return null;
  const sessionId = matchIn(head, /"(?:session_id|id)"\s*:\s*"([^"]+)"/) ?? /([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i.exec(path)?.[1];
  return { path, startMs, mtimeMs, ...optional(sessionId), cwd: canonicalSessionCwd(cwd) };
} };
const pi = (needsCwd: boolean): Format => ({ id: needsCwd ? "pi:shared" : "pi", headBytes: HEAD_BYTES, parse: (path, { birthtimeMs, mtimeMs }, head) => {
  const { sessionId, timestampMs, cwdNorm } = parsePiHeader(path, head), startMs = Number.isFinite(timestampMs) ? timestampMs : birthtimeMs;
  return Number.isFinite(startMs) ? { path, startMs, mtimeMs, ...optional(sessionId, cwdNorm), ...(needsCwd ? { needsCwd } : {}) } : null;
} });
const PI = pi(false), PI_SHARED = pi(true);

const ANTIGRAVITY_LOG = [".system_generated", "logs", "transcript.jsonl"];
const ANTIGRAVITY: Format = { id: "antigravity", headBytes: 512, parse: (path, { birthtimeMs, mtimeMs }, head) => {
  const created = timeIn(head, "created_at") ?? Number.NaN;
  return { path, startMs: Number.isFinite(created) ? created : birthtimeMs > 0 ? birthtimeMs : mtimeMs, mtimeMs, sessionId: basename(resolve(path, "../../..")) };
} };

export interface TranscriptHome { readonly homeDir: string; readonly env: Readonly<Record<string, string | undefined>> }

export const listClaude = ({ homeDir }: TranscriptHome, worktreePath: string, scan: Scan): readonly Transcript[] =>
  listJsonl(CLAUDE, join(homeDir, ".claude", "projects", worktreePath.replace(/[^a-zA-Z0-9-]/g, "-")), scan);

/** Codex keeps a folder for each day. The day before and after also count, because a session can start near midnight. */
export const listCodex = ({ homeDir }: TranscriptHome, aroundMs: number, scan: Scan): readonly Transcript[] => [0, -86_400_000, 86_400_000].flatMap((shift) => {
  const day = new Date(aroundMs + shift), pad = (n: number) => String(n).padStart(2, "0");
  return listJsonl(CODEX, join(homeDir, ".codex", "sessions", `${day.getFullYear()}/${pad(day.getMonth() + 1)}/${pad(day.getDate())}`), scan);
});

export function listPi({ homeDir, env }: TranscriptHome, worktreePath: string, scan: Scan): readonly Transcript[] {
  const isAbsolutePath = /^[A-Za-z]:[\\/]/.test(worktreePath) || worktreePath.startsWith("/"), root = isAbsolutePath ? worktreePath.replace(/[\\/]+$/, "") || worktreePath : resolve(worktreePath);
  const folder = join("sessions", `--${root.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`);
  const dirFrom = (name: string) => env[name]?.trim() ? expandLeadingTilde(env[name]!, homeDir) : null;
  const agentDir = dirFrom("PI_CODING_AGENT_DIR"), shared = dirFrom("PI_CODING_AGENT_SESSION_DIR");
  const own = [...(agentDir ? [join(agentDir, folder)] : []), join(homeDir, ".pi", "agent", folder)];
  const listed = [...new Set([...(shared ? [shared] : []), ...own])].flatMap((dir) => listJsonl(own.includes(dir) ? PI : PI_SHARED, dir, scan));
  const seen = new Set<string>();
  return listed.filter(({ path }) => !seen.has(path) && seen.add(path));
}

const antigravityRoot = ({ homeDir }: TranscriptHome): string => join(homeDir, ".gemini", "antigravity-cli", "brain");
export const hasAntigravitySession = (home: TranscriptHome, sessionId: string): boolean => fs.existsSync(join(antigravityRoot(home), sessionId, ...ANTIGRAVITY_LOG));
export const listAntigravity = (home: TranscriptHome, scan: Scan): readonly Transcript[] =>
  listFolder(ANTIGRAVITY, antigravityRoot(home), scan, (name) => (name.startsWith(".") ? null : join(antigravityRoot(home), name, ...ANTIGRAVITY_LOG))).toSorted((a, b) => b.startMs - a.startMs);
