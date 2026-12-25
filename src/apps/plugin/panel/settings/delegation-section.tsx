import { Box, CodeView, Collapsible, Field, Input, read, Row, Select, set, Stack, Switch, Text } from "orca";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { getDelegationScriptDemos } from "../delegation-demos.js";
import { copyText } from "../flow/navigation.js";
import { canSaveFiles, patchDelegation, saveDemo, testScript } from "../flow/script-test.js";
import type { Tone } from "../format/status.js";
import { DEFAULT_DELEGATION_DRAFT, formatDelegationSectionSummary } from "../policy/delegation-draft.js";
import { isScriptSaved, resolveQuietWindowOverrideHint } from "../policy/delegation-hints.js";
import { buildDelegationTimezoneOptions, CUSTOM_TIMEZONE_OPTION, detectSystemTimezone } from "../policy/timezones.js";
import { customTimezoneAtom, scriptDemoAtom, type ScriptTestState, scriptTestAtom } from "../state/atoms.js";
import { Btn, Grow, HRow, Muted, NoShrink, SplitRow } from "../ui/layout.js";
import type { SettingsView } from "../view/settings-view.js";
import { SourceReset } from "./source-reset.js";

/** When the agents may decide alone: in a quiet window, or when a script of the owner says so. */
const savedScriptOf = ({ edited: { policy }, host: { snap } }: SettingsView): string | null => policy?.delegation?.script ?? snap?.delegation?.script ?? null;

const STATES = { resting: m.delegation_script_state_resting, online: m.delegation_script_state_online, default: m.delegation_script_state_default } as const;
type ScriptResult = Pick<ScriptTestState, "state" | "reason" | "error"> & { readonly ok: boolean | null };
function describeResult({ ok, state: found, reason, error }: ScriptResult, locale: SupportedLocale): { readonly tone: Tone; readonly text: string } {
  const lo = { locale }, state = STATES[found ?? "default"]({}, lo);
  if (!ok) return { tone: "warning", text: m.delegation_script_err({ detail: error ?? m.delegation_script_err_fallback({}, lo) }, lo) };
  return { tone: "success", text: reason ? m.delegation_script_ok_reason({ state, reason }, lo) : m.delegation_script_ok({ state }, lo) };
}
/** What the script said: in the test of the owner, or else when the host ran it. */
function scriptStatus(view: SettingsView, test: ScriptTestState): { readonly tone: Tone; readonly text: string } {
  const { host: { snap, locale }, draft } = view, lo = { locale }, script = draft.delegation.script.trim(), isTested = test.script === script, neutral = (message: typeof m.delegation_script_testing) => ({ tone: "neutral", text: message({}, lo) }) as const;
  if (!script) return neutral(m.delegation_script_unconfigured);
  if (isTested && test.testing) return neutral(m.delegation_script_testing);
  if (isTested && test.ok !== null) return describeResult(test, locale);
  const probe = isScriptSaved(script, snap?.delegation, savedScriptOf(view)) ? snap?.delegation?.scriptProbe : null, says = probe?.ok ? probe.state : probe?.error;
  return probe && (says || isTested) ? describeResult(probe, locale) : neutral(m.delegation_script_untested);
}

