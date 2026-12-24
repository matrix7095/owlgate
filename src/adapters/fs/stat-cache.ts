export interface FileStamp { readonly size: number; readonly mtimeMs: number }

/** A map that drops its oldest entry when it is full. */
export class BoundedMap<K, V> extends Map<K, V> {
  private readonly max: number;
  constructor(max: number) {
    super();
    this.max = max;
  }
  override set(key: K, value: V): this {
    this.delete(key);
    if (this.size >= this.max) this.delete(this.keys().next().value!);
    return super.set(key, value);
  }
}

/** What was read from a file, for as long as its size and time do not change. */
export class StatCache<V> {
  private readonly entries: BoundedMap<string, { readonly stamp: FileStamp; readonly value: V }>;
  constructor(max: number) { this.entries = new BoundedMap(max); }

  /** The value from the last read, also when the file has changed since. */
  last(key: string): V | undefined { return this.entries.get(key)?.value; }

  read(key: string, { size, mtimeMs }: FileStamp, load: () => V): V {
    const hit = this.entries.get(key);
    if (hit && hit.stamp.size === size && hit.stamp.mtimeMs === mtimeMs) return hit.value;
    const value = load();
    this.entries.set(key, { stamp: { size, mtimeMs }, value });
    return value;
  }
}
