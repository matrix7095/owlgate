/** Stops the clock and collects timers, so the panel draws the same on every run. */
let timers: (() => void)[] = [];
export const FakeTime = {
  install(now: number): void {
    const RealDate = Date;
    globalThis.Date = class extends RealDate {
      constructor(...args: [] | [number]) { super(...(args.length ? args : [now]) as [number]); }
      static override now(): number { return now; }
    } as DateConstructor;
    globalThis.setTimeout = ((fn: () => void) => { timers.push(fn); return timers.length; }) as unknown as typeof setTimeout;
    globalThis.setInterval = (() => 0) as unknown as typeof setInterval;
    globalThis.clearTimeout = ((id: number) => { if (id) timers[id - 1] = () => {}; }) as typeof clearTimeout;
    globalThis.clearInterval = (() => {}) as typeof clearInterval;
  },
  /** Runs what waits now. Timers that this starts stay for the next call. */
  runTimers(): void { const due = timers; timers = []; for (const run of due) run(); },
};
