export const sleep = (ms: number, { unref = false }: { readonly unref?: boolean } = {}): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (unref) timer.unref();
  });

/** Rejects at the deadline. The work itself goes on, because Orca has no way to take a call back. */
export async function withCallTimeout<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  const ms = Math.max(50, Math.round(timeoutMs));
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms).unref(); })]);
  } finally { clearTimeout(timer); }
}

/** The wait before the next read: short at first, then longer, because each read crosses the network. */
export function computePollSleepMs(attempt: number, elapsedMs: number, baseIntervalMs: number): number {
  if (baseIntervalMs < 100) return Math.max(0, baseIntervalMs);
  if (attempt <= 1) return Math.min(attempt <= 0 ? 80 : 150, baseIntervalMs);
  return elapsedMs < 1_100 ? 300 : elapsedMs < 3_500 ? 600 : 1_000;
}
