import fs from "node:fs";
import { homedir } from "node:os";
import type { RoundRecord } from "../../ports/store.js";
import { canonicalSessionCwd, type JsonlUsageState, parseClaudeUsageTokensIncremental, parseCodexUsageTokens, parsePiUsageTokensIncremental, readSliceUtf8 } from "./session-token-parsers.js";
import { BoundedMap, StatCache } from "./stat-cache.js";
import { hasAntigravitySession, listAntigravity, listClaude, listCodex, listPi, type Scan, type Transcript, type TranscriptHome } from "./transcript-files.js";
import { type Match, matchAntigravity, matchTranscript, overlaps, type RoundSearch, searchFor, type TranscriptRoundInput } from "./transcript-match.js";

export type { TranscriptRoundInput } from "./transcript-match.js";

export function computeRoundsDurationMs(
  rounds: readonly Pick<RoundRecord, "startedAt" | "endedAt" | "agent" | "result">[],
  opts: { readonly running?: boolean; readonly nowMs?: number } = {},
): number | null {
  const nowMs = opts.nowMs ?? Date.now();
  const measured = rounds.map(({ startedAt, endedAt }, i) => (endedAt ? Date.parse(endedAt) : opts.running && i === rounds.length - 1 ? nowMs : Number.NaN) - Date.parse(startedAt)).filter((ms) => ms > 0);
  return measured.length > 0 ? measured.reduce((a, b) => a + b, 0) : null;
}

type TokenAgent = "claude" | "codex" | "pi";
const isTokenAgent = (agent: string | undefined): agent is TokenAgent => agent === "claude" || agent === "codex" || agent === "pi";
const NAME_BYTES = { claude: 65_536, pi: 65_536, codex: 262_144, antigravity: 32_768 } as const;
const PREFIXES = new StatCache<string>(2_048), TOKENS = new StatCache<{ readonly tokens: number | null; readonly state: JsonlUsageState | null }>(2_048);

function readPrefix(path: string, bytes: number): string {
  const info = fs.statSync(path, { throwIfNoEntry: false });
  if (!info?.isFile()) return "";
  return PREFIXES.read(`${path}\0${bytes}`, info, () => { try { return readSliceUtf8(path, 0, bytes); } catch { return ""; } });
}

function countTokens(agent: TokenAgent, path: string): number | null {
  const info = fs.statSync(path, { throwIfNoEntry: false }), key = `${agent}\0${path}`;
  if (!info?.isFile()) return null;
  return TOKENS.read(key, info, () => {
    if (agent === "codex") return { tokens: parseCodexUsageTokens(path, info.size), state: null };
    // Claude and Pi transcripts are append-only while a session runs: resume from the last parse.
    return (agent === "claude" ? parseClaudeUsageTokensIncremental : parsePiUsageTokensIncremental)(path, TOKENS.last(key)?.state ?? null);
  }).tokens;
}

/** Looks in the cached listings first, and lists the folders again when that finds nothing. */
function findInScans<T>(find: (scan: Scan) => T | null): T | null {
  const scan: Scan = { fresh: false, usedCache: false };
  return find(scan) ?? (scan.usedCache ? find({ fresh: true, usedCache: false }) : null);
}

interface FoundRound { readonly sessionId: string | null; readonly source?: { readonly agent: TokenAgent; readonly path: string } }
export interface CaseTranscripts { readonly caseTokens: number | null; readonly roundTokens: readonly (number | null)[]; readonly roundSessionIds: readonly (string | null)[] }

export class LocalTranscriptTokenResolver {
  private readonly home: TranscriptHome;

  constructor(homeDir = homedir(), env: Readonly<Record<string, string | undefined>> = process.env) { this.home = { homeDir, env }; }

  private listFor(agent: TokenAgent, worktreePath: string, round: RoundSearch, scan: Scan): readonly Transcript[] {
    const cwd = canonicalSessionCwd(worktreePath);
    if (agent === "codex") return listCodex(this.home, round.startMs, scan).filter((t) => t.cwd === cwd);
    if (agent === "claude") return listClaude(this.home, worktreePath, scan).filter((t) => overlaps(t, round));
    return listPi(this.home, worktreePath, scan).filter((t) => (t.cwd ? t.cwd === cwd : !t.needsCwd) && overlaps(t, round));
  }

  private findRound(input: TranscriptRoundInput, worktreePath: string, onlyCertain: boolean): FoundRound {
    const agent = input.agent?.trim().toLowerCase(), round = searchFor(input);
    const mentionedIn = (bytes: number) => ({ path }: Transcript) => {
      const text = readPrefix(path, bytes);
      return round.names.some((name) => text.includes(name));
    };
    if (agent === "antigravity") {
      if (round.storedId && hasAntigravitySession(this.home, round.storedId)) return { sessionId: round.storedId };
      return { sessionId: round.names.length > 0 ? findInScans((scan) => matchAntigravity(listAntigravity(this.home, scan), round, mentionedIn(NAME_BYTES.antigravity))) : null };
    }
    if (!isTokenAgent(agent)) return { sessionId: null };
    const match = findInScans<Match>((scan) => matchTranscript(this.listFor(agent, worktreePath, round, scan), round, mentionedIn(NAME_BYTES[agent]), onlyCertain));
    return match ? { sessionId: match.sessionId, source: { agent, path: match.transcript.path } } : { sessionId: null };
  }

  /** The tokens and the session of each round. Rounds in one terminal share a session, and a transcript counts once. */
  resolveCaseRoundTranscripts(worktreePath: string, rounds: readonly TranscriptRoundInput[], opts?: { readonly requireVerifiedMatch?: boolean }): CaseTranscripts {
    const sessionOf = new Map<string, string>(), counted = new Set<string>();
    const found = rounds.map((round): { readonly sessionId: string | null; readonly tokens: number | null } => {
      const terminal = round.terminalHandle?.trim() || "", inherited = sessionOf.get(terminal) ?? null;
      if (!worktreePath || inherited || !Number.isFinite(Date.parse(round.startedAt))) return { sessionId: inherited, tokens: null };
      const { sessionId, source } = this.findRound(round, worktreePath, opts?.requireVerifiedMatch === true);
      if (sessionId && terminal) sessionOf.set(terminal, sessionId);
      if (!source || counted.has(source.path)) return { sessionId, tokens: null };
      counted.add(source.path);
      return { sessionId, tokens: countTokens(source.agent, source.path) };
    });
    const roundTokens = found.map((f) => f.tokens), known = roundTokens.filter((t) => t !== null);
    return { caseTokens: known.length > 0 ? known.reduce((a, b) => a + b, 0) : null, roundTokens, roundSessionIds: found.map((f) => f.sessionId) };
  }
}

const RESOLVERS = new BoundedMap<string, LocalTranscriptTokenResolver>(16);
export function getSharedTranscriptTokenResolver(homeDir = homedir(), env: Readonly<Record<string, string | undefined>> = process.env): LocalTranscriptTokenResolver {
  const key = `${homeDir}\0${env["PI_CODING_AGENT_SESSION_DIR"] ?? ""}\0${env["PI_CODING_AGENT_DIR"] ?? ""}`, found = RESOLVERS.get(key) ?? new LocalTranscriptTokenResolver(homeDir, env);
  if (!RESOLVERS.has(key)) RESOLVERS.set(key, found);
  return found;
}
