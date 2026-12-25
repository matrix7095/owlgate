import { type Agent, request } from "node:https";
import { LOOPBACK } from "./forward-config.js";
import { REVISION, WAIT } from "./delta.js";

/** Asks another host to answer when its status changes, so that the panel need not ask again and again. */
const REQUEST_MS = 25_000, WATCH_MS = 65_000, RETRY_MS = 5_000;
/** An answer without a change that comes sooner is from a server that does not wait. */
const MIN_WAIT_MS = 15_000;

interface Watch { readonly path: string; readonly revision: string; until: number; readonly cancel: () => void }
/** The panel shows one project, so one watch at a time runs for all hosts. */
let active: { readonly owner: StatusWatch; readonly watch: Watch } | null = null;

export class StatusWatch {
  private retryAt = 0;
  constructor(private readonly agent: Agent, private readonly port: number) {}

  /** `notify` is called at most once, when the status is no longer the given `revision` or when nobody can tell. */
  wait(path: string, revision: string, notify: () => void, until = Date.now() + WATCH_MS): void {
    if (this.retryAt > Date.now()) return;
    if (active?.owner === this && active.watch.path === path && active.watch.revision === revision) {
      active.watch.until = until;
      return;
    }
    active?.owner.stop();
    const startedMs = Date.now(), req = request({ agent: this.agent, hostname: LOOPBACK, port: this.port, path, headers: { [WAIT]: revision }, signal: AbortSignal.timeout(REQUEST_MS) });
    const watch: Watch = { path, revision, until, cancel: () => req.destroy() }, isActive = () => active?.watch === watch;
    const finish = (hasChanged: boolean) => {
      if (!isActive()) return;
      active = null;
      if (hasChanged) notify();
    };
    active = { owner: this, watch };
    req.once("response", (res) => {
      res.on("error", () => finish(true)).resume();
      if (!isActive()) return;
      const isUnchanged = res.statusCode === 204 && res.headers[REVISION] === revision;
      finish(res.statusCode === 204 && !isUnchanged);
      if (isUnchanged && Date.now() < watch.until && Date.now() - startedMs >= MIN_WAIT_MS) this.wait(path, revision, notify, watch.until);
    });
    req.once("error", () => {
      if (!isActive()) return;
      this.retryAt = Date.now() + RETRY_MS;
      finish(true);
    });
    req.end();
  }

  stop(): void {
    if (active?.owner !== this) return;
    const { watch } = active;
    active = null;
    watch.cancel();
  }
  close(): void {
    this.stop();
    this.agent.destroy();
  }
}
