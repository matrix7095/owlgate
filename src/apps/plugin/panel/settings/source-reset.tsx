import { Button } from "orca";
import { m } from "../../i18n/index.js";
import { unrestorableKeys } from "../../policy/restore.js";
import { unsetKeys } from "../flow/save-policy.js";
import { Muted } from "../ui/layout.js";
import { isOverridden, type SettingsView } from "../view/settings-view.js";

/** Tells that a project has its own values, and takes them away. */
export function SourceReset({ view, keys }: { readonly view: SettingsView; readonly keys: readonly string[] }) {
  const { host: { locale, isLocked }, edited: { isGlobal, isDirty, policy }, isSaving } = view, lo = { locale };
  if (isGlobal) return null;
  if (!keys.some((key) => isOverridden(view, key))) return <Muted>{m.settings_inherit_global({}, lo)}</Muted>;
  const lost = policy ? unrestorableKeys(policy, keys).join(locale === "zh-CN" ? "、" : ", ") : "";
  const tooltip = isDirty ? m.settings_repo_override_reset_dirty_tip({}, lo) : lost ? m.settings_clear_lost({ keys: lost }, lo) : m.settings_repo_override_reset_tip({}, lo);
  return (
    <Button variant="ghost" tone="accent" size="xs" disabled={isLocked || isDirty || isSaving} tooltip={tooltip} onPress={() => void unsetKeys(keys)}>
      {m.settings_repo_override_badge({}, lo)}
    </Button>
  );
}
