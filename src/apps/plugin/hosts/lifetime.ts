import { setMaxListeners } from "node:events";
import { runOrcaJson as callOrca, type RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import { withCallTimeout } from "./wait.js";

/**
 * The connections to other hosts end when the plugin is unloaded or reset. Work that began before that must not open or read
 * another terminal, and a terminal that opens too late must be closed. So each piece of work keeps the epoch in which it began.
 */
let epoch = 0, isOff = false, scope = newScope();
const creating = new Set<Promise<void>>(), closing = new Set<Promise<void>>();

function newScope(): AbortController {
  const controller = new AbortController();
  setMaxListeners(0, controller.signal);
  return controller;
}

export const currentEpoch = (): number => epoch;
export const isTransportOff = (): boolean => isOff;
export const isOver = (startEpoch: number): boolean => isOff || epoch !== startEpoch;
export function activateSyncTerminals(): void { isOff = false; }

/** Calls Orca on this host. The call is cut off when the plugin is unloaded. */
export const runOrcaJson: RunOrcaJson = (bin, args, timeoutMs) => callOrca(bin, args, timeoutMs, scope.signal);

/** Ends the epoch. With `isUnloading`, calls that are still running are cut off too. */
export function endEpoch(isUnloading: boolean): void {
  epoch += 1;
  if (!isUnloading) return;
  const ended = scope;
  [isOff, scope] = [true, newScope()];
  ended.abort();
}

const settled = (work: Promise<unknown>): Promise<void> => work.then(() => undefined, () => undefined);
function track(list: Set<Promise<void>>, work: Promise<unknown>): Promise<void> {
  const done = settled(work);
  list.add(done);
  void done.finally(() => list.delete(done));
  return done;
}
/** A close is not waited for. It is remembered, so that the plugin does not unload before it has gone out. */
export const trackClose = (work: Promise<unknown>): Promise<void> => track(closing, work);
export function trackCreate<T>(work: Promise<T>): Promise<T> {
  void track(creating, work);
  return work;
}
export const pendingCloses = (): readonly Promise<void>[] => [...closing];
/** Waits for terminals that are being opened: until then nobody knows their names. */
export async function waitForCreates(timeoutMs: number): Promise<void> {
  if (creating.size > 0) await withCallTimeout(Promise.all(creating), timeoutMs, "opening terminals").catch(() => {});
}
