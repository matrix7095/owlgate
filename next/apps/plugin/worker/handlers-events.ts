import type { OrcaWorkerApi } from "orca/worker";
import type { SupportedLocale } from "../i18n/index.js";
import type { NewLogEntry } from "./diagnostics-log.js";
import { watchTools } from "./tool-hook.js";

/** The old way to call `watchTools`. It goes away with its last importer in tests/. */
interface OldContext {
  readonly orca: Pick<OrcaWorkerApi, "host" | "hooks">; readonly state: { readonly workerDisposed: boolean; readonly currentLocale: SupportedLocale }; readonly localDbOpts: { readonly v1DbPath?: string };
  readonly storage: { logDiag(entry: NewLogEntry): void }; readonly wtIdx: { readonly workspacePathById: ReadonlyMap<string, string> }; trackDisposable(disposable: unknown): void;
}
export function registerToolBeforeHook({ orca, state, localDbOpts, storage, wtIdx, trackDisposable }: OldContext): void {
  watchTools({ orca, session: { isDisposed: state.workerDisposed, locale: state.currentLocale }, index: { pathOf: (id) => wtIdx.workspacePathById.get(id) }, log: { add: (entry) => storage.logDiag(entry) }, ...localDbOpts }, trackDisposable);
}
