import { utf8ByteLength } from "../snapshot-persist.js";

/** Returned by a builder in place of a value: write nothing, or remove what is stored. */
export const KEEP_STORED = Symbol("keep"), REMOVE_STORED = Symbol("remove");

interface PluginStorage { set(key: string, value: unknown): Promise<unknown>; delete?(key: string): Promise<unknown> }
interface Slot { build: (() => unknown) | null; isScheduled: boolean; writing: Promise<void> | null }

/**
 * Writes to the storage of the plugin. Changes that follow each other quickly become one write, and one key is never written twice at
 * the same time. Nothing is written before the stored state has been read, because that would lose it.
 */
export class PersistQueue {
  private readonly slots = new Map<string, Slot>();
  private isClosed = false;

  constructor(private readonly storage: PluginStorage, private readonly whenRead: () => Promise<void>, private readonly onFailure: (key: string, bytes: number | null, message: string) => void) {}

  /** `build` runs when the value is written, so it gives the newest state. */
  add(key: string, build: () => unknown): void {
    if (this.isClosed) return;
    const slot = this.slots.get(key) ?? { build: null, isScheduled: false, writing: null };
    this.slots.set(key, slot);
    slot.build = build;
    if (slot.isScheduled || slot.writing) return;
    slot.isScheduled = true;
    queueMicrotask(() => {
      slot.isScheduled = false;
      if (!this.isClosed) this.write(key, slot);
    });
  }

  /** Writes all that is waiting. What a builder adds meanwhile is written too. */
  async flush(): Promise<void> {
    for (;;) {
      for (const [key, slot] of this.slots) this.write(key, slot);
      const writing = [...this.slots.values()].flatMap((slot) => slot.writing ?? []);
      if (writing.length === 0) return;
      await Promise.all(writing);
    }
  }
  close(): void { this.isClosed = true; }

  private write(key: string, slot: Slot): void {
    const { build } = slot;
    if (slot.writing || !build) return;
    slot.build = null;
    slot.writing = this.store(key, build).finally(() => {
      slot.writing = null;
      if (!this.isClosed) this.write(key, slot);
    });
  }

  private async store(key: string, build: () => unknown): Promise<void> {
    let written: unknown;
    try {
      await this.whenRead();
      const value = build();
      if (value === KEEP_STORED) return;
      if (value !== REMOVE_STORED) await this.storage.set(key, written = value);
      else await (this.storage.delete ? this.storage.delete(key) : this.storage.set(key, null));
    } catch (err) { this.onFailure(key, written === undefined ? null : sizeOf(written), err instanceof Error ? err.message : String(err)); }
  }
}

function sizeOf(value: unknown): number {
  try { return utf8ByteLength(JSON.stringify(value) ?? ""); } catch { return -1; }
}
