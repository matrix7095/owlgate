import type { OrcaWorkerApi } from "orca/worker";
import { isLocalePreference, m, type LocalePreference, type SupportedLocale } from "../i18n/index.js";
import type { LeaseTerms, ScriptTest } from "../hosts/client.js";
import type { PolicyEditor, PromoteRequest, SaveRequest, ShowRequest, UnsetRequest } from "../policy/editor.js";
import type { PolicyTests } from "../policy/tests.js";
import type { TraceRequest } from "../review-diagnostics.js";
import type { SnapshotBoard } from "../snapshots/board.js";
import type { SnapshotReader, SnapshotRequest } from "../snapshots/reader.js";
import type { StatusBar } from "../status-bar/widget.js";
import type { CliUpdater } from "../updates/cli-updater.js";
import type { PluginUpdater } from "../updates/plugin-updater.js";
import type { ShimRepair } from "../updates/shim-repair.js";
import type { UpdateState } from "../updates/state.js";
import type { V1ActionResult, V1JumpRequest, V1OpenFileRequest } from "../views/replies.js";
import type { DiagnosticsLog } from "./diagnostics-log.js";
import type { DiagnosticsReport } from "./diagnostics-report.js";
import type { HostGuidance } from "./guidance.js";
import type { AnswerRequest } from "./host-answers.js";
import type { ModelCatalogs } from "./model-catalogs.js";
import type { Navigator } from "./navigator.js";
import type { OrcaEvents } from "./orca-events.js";
import { pingHost } from "./ping.js";
import type { HostRequest, Presence } from "./presence.js";
import type { HostQuotas } from "./quotas.js";
import { listDiagnosticRounds, traceRound } from "./review-diagnostics.js";
import type { WorkerSession } from "./session.js";
import type { WorkspaceLocator } from "./workspace-locator.js";

interface Updates { readonly state: UpdateState; readonly cli: CliUpdater; readonly shim: ShimRepair; readonly plugin: PluginUpdater; readonly board: SnapshotBoard; readonly reader: SnapshotReader; /** The plugin updates the CLI of paired hosts by itself. */ readonly syncsHosts: boolean }
interface Parts {
  readonly events: OrcaEvents; readonly session: WorkerSession; readonly locator: WorkspaceLocator; readonly reader: SnapshotReader; readonly statusBar: StatusBar; readonly editor: PolicyEditor; readonly presence: Presence; readonly models: ModelCatalogs; readonly quotas: HostQuotas;
  readonly guidance: HostGuidance; readonly tests: PolicyTests; readonly navigator: Navigator; readonly report: DiagnosticsReport; readonly log: DiagnosticsLog; readonly now: () => number; readonly ledgerFile: string;
  readonly ping: Parameters<typeof pingHost>[0]; readonly updates: Updates; readonly whenRead: () => Promise<void>;
}
interface ListRequest extends HostRequest { readonly force?: boolean; readonly cachedOnly?: boolean }

