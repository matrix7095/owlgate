import { DEFAULT_LOCALE, m, type SupportedLocale } from "../../i18n/index.js";

export interface CompensationSummaryView { readonly kind: string; readonly label: string; readonly detail: string }

/** How a decision can be undone. An agent wrote the record, so any part can be missing or wrong. */
export function parseCompensationSummary(json: string | null | undefined, locale: SupportedLocale = DEFAULT_LOCALE): CompensationSummaryView | null {
  const o = { locale }, manual = (detail: string) => ({ kind: "manual_steps", label: m.delegation_comp_manual_label({}, o), detail });
  if (!json?.trim()) return null;
  let record: Readonly<Partial<Record<"kind" | "base_sha" | "baseSha" | "command" | "summary" | "manualNote", unknown>>> | null;
  try { record = JSON.parse(json); } catch { return manual(json.trim()); }
  if (!record || typeof record !== "object") return null;
  const { kind, base_sha, baseSha, command, summary, manualNote } = record, firstText = (...values: readonly unknown[]) => values.find((value) => typeof value === "string")?.toString().trim() ?? "";
  if (kind === "git_revert") {
    const label = m.delegation_comp_git_revert_label({}, o), sha = firstText(base_sha, baseSha).slice(0, 7);
    return { kind, label, detail: sha ? m.delegation_comp_git_revert_detail({ sha }, o) : label };
  }
  if (kind === "command") return { kind, label: m.delegation_comp_command_label({}, o), detail: firstText(command) || m.delegation_comp_command_fallback({}, o) };
  return manual(firstText(summary, manualNote) || m.delegation_comp_manual_fallback({}, o));
}
