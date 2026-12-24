import { files, plugin, read, set } from "orca";
import { m } from "../../i18n/index.js";
import type { V1DiagnosticsExportResponse, V1DiagnosticsListResponse } from "../../views/replies.js";
import { diagnosticsAtom, modelsAtom, noticeAtom } from "../state/atoms.js";
import { curHost, curLocale, hostSnapshot, messageOf } from "../state/reads.js";
import { clearTrace, withTrace } from "../state/trace.js";
import { copyText } from "./navigation.js";
import { canSaveFiles } from "./script-test.js";
import { loadDiagnostics } from "./settings-data.js";

/** The report about a host that the owner can send with a bug. */

/** Used when the worker does not answer. It has no names and no paths. */
function shortReport(warnings: readonly string[]): string {
  const hostId = curHost(), snap = hostSnapshot();
  return [
    "=== OwlGate Diagnostics ===", `Generated: ${new Date().toISOString()}`, `Active Host: ${/^[\w.:-]{1,80}$/.test(hostId) ? hostId : "[host]"} (CLI=${snap?.cliVersion ?? "unknown"})`,
    `Last successful sync: ${snap?.lastSuccessAt ?? "unknown"}`, `modelWarnings=${warnings.length} hostError=${Boolean(snap?.hostError)} policyError=${Boolean(snap?.policy?.error)}`, "",
  ].join("\n");
}
function loadedReport(): string {
  const { hostId, reportText } = read(diagnosticsAtom);
  return (hostId === curHost() && reportText) || shortReport(read(modelsAtom).warnings);
}
export const shownReport = (): string => withTrace(curHost(), loadedReport());

async function copyReport(fallback: string): Promise<void> {
  const hostId = curHost(), lo = { locale: curLocale() };
  const live = await plugin.request<(V1DiagnosticsListResponse & { readonly hostId?: string }) | null>("diagnostics.list", { hostId }, { timeoutMs: 3_000 }).catch(() => null);
  const report = live?.reportText && (!live.hostId || live.hostId === hostId) ? live.reportText : `${m.system_diag_fallback({}, lo)}\n${fallback}`;
  if (curHost() === hostId) void copyText(withTrace(hostId, report), m.system_diag_copied({}, lo), lo.locale);
}
/** From the notice, where the settings may not be loaded. */
export const copyNewReport = (): Promise<void> => copyReport(shortReport([]));
export const copyShownReport = (): Promise<void> => copyReport(loadedReport());

export async function exportReport(): Promise<void> {
  const hostId = curHost(), lo = { locale: curLocale() }, text = shownReport(), name = `owlgate-diag-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`, isShown = () => curHost() === hostId;
  if (canSaveFiles()) {
    try {
      const result = await files.saveAs({ suggestedName: name, mimeType: "text/plain", data: text });
      if (result?.status === "saved" && isShown()) set(noticeAtom, { tone: "success", text: m.system_diag_exported_name({ name }, lo) });
      return;
    } catch {
      // The worker can write the file too.
    }
  }
  try {
    const reply = await plugin.request<V1DiagnosticsExportResponse | null>("diagnostics.export", { hostId, text }, { timeoutMs: 10_000 });
    if (isShown()) set(noticeAtom, reply?.ok && reply.path ? { tone: "success", text: m.system_diag_exported({ path: reply.path }, lo) } : { tone: "danger", text: reply?.error ?? m.system_diag_export_failed({}, lo) });
  } catch (err) {
    if (isShown()) set(noticeAtom, { tone: "danger", text: m.system_diag_export_failed_detail({ detail: messageOf(err, String(err)) }, lo) });
  }
}
export async function clearReport(): Promise<void> {
  const hostId = curHost(), lo = { locale: curLocale() }, failed = m.common_operation_failed({}, lo);
  try {
    const reply = await plugin.request<{ readonly ok: boolean; readonly error?: string } | null>("diagnostics.clear", { hostId }, { timeoutMs: 10_000 });
    if (reply?.ok) clearTrace(hostId);
    void loadDiagnostics();
    if (curHost() === hostId) set(noticeAtom, reply?.ok !== false ? { tone: "success", text: m.system_diag_cleared({}, lo) } : { tone: "danger", text: reply.error ?? failed });
  } catch (err) {
    if (curHost() === hostId) set(noticeAtom, { tone: "danger", text: messageOf(err, failed) });
  }
}
