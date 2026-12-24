import type { HostKey } from "../host-key.js";
import type { CacheRead, HostCache } from "./host-cache.js";

export interface AnswerRequest { readonly hostId: HostKey; /** Asks the host, whatever is known. */ readonly force: boolean; /** Never asks the host. */ readonly cachedOnly: boolean }
interface Known<T, R> { readonly describe: (value: T) => R; /** The answer when nothing is known and the host may not be asked. */ readonly unknown: R }
type Answer<R> = R & { readonly cached?: boolean };

/** What the cache can answer to a list request of the panel. Null when the host has to be asked. */
export function answerKnown<T, R extends object>(cache: HostCache<HostKey, T>, { hostId, force, cachedOnly }: AnswerRequest, { describe, unknown }: Known<T, R>): Answer<R> | null {
  const known = cachedOnly ? cache.peek(hostId) : force ? undefined : cache.fresh(hostId);
  if (known) return { ...describe(known.value), cached: true };
  return cachedOnly ? { ...unknown, cached: false } : null;
}
export async function answerFrom<T, R extends object>(cache: HostCache<HostKey, T>, request: AnswerRequest, source: Known<T, R> & { readonly ask: () => Promise<CacheRead<T, R>> }): Promise<Answer<R>> {
  return answerKnown(cache, request, source) ?? cache.read(request.hostId, request.force, source.ask);
}
