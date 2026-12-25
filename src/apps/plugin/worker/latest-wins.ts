interface Waiting<T, R> { value: T; /** Belongs to the newest caller, because it also words the answer. */ write: (value: T) => Promise<R>; readonly answer: Array<(result: R) => void>; readonly fail: Array<(err: unknown) => void> }

/** Sets a switch. While one write runs, only the newest value waits, because the ones between do not matter any more. */
export class LatestWins<T, R extends { readonly ok: boolean }> {
  private waiting: Waiting<T, R> | null = null;
  private isRunning = false;
  constructor(private readonly isSame: (a: T, b: T) => boolean) {}

  set(value: T, write: (value: T) => Promise<R>): Promise<R> {
    return new Promise((answer, fail) => {
      this.waiting = { answer: [], fail: [], ...this.waiting, value, write };
      this.waiting.answer.push(answer);
      this.waiting.fail.push(fail);
      if (!this.isRunning) void this.drain();
    });
  }
  private async drain(): Promise<void> {
    let done: { readonly value: T; readonly result: R } | null = null;
    this.isRunning = true;
    for (let next = this.take(); next; next = this.take()) {
      try {
        const result: R = done && this.isSame(done.value, next.value) ? done.result : await next.write(next.value);
        // A write can take effect and still lose its answer. So after a failure nobody knows how the switch stands.
        done = result.ok ? { value: next.value, result } : null;
        for (const give of next.answer) give(result);
      } catch (err) {
        done = null;
        for (const give of next.fail) give(err);
      }
    }
    this.isRunning = false;
  }
  private take(): Waiting<T, R> | null {
    const next = this.waiting;
    this.waiting = null;
    return next;
  }
}
