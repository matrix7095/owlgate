import { Button } from "orca";
import { m } from "../../i18n/index.js";
import { unsetKeys } from "../flow/save-policy.js";
import { Muted } from "../ui/layout.js";
import { isOverridden, type SettingsView } from "../view/settings-view.js";

/** Tells that a project has its own values, and takes them away. */
export function SourceReset({ view, keys }: { readonly view: SettingsView; readonly keys: readonly string[] }) {
  const { host: { locale, isLocked }, edited: { isGlobal, isDirty }, isSaving } = view, lo = { locale };
  if (isGlobal) return null;
  if (!keys.some((key) => isOverridden(view, key))) return <Muted>{m.settings_inherit_global({}, lo)}</Muted>;
  return (
    <Button variant="ghost" tone="accent" size="xs" disabled={isLocked || isDirty || isSaving} tooltip={isDirty ? m.settings_repo_override_reset_dirty_tip({}, lo) : m.settings_repo_override_reset_tip({}, lo)} onPress={() => void unsetKeys(keys)}>
      {m.settings_repo_override_badge({}, lo)}
    </Button>
  );
}
