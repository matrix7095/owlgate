/** How long a round spent in each phase. */
const PHASES = ["queue", "start", "worker", "validation", "publish"] as const;
type Phase = typeof PHASES[number];

export class ReviewTiming {
  readonly ms: Partial<Record<Phase, number>> = {};
  attempts = 0;
  #since = performance.now();
  #phase: Phase | undefined;

  /** Ends the current phase and starts the next one, if any. */
  enter(next?: Phase): void {
    const now = performance.now();
    if (this.#phase) this.ms[this.#phase] = (this.ms[this.#phase] ?? 0) + Math.round(now - this.#since);
    if (next === "start") this.attempts += 1;
    this.#phase = next;
    this.#since = now;
  }
}

/** Adds up the stored phases of many rounds. A stored value that is not a plausible duration is left out. */
export function phaseSummary() {
  const totals = PHASES.map((phase) => ({ phase, samples: 0, totalMs: 0 }));
  return {
    totals,
    add(stored: unknown): void {
      if (!stored || typeof stored !== "object") return;
      for (const total of totals) {
        const ms = (stored as Record<string, unknown>)[total.phase];
        if (typeof ms !== "number" || !Number.isSafeInteger(ms) || ms < 0) continue;
        total.samples += 1;
        total.totalMs += ms;
      }
    },
  };
}
