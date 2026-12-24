import type { OrcaToolBeforeEvent, OrcaWorkerApi } from "orca/worker";
import { evaluateToolBeforeHook } from "../hook.js";
import type { SupportedLocale } from "../i18n/index.js";
import type { NewLogEntry } from "./diagnostics-log.js";

interface Parts {
  readonly orca: Pick<OrcaWorkerApi, "host" | "hooks">; readonly session: { readonly isDisposed: boolean; readonly locale: SupportedLocale }; readonly index: { pathOf(workspaceId: string): string | undefined };
  readonly log: { add(entry: NewLogEntry): void }; readonly v1DbPath?: string | undefined;
}

/** Looks at each command that an agent wants to run. A push without a review gets a reminder, and a forced push to the main branch is refused. */
export function watchTools({ orca, session, index, log, v1DbPath }: Parts, track: (disposable: unknown) => void): void {
  track(orca.hooks.on("agent.tool.before", (event: OrcaToolBeforeEvent) => {
    if (session.isDisposed) return undefined;
    const answer = evaluateToolBeforeHook(event, {
      ...(v1DbPath ? { v1DbPath } : {}), locale: session.locale, resolveWorkspacePath: (id) => index.pathOf(id),
      onNotify: (title, body) => { void orca.host.call("notifications.show", { title, body }).catch(() => {}); },
    });
    if (answer) log.add({ level: "warn", event: "agent.tool.before", hostId: "local", detail: `denied ${event.tool ?? event.toolName ?? "tool"}: ${answer.deny}` });
    return answer;
  }));
}
