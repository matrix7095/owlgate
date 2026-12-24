import type { RoundRecord } from "../../ports/store.js";
import type { Transcript } from "./transcript-files.js";

/** Finds the transcript of a round. Nothing here reads a file, except through `mentions`. */

const NEAR_MS = 120_000, SLACK_MS = 60_000, EARLY_MS = 15_000, MAX_CANDIDATES = 6, MAX_ANTIGRAVITY = 40;

export type TranscriptRoundInput = Pick<RoundRecord, "agent" | "startedAt" | "endedAt" | "sessionId" | "terminalHandle"> & { readonly orcaTaskId?: string | null; readonly orcaDispatchId?: string | null };
/** `endMs` is not a number while the round runs. */
export interface RoundSearch { readonly storedId: string; readonly names: readonly string[]; readonly startMs: number; readonly endMs: number }
/** True when the start of the transcript has one of the round's own names in it. */
type Mentions = (transcript: Transcript) => boolean;
export interface Match { readonly transcript: Transcript; /** Only when it is certain enough to resume the session. */ readonly sessionId: string | null }

export const searchFor = (r: TranscriptRoundInput): RoundSearch => ({
  storedId: r.sessionId?.trim() || "", startMs: Date.parse(r.startedAt), endMs: r.endedAt ? Date.parse(r.endedAt) : Number.NaN,
  names: [...new Set([r.orcaTaskId, r.terminalHandle, r.orcaDispatchId].map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean))],
});

const lastKnownMs = ({ startMs, endMs }: RoundSearch): number => (Number.isFinite(endMs) ? endMs : startMs);
const byDistance = (to: number, key: "startMs" | "mtimeMs") => (a: Transcript, b: Transcript) => Math.abs(a[key] - to) - Math.abs(b[key] - to);

export const overlaps = (t: Transcript, { startMs, endMs }: RoundSearch): boolean => t.mtimeMs >= startMs - SLACK_MS && !(t.startMs > endMs + SLACK_MS);

/** A stored session id wins, then one of the round's names in the text, and then the one that started nearest to the round. */
export function matchTranscript(transcripts: readonly Transcript[], round: RoundSearch, mentions: Mentions, onlyCertain: boolean): Match | null {
  const { storedId, names, startMs } = round, stored = storedId ? transcripts.find((t) => t.sessionId === storedId) : undefined;
  if (stored) return { transcript: stored, sessionId: storedId };
  const near = transcripts.filter((t) => Math.abs(t.startMs - startMs) < NEAR_MS), isEarly = (t: Transcript) => t.startMs < startMs - EARLY_MS;
  if (names.length > 0) {
    const candidates = near.length > 0
      ? near.toSorted((a, b) => Number(isEarly(a)) - Number(isEarly(b)) || byDistance(startMs, "startMs")(a, b))
      : transcripts.filter((t) => overlaps(t, round)).sort(byDistance(lastKnownMs(round), "mtimeMs"));
    const named = candidates.slice(0, MAX_CANDIDATES).find(mentions);
    if (named) return { transcript: named, sessionId: named.sessionId ?? null };
  }
  const nearest = near.toSorted(byDistance(startMs, "startMs"))[0];
  if (onlyCertain || !nearest) return null;
  return { transcript: nearest, sessionId: !storedId && near.length === 1 && !isEarly(nearest) ? (nearest.sessionId ?? null) : null };
}

/** Antigravity can go on with an older conversation, so one that was only changed during the round also counts. */
export function matchAntigravity(transcripts: readonly Transcript[], round: RoundSearch, mentions: Mentions): string | null {
  const from = round.startMs - NEAR_MS, active = transcripts.filter((t) => t.mtimeMs >= from && !(t.startMs > round.endMs + NEAR_MS));
  const started = active.filter((t) => t.startMs >= from).sort(byDistance(round.startMs, "startMs")), reused = active.filter((t) => t.startMs < from).sort(byDistance(lastKnownMs(round), "mtimeMs"));
  return (started.slice(0, MAX_ANTIGRAVITY).find(mentions) ?? reused.slice(0, MAX_ANTIGRAVITY).find(mentions))?.sessionId ?? null;
}
