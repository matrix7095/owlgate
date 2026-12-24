import type { CacheRead, HostCache } from "./host-cache.js";

export interface AnswerRequest { readonly hostId: string; /** Asks the host, whatever is known. */ readonly force: boolean; /** Never asks the host. */ readonly cachedOnly: boolean }
interface Source<T, R> { readonly describe: (value: T) => R; /** The answer when nothing is known and the host may not be asked. */ readonly unknown: R; readonly ask: () => Promise<CacheRead<T, R>> }

/** Answers a list request of the panel from the cache, or asks the host. */
export async function answerFrom<T, R extends object>(cache: HostCache<T>, { hostId, force, cachedOnly }: AnswerRequest, { describe, unknown, ask }: Source<T, R>): Promise<R & { readonly cached?: boolean }> {
  const known = cachedOnly ? cache.peek(hostId) : force ? undefined : cache.fresh(hostId);
  if (known) return { ...describe(known.value), cached: true };
  return cachedOnly ? { ...unknown, cached: false } : cache.read(hostId, force, ask);
}