/** The requests of the panel. Each line names one, and says which part of the worker answers it. */
export function answerPanel({ panels }: OrcaWorkerApi, parts: Parts): void {
  const { session, locator, reader, statusBar, editor, presence, models, quotas, guidance, tests, navigator, report, log, now, ledgerFile, updates, whenRead } = parts;
  const on = <Req extends object>(name: string, answer: (request: Req) => unknown) => panels.handle<Req | undefined>(name, (request) => answer(request ?? ({} as Req)));
  const listOf = ({ hostId, force, cachedOnly }: ListRequest): AnswerRequest => ({ hostId: session.hostOf(hostId), force: Boolean(force), cachedOnly: Boolean(cachedOnly) });
  const showHost = (hostId: string | undefined, repoRoot: string | null | undefined) => {
    const shown = session.setActiveHost(hostId, repoRoot);
    statusBar.draw();
    return shown;
  };

  on("v1.workspaceHost", () => parts.events.workspace());
  on<HostRequest & { readonly followWorkspace?: boolean }>("v1.activeHost.set", ({ hostId, repoRoot, followWorkspace }) => {
    if (typeof followWorkspace === "boolean") session.setFollowing(followWorkspace);
    if (!session.isFollowing) statusBar.awaitingFocus = false;
    return { ok: true, hostId: showHost(hostId, repoRoot) };
  });
  on<{ readonly preference?: LocalePreference; readonly locale?: string | null }>("v1.setLocale", ({ preference, locale }) => {
    const chosen = session.setLocale(isLocalePreference(preference) ? preference : "auto", locale);
    statusBar.draw();
    return { ok: true, locale: chosen };
  });
  on<SnapshotRequest & { readonly cachedOnly?: boolean }>("v1.snapshot", ({ hostId, repoRoot, force, cachedOnly, previewId, maxAgeMs, exactRepo, isProbe }) => {
    if (cachedOnly) return reader.known(session.hostOf(hostId), repoRoot);
    if (!isProbe) showHost(hostId, repoRoot);
    return statusBar.during(session.hostOf(hostId), reader.read({ hostId, repoRoot, force, previewId, maxAgeMs, exactRepo }));
  });
  on<HostRequest>("v1.ping", ({ hostId }) => pingHost(parts.ping, session.hostOf(hostId)));

  on<ListRequest>("v1.models.list", async (request) => {
    await whenRead();
    return models.list(listOf(request));
  });
  on<ListRequest>("v1.quotas.list", (request) => quotas.list(listOf(request)));
  on<ListRequest>("v1.guidance.status", (request) => guidance.status(listOf(request)));
  on<HostRequest & { readonly action?: unknown; readonly agent?: unknown }>("v1.guidance.action", ({ action, agent, ...request }) => guidance.change({ hostId: session.hostOf(request.hostId), action, agent, locale: session.localeOf(request) }));

  on<ShowRequest>("v1.config.show", async (request) => {
    await whenRead();
    return editor.show(request);
  });
  on<SaveRequest>("v1.config.save", (request) => editor.save(request));
  on<UnsetRequest>("v1.config.unset", (request) => editor.unset(request));
  on<PromoteRequest>("v1.config.promote", (request) => editor.promote(request));
  on<ListRequest>("v1.policyTest", async (request) => {
    const { hostId, force } = listOf(request), repoRoot = await locator.repoFor(hostId, request.repoRoot);
    return repoRoot ? tests.run(hostId, repoRoot, force) : { ok: false, error: m.worker_config_missing_repo({}, { locale: session.locale }) };
  });

  on<HostRequest & { readonly paused?: boolean }>("v1.pause.set", (request) => presence.setPaused({ ...request, paused: Boolean(request.paused) }));
  on<Parameters<Presence["setBadge"]>[0]>("v1.worktreeBadge.set", (request) => presence.setBadge(request));
  on<HostRequest & Partial<LeaseTerms>>("v2.delegation.grantLease", (request) => presence.grant(request));
  on<Parameters<Presence["revoke"]>[0]>("v1.delegation.revokeLease", (request) => presence.revoke(request));
  on<Parameters<Presence["review"]>[0]>("v1.delegation.reviewDecision", (request) => presence.review(request));
  on<HostRequest & ScriptTest>("v1.delegation.testScript", async ({ script, timezone, quietWindow, ...request }) => (await parts.ping.clients.for(session.hostOf(request.hostId), session.localeOf(request))).testScript({ script, timezone, quietWindow }));

  on<HostRequest>("v1.installCli", (request) => updates.cli.install(session.hostOf(request.hostId), { repoRoot: request.repoRoot, locale: session.localeOf(request) }));
  on<HostRequest & { readonly enabled?: boolean }>("v1.cliAutoUpdate.set", (request) => switchUpdates(updates, log, session.hostOf(request.hostId), Boolean(request.enabled), session.localeOf(request)));
  on<HostRequest>("v1.updatePlugin", (request) => updates.plugin.update(request));
  on<HostRequest>("v1.checkUpdate", (request) => updates.plugin.check(request));

  on<V1JumpRequest & HostRequest>("v1.jump", (request) => navigator.jump(request));
  on<V1OpenFileRequest & HostRequest>("v1.openFile", (request) => navigator.openFile(request));
  on<HostRequest & { readonly slug?: string }>("v1.rubrics.createTemplate", (request) => navigator.createRubric(request));

  on<HostRequest>("diagnostics.list", ({ hostId }) => report.list(session.hostOf(hostId)));
  on<{ readonly text?: unknown }>("diagnostics.copy", ({ text }) => report.copy(text));
  on<HostRequest & { readonly text?: unknown }>("diagnostics.export", ({ hostId, text }) => report.export(session.hostOf(hostId), text));
  on<HostRequest>("diagnostics.clear", async ({ hostId }) => {
    await log.clear(hostId);
    return { ok: true };
  });
  // The ledger with the reviews lies on this machine, and the panel shows only the host in use.
  const isLedgerShown = ({ hostId }: HostRequest) => hostId === "local" && session.activeHost === "local";
  on<HostRequest>("reviewDiagnostics.list", (request) => (isLedgerShown(request) ? listDiagnosticRounds(ledgerFile, now()) : null));
  on<HostRequest & TraceRequest>("reviewDiagnostics.trace", (request) => (isLedgerShown(request) ? traceRound(ledgerFile, request, now()) : { events: [], reason: "unavailable" }));
}

/** Turns the automatic update of the CLI on or off, for all hosts. */
async function switchUpdates({ state, shim, board, reader, syncsHosts }: Updates, log: DiagnosticsLog, hostId: string, isOn: boolean, locale: SupportedLocale): Promise<V1ActionResult> {
  const lo = { locale };
  if (state.isEnvDisabled) return { ok: false, error: m.worker_cli_auto_update_env_disabled({}, lo) };
  await state.setEnabled(isOn);
  if (isOn) void shim.run().catch(() => {});
  else shim.cancel();
  log.add({ level: "info", event: "v1.cliAutoUpdate.set", hostId, detail: `enabled=${isOn}` });
  const snapshot = board.repost(hostId);
  if (isOn && syncsHosts && hostId !== "local") void reader.read({ hostId, force: true, isProbe: true }).catch(() => {});
  return { ok: true, message: isOn ? m.worker_cli_auto_update_on({}, lo) : m.worker_cli_auto_update_off({}, lo), ...(snapshot ? { snapshot } : {}) };
}
