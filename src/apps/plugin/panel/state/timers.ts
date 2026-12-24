import { read, type ReadonlyAtom } from "orca";

type Handle = ReturnType<typeof setTimeout>;
/** A timer that can wait for one thing at a time. It never keeps the process alive. */
export class Timer {
  private handle: Handle | undefined;
  get isRunning(): boolean { return this.handle !== undefined; }
  start(run: () => void, ms: number): void {
    this.stop();
    this.keep(setTimeout(() => {
      this.handle = undefined;
      run();
    }, ms));
  }
  repeat(run: () => void, ms: number): void {
    this.stop();
    this.keep(setInterval(run, ms));
  }
  stop(): void {
    clearTimeout(this.handle);
    this.handle = undefined;
  }
  private keep(handle: Handle): void {
    this.handle = handle;
    // The panel runs in a browser, where a handle is a number.
    if (typeof handle === "object") handle.unref?.();
  }
}

/** Says if the owner can see the panel. Orca gives the atom when it opens the panel. */
export const visibility = {
  atom: null as ReadonlyAtom<boolean> | null,
  isVisible(): boolean { try { return Boolean(this.atom && read(this.atom)); } catch { return false; } },
};

export const timers = { loading: new Timer(), follow: new Timer(), keepAlive: new Timer(), remoteRefresh: new Timer(), clock: new Timer() };