function QuietWindow({ view }: { readonly view: SettingsView }) {
  const { host: { locale, isLocked: disabled }, draft: { delegation: { quietWindowText, timezone } }, check: { fieldErrors } } = view, lo = { locale }, isCustom = read(customTimezoneAtom), windowError = fieldErrors["delegation.quiet_window"], zoneError = fieldErrors["delegation.timezone"];
  const windowLabel = m.delegation_quiet_window_label({}, lo), zoneLabel = m.delegation_tz_label({}, lo), customLabel = m.delegation_custom_tz_label({}, lo);
  const chooseZone = (zone: string) => {
    set(customTimezoneAtom, zone === CUSTOM_TIMEZONE_OPTION);
    if (zone !== CUSTOM_TIMEZONE_OPTION) patchDelegation({ timezone: zone });
  };
  return (
    <>
      <Row gap="xs" align="start">
        <Box grow minWidth={0}>
          <Field label={windowLabel} {...(windowError ? { error: windowError } : {})}>
            <Input label={windowLabel} labelHidden value={quietWindowText} placeholder="23:00-08:30" {...(windowError ? { invalid: true } : {})} disabled={disabled} onChange={(text: string) => patchDelegation({ quietWindowText: text })} />
          </Field>
        </Box>
        <Box grow minWidth={0}>
          <Field label={zoneLabel} {...(!isCustom && zoneError ? { error: zoneError } : {})}>
            <Select
              label={zoneLabel} labelHidden value={isCustom ? CUSTOM_TIMEZONE_OPTION : timezone.trim() || DEFAULT_DELEGATION_DRAFT.timezone}
              options={buildDelegationTimezoneOptions({ currentTz: timezone, systemTz: detectSystemTimezone(), includeCurrent: !isCustom, locale })} disabled={disabled} onChange={chooseZone}
            />
          </Field>
        </Box>
      </Row>
      {isCustom ? (
        <Field label={customLabel} {...(zoneError ? { error: zoneError } : {})}>
          <Input label={customLabel} labelHidden value={timezone} placeholder={m.delegation_custom_tz_placeholder({}, lo)} {...(zoneError ? { invalid: true } : {})} disabled={disabled} onChange={(zone: string) => patchDelegation({ timezone: zone })} />
        </Field>
      ) : null}
    </>
  );
}
function ScriptDemo({ locale, isLocked, id }: { readonly locale: SupportedLocale; readonly isLocked: boolean; readonly id: string }) {
  const lo = { locale }, demos = getDelegationScriptDemos(locale), shown = demos.find((demo) => demo.id === id) ?? demos[0]!, { fileName, code, summary, suggestedPath } = shown;
  return (
    <Box direction="column" gap="xs" padding="sm" radius="md" background="muted" border>
      <SplitRow wrap>
        <HRow>{demos.map((demo) => <Btn key={demo.id} v={demo === shown ? "outline" : "ghost"} tone={demo === shown ? "accent" : "neutral"} onPress={() => set(scriptDemoAtom, { isOpen: true, id: demo.id })}>{demo.label}</Btn>)}</HRow>
        <HRow>
          <Btn icon="copy" onPress={() => void copyText(code, m.delegation_copied_demo({ fileName }, lo))}>{m.delegation_copy_code({}, lo)}</Btn>
          {canSaveFiles() ? <Btn icon="download" onPress={() => void saveDemo(shown)}>{m.delegation_save_file({}, lo)}</Btn> : null}
          <Btn tone="accent" disabled={isLocked} onPress={() => patchDelegation({ script: suggestedPath })}>{m.delegation_fill_path({}, lo)}</Btn>
        </HRow>
      </SplitRow>
      <Muted>{m.delegation_demo_protocol({ summary }, lo)}</Muted>
      <Muted>{m.delegation_demo_hint_save({ path: suggestedPath }, lo)}</Muted>
      <CodeView code={code} language="javascript" maxHeight="sm" wrap />
    </Box>
  );
}
function PresenceScript({ view }: { readonly view: SettingsView }) {
  const { host: { locale, isLocked }, draft: { delegation: { script } } } = view, lo = { locale }, test = read(scriptTestAtom), demo = read(scriptDemoAtom), { tone, text } = scriptStatus(view, test), path = script.trim(), isTesting = path !== "" && test.script === path && test.testing;
  return (
    <Stack gap="xs">
      <Field label={m.delegation_custom_script_label({}, lo)}>
        <Input label={m.delegation_custom_script_path_aria({}, lo)} labelHidden value={script} placeholder="~/.config/owlgate/probes/holiday-cn.mjs" disabled={isLocked} onChange={(value: string) => patchDelegation({ script: value })} />
      </Field>
      <SplitRow>
        <Grow><Text size="xs" tone={tone} muted={tone === "neutral"} truncate>{text}</Text></Grow>
        <NoShrink>
          <HRow>
            <Btn onPress={() => set(scriptDemoAtom, { ...demo, isOpen: !demo.isOpen })}>{demo.isOpen ? m.delegation_demo_hide({}, lo) : m.delegation_demo_show({}, lo)}</Btn>
            <Btn v="outline" disabled={isLocked || !path || isTesting} onPress={() => void testScript()}>{isTesting ? m.common_testing({}, lo) : m.common_test({}, lo)}</Btn>
          </HRow>
        </NoShrink>
      </SplitRow>
      {demo.isOpen ? <ScriptDemo locale={locale} isLocked={isLocked} id={demo.id} /> : null}
    </Stack>
  );
}
function OverrideHint({ view }: { readonly view: SettingsView }) {
  const { host: { snap, locale }, draft: { delegation } } = view, hint = resolveQuietWindowOverrideHint({ draft: delegation, snapDelegation: snap?.delegation, savedScript: savedScriptOf(view), scriptTest: read(scriptTestAtom), paused: Boolean(snap?.paused), locale });
  return hint ? <Text size="xs" {...(hint.tone === "warning" ? { tone: "warning" } : { muted: true })}>{hint.text}</Text> : null;
}
/** A project can only say no. */
function AllowInProject({ view }: { readonly view: SettingsView }) {
  const { host: { locale, isLocked }, draft: { delegation } } = view, lo = { locale };
  return (
    <Stack gap="xs">
      <SplitRow>
        <Switch label={m.delegation_allow_repo({}, lo)} checked={delegation.enabled} disabled={isLocked} onChange={(enabled: boolean) => patchDelegation({ enabled })} />
        <NoShrink><SourceReset view={view} keys={["delegation.enabled"]} /></NoShrink>
      </SplitRow>
      <Muted>{m.delegation_repo_hint({}, lo)}</Muted>
    </Stack>
  );
}

export function DelegationSection({ view }: { readonly view: SettingsView }) {
  const { host: { snap, locale }, edited: { isGlobal }, draft: { delegation }, check: { fieldErrors } } = view, summary = formatDelegationSectionSummary(delegation, isGlobal ? "global" : "repo", snap?.delegation, locale);
  return (
    <Collapsible title={m.delegation_section_title({}, { locale })} description={summary} defaultOpen={Boolean(fieldErrors["delegation.quiet_window"] || fieldErrors["delegation.timezone"])}>
      {isGlobal ? <Stack gap="xs"><QuietWindow view={view} /><OverrideHint view={view} /><PresenceScript view={view} /></Stack> : <AllowInProject view={view} />}
    </Collapsible>
  );
}
