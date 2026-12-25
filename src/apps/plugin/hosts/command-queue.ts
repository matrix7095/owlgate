import type { EnvCommandPriority } from "./types.js";

/** Runs one command at a time on a host: two commands in one terminal would mix their output. What the owner waits for goes first. */
export class CommandQueue {
  private readonly waiting: Readonly<Record<EnvCommandPriority, Array<() => Promise<void>>>> = { high: [], low: [] };
  private running = false;
  get isBusy(): boolean { return this.running; }

  add<T>(work: () => Promise<T>, priority: EnvCommandPriority): Promise<T> {
    return new Promise((resolve, reject) => {
      this.waiting[priority].push(() => Promise.resolve().then(work).then(resolve, reject));
      this.next();
    });
  }
  private next(): void {
    if (this.running) return;
    const job = this.waiting.high.shift() ?? this.waiting.low.shift();
    if (!job) return;
    this.running = true;
    void job().finally(() => { this.running = false; this.next(); });
  }
}
