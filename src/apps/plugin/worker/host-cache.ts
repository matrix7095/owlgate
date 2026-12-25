import type { HostKey, RepoKey } from "../host-key.js";

export interface CacheEntry<T> { readonly value: T; readonly atMs: number; readonly ttlMs: number }
/** What a read gives back to the caller, and what the cache may keep of it. Leave `store` out when the read failed. */
export interface CacheRead<T, R> { readonly reply: R; readonly store?: { readonly value: T; readonly ttlMs?: number } }

/**
 * Answers that were read from a host, by host or by repository. One read runs at a time for each key. A read that was
 * replaced by a forced one, or whose key was dropped meanwhile, still answers its caller but cannot change the cache.
 */
export class HostCache<K extends HostKey | RepoKey, T> {
  private readonly entries = new Map<K, CacheEntry<T>>();
  private readonly reads = new Map<K, Promise<unknown>>();

  constructor(private readonly ttlMs: number, private readonly now: () => number, private readonly onChange: () => void = () => {}) {}

  /** The last answer, however old it is. */
  peek(key: K): CacheEntry<T> | undefined { return this.entries.get(key); }
  fresh(key: K): CacheEntry<T> | undefined {
    const entry = this.entries.get(key), ageMs = entry ? this.now() - entry.atMs : -1;
    return entry && ageMs >= 0 && ageMs < entry.ttlMs ? entry : undefined;
  }
  all(): ReadonlyMap<K, CacheEntry<T>> { return this.entries; }

  put(key: K, value: T, ttlMs = this.ttlMs): void {
    this.entries.set(key, { value, atMs: this.now(), ttlMs });
    this.onChange();
  }
  /** Takes an entry from storage. What was read since the start is newer. */
  seed(key: K, entry: CacheEntry<T>): void { if (!this.entries.has(key)) this.entries.set(key, entry); }
  drop(matches: (key: K) => boolean): void {
    for (const key of this.reads.keys()) if (matches(key)) this.reads.delete(key);
    const gone = [...this.entries.keys()].filter(matches);
    for (const key of gone) this.entries.delete(key);
    if (gone.length > 0) this.onChange();
  }

  /** Joins the read that is on its way, or starts one. With `force` it always starts one, and the older read loses its say. */
  read<R>(key: K, force: boolean, run: () => Promise<CacheRead<T, R>>): Promise<R> {
    const running = force ? undefined : this.reads.get(key);
    if (running) return running as Promise<R>;
    const isCurrent = () => this.reads.get(key) === reading;
    const reading: Promise<R> = Promise.resolve().then(run).then(({ reply, store }) => {
      if (store && isCurrent()) this.put(key, store.value, store.ttlMs);
      return reply;
    }).finally(() => { if (isCurrent()) this.reads.delete(key); });
    this.reads.set(key, reading);
    return reading;
  }
}
