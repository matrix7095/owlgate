const phases = ["queue", "start", "worker", "validation", "publish"] as const;
type Phase = typeof phases[number];

export class ReviewTiming {
  readonly ms: Partial<Record<Phase, number>> = {};
  attempts = 0;
  private since = performance.now();
  private phase: Phase | undefined;

  enter(next?: Phase) {
    const now = performance.now();
    if (this.phase) this.ms[this.phase] = (this.ms[this.phase] ?? 0) + Math.round(now - this.since);
    if (next === "start") this.attempts++;
    this.phase = next;
    this.since = now;
  }
}

export function phaseSummary() {
  const totals = phases.map(phase => ({ phase, samples: 0, totalMs: 0 }));
  return {
    totals,
    add(raw: unknown) {
      if (!raw || typeof raw !== "object") return;
      for (const item of totals) {
        const value = (raw as Record<string, unknown>)[item.phase];
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) continue;
        item.samples++;
        item.totalMs += value;
      }
    },
  };
}
