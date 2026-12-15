import { Box, CodeView, Collapsible, Field, files, Input, Row, Select, Stack, Switch, Text, type OrcaNode } from "orca";
import { m, type SupportedLocale } from "../i18n/index.js";
import type { DelegationSnapshotView } from "../v1-panel-service.js";
import {
  buildDelegationTimezoneOptions, CUSTOM_TIMEZONE_OPTION, DEFAULT_DELEGATION_TIMEZONE,
  detectSystemTimezone, formatDelegationSectionSummary, getDelegationScriptDemos,
  resolveQuietWindowOverrideHint,
  type DelegationDraftState, type DelegationScriptDemo, type DelegationScriptDemoId,
} from "./delegation.js";
import type { DraftState } from "./policy-draft.js";
import { Btn, Grow, HRow, Muted, NoShrink, SplitRow, type Tone } from "./primitives.js";

export interface ScriptTestState {
  readonly testing: boolean;
  readonly script: string;
  readonly ok: boolean | null;
  readonly state?: "online" | "resting" | "default";
  readonly reason?: string | null;
  readonly error?: string | null;
}

export const IDLE_SCRIPT_TEST: ScriptTestState = { testing: false, script: "", ok: null };

export function DelegationSection(p: {
  readonly delegationDraft: DelegationDraftState;
  readonly snapDelegation: DelegationSnapshotView | null | undefined;
  readonly savedScript?: string | null;
  readonly paused?: boolean;
  readonly isGlobalScope: boolean;
  readonly locked: boolean;
  readonly fieldErrors: Readonly<Record<string, string>>;
  readonly scriptTest: ScriptTestState;
  readonly customTzMode: boolean;
  readonly demoOpen: boolean;
  readonly demoId: DelegationScriptDemoId;
  readonly locale: SupportedLocale;
  readonly renderSourceBadgeOrReset: (keys: readonly string[], disabled: boolean) => OrcaNode;
  readonly readLatestDelegation: () => DelegationDraftState;
  readonly readScriptTest: () => ScriptTestState;
  readonly patchDraft: (update: Partial<DraftState>) => void;
  readonly onSetCustomTzMode: (enabled: boolean) => void;
  readonly onSetScriptTest: (next: ScriptTestState) => void;
  readonly onSetDemoOpen: (open: boolean) => void;
  readonly onSetDemoId: (id: DelegationScriptDemoId) => void;
  readonly onTestDelegationScript: () => void;
  readonly onSaveScriptDemo: (demo: DelegationScriptDemo) => void;
  readonly onCopyText: (text: string, okText: string) => void;
}) {
  const {
    delegationDraft, snapDelegation, savedScript, paused, isGlobalScope, locked, fieldErrors, scriptTest,
    customTzMode, demoOpen, demoId, locale, renderSourceBadgeOrReset,
    readLatestDelegation, readScriptTest, patchDraft, onSetCustomTzMode,
    onSetScriptTest, onSetDemoOpen, onSetDemoId, onTestDelegationScript,
    onSaveScriptDemo, onCopyText,
  } = p;
  const lo = { locale };
  const quietErr = fieldErrors["delegation.quiet_window"];
  const tzErr = fieldErrors["delegation.timezone"];
  const hasDelegationError = Boolean(quietErr || tzErr);

  const curScript = delegationDraft.script.trim();
  const testMatches = curScript.length > 0 && scriptTest.script === curScript;
  const snapProbe = snapDelegation?.scriptProbe;
  const savedScriptRaw = savedScript !== undefined ? savedScript : snapDelegation?.script;
  const probeMatchesSaved = curScript.length > 0 && (savedScriptRaw === undefined || curScript === (savedScriptRaw ?? "").trim());
  const stateLabel = (st: "online" | "resting" | "default" | undefined): string =>
    st === "resting" ? m.delegation_script_state_resting({}, lo) : st === "online" ? m.delegation_script_state_online({}, lo) : m.delegation_script_state_default({}, lo);
  let scriptStatusText = m.delegation_script_unconfigured({}, lo);
  let scriptStatusTone: Tone = "neutral";
  if (curScript) {
    const activeProbe = testMatches && scriptTest.ok !== null ? scriptTest : (probeMatchesSaved ? snapProbe : null);
    if (testMatches && scriptTest.testing) {
      scriptStatusText = m.delegation_script_testing({}, lo);
    } else if (activeProbe?.ok === true && (testMatches || activeProbe.state)) {
      scriptStatusTone = "success";
      scriptStatusText = activeProbe.reason
        ? m.delegation_script_ok_reason({ state: stateLabel(activeProbe.state), reason: activeProbe.reason }, lo)
        : m.delegation_script_ok({ state: stateLabel(activeProbe.state) }, lo);
    } else if (activeProbe?.ok === false && (testMatches || activeProbe.error)) {
      scriptStatusTone = "warning";
      scriptStatusText = m.delegation_script_err({ detail: activeProbe.error ?? m.delegation_script_err_fallback({}, lo) }, lo);
    } else {
      scriptStatusText = m.delegation_script_untested({}, lo);
    }
  }
  const tzOptions = buildDelegationTimezoneOptions({
    currentTz: delegationDraft.timezone,
    systemTz: detectSystemTimezone(),
    includeCurrent: !customTzMode,
    locale,
  });
  const selectedTzValue = customTzMode ? CUSTOM_TIMEZONE_OPTION : (delegationDraft.timezone.trim() || DEFAULT_DELEGATION_TIMEZONE);
  const scriptDemos = getDelegationScriptDemos(locale);
  const activeDemo = scriptDemos.find((d) => d.id === demoId) ?? scriptDemos[0]!;
  const qwOverrideHint = isGlobalScope
    ? resolveQuietWindowOverrideHint({
      draft: delegationDraft,
      snapDelegation,
      ...(savedScript !== undefined ? { savedScript } : {}),
      scriptTest,
      ...(paused !== undefined ? { paused } : {}),
      locale,
    })
    : null;

  return (
    <Collapsible
      title={m.delegation_section_title({}, lo)}
      description={formatDelegationSectionSummary(delegationDraft, isGlobalScope ? "global" : "repo", snapDelegation, locale)}
      defaultOpen={hasDelegationError}
    >
      {isGlobalScope ? (
        <Stack gap="xs">
          <Row gap="xs">
            <Box grow minWidth={0}>
              <Field label={m.delegation_quiet_window_label({}, lo)} {...(quietErr ? { error: quietErr } : {})}>
                <Input
                  label={m.delegation_quiet_window_label({}, lo)}
                  labelHidden
                  value={delegationDraft.quietWindowText}
                  placeholder="23:00-08:30"
                  {...(quietErr ? { invalid: true } : {})}
                  disabled={locked}
                  onChange={(v: string) => {
                    patchDraft({ delegation: { ...readLatestDelegation(), quietWindowText: v } });
                    if (readScriptTest().script) onSetScriptTest(IDLE_SCRIPT_TEST);
                  }}
                />
              </Field>
            </Box>
            <Box grow minWidth={0}>
              <Field label={m.delegation_tz_label({}, lo)} {...(!customTzMode && tzErr ? { error: tzErr } : {})}>
                <Select
                  label={m.delegation_tz_label({}, lo)}
                  labelHidden
                  value={selectedTzValue}
                  options={tzOptions}
                  disabled={locked}
                  onChange={(val: string) => {
                    if (val === CUSTOM_TIMEZONE_OPTION) {
                      onSetCustomTzMode(true);
                      return;
                    }
                    onSetCustomTzMode(false);
                    patchDraft({ delegation: { ...readLatestDelegation(), timezone: val } });
                    if (readScriptTest().script) onSetScriptTest(IDLE_SCRIPT_TEST);
                  }}
                />
              </Field>
            </Box>
          </Row>
          {customTzMode ? (
            <Field label={m.delegation_custom_tz_label({}, lo)} {...(tzErr ? { error: tzErr } : {})}>
              <Input
                label={m.delegation_custom_tz_label({}, lo)}
                labelHidden
                value={delegationDraft.timezone}
                placeholder={m.delegation_custom_tz_placeholder({}, lo)}
                {...(tzErr ? { invalid: true } : {})}
                disabled={locked}
                onChange={(v: string) => {
                  patchDraft({ delegation: { ...readLatestDelegation(), timezone: v } });
                  if (readScriptTest().script) onSetScriptTest(IDLE_SCRIPT_TEST);
                }}
              />
            </Field>
          ) : null}
          {qwOverrideHint ? (
            <Text size="xs" {...(qwOverrideHint.tone === "warning" ? { tone: "warning" as const } : { muted: true })}>
              {qwOverrideHint.text}
            </Text>
          ) : null}
          <Stack gap="xs">
            <Field label={m.delegation_custom_script_label({}, lo)}>
              <Input
                label={m.delegation_custom_script_path_aria({}, lo)}
                labelHidden
                value={delegationDraft.script}
                placeholder="~/.config/owlgate/probes/holiday-cn.mjs"
                disabled={locked}
                onChange={(v: string) => {
                  patchDraft({ delegation: { ...readLatestDelegation(), script: v } });
                  if (readScriptTest().script !== v.trim()) onSetScriptTest(IDLE_SCRIPT_TEST);
                }}
              />
            </Field>
            <SplitRow>
              <Grow><Text size="xs" tone={scriptStatusTone} muted={scriptStatusTone === "neutral"} truncate>{scriptStatusText}</Text></Grow>
              <NoShrink>
                <HRow>
                  <Btn onPress={() => onSetDemoOpen(!demoOpen)}>{demoOpen ? m.delegation_demo_hide({}, lo) : m.delegation_demo_show({}, lo)}</Btn>
                  <Btn v="outline" disabled={locked || !curScript || (testMatches && scriptTest.testing)} onPress={onTestDelegationScript}>
                    {testMatches && scriptTest.testing ? m.common_testing({}, lo) : m.common_test({}, lo)}
                  </Btn>
                </HRow>
              </NoShrink>
            </SplitRow>
            {demoOpen ? (
              <Box direction="column" gap="xs" padding="sm" radius="md" background="muted" border>
                <SplitRow wrap>
                  <HRow>
                    {scriptDemos.map((d) => (
                      <Btn key={d.id} v={activeDemo.id === d.id ? "outline" : "ghost"} tone={activeDemo.id === d.id ? "accent" : "neutral"} onPress={() => onSetDemoId(d.id)}>
                        {d.label}
                      </Btn>
                    ))}
                  </HRow>
                  <HRow>
                    <Btn icon="copy" onPress={() => onCopyText(activeDemo.code, m.delegation_copied_demo({ fileName: activeDemo.fileName }, lo))}>{m.delegation_copy_code({}, lo)}</Btn>
                    {files && typeof files.saveAs === "function" ? (
                      <Btn icon="download" onPress={() => onSaveScriptDemo(activeDemo)}>{m.delegation_save_file({}, lo)}</Btn>
                    ) : null}
                    <Btn
                      tone="accent"
                      disabled={locked}
                      onPress={() => {
                        patchDraft({ delegation: { ...readLatestDelegation(), script: activeDemo.suggestedPath } });
                        onSetScriptTest(IDLE_SCRIPT_TEST);
                      }}
                    >
                      {m.delegation_fill_path({}, lo)}
                    </Btn>
                  </HRow>
                </SplitRow>
                <Muted>{m.delegation_demo_protocol({ summary: activeDemo.summary }, lo)}</Muted>
                <Muted>{m.delegation_demo_hint_save({ path: activeDemo.suggestedPath }, lo)}</Muted>
                <CodeView code={activeDemo.code} language="javascript" maxHeight="sm" wrap />
              </Box>
            ) : null}
          </Stack>
        </Stack>
      ) : (
        <Stack gap="xs">
          <SplitRow>
            <Switch
              label={m.delegation_allow_repo({}, lo)}
              checked={delegationDraft.enabled}
              disabled={locked}
              onChange={(c: boolean) => patchDraft({ delegation: { ...readLatestDelegation(), enabled: c } })}
            />
            <NoShrink>{renderSourceBadgeOrReset(["delegation.enabled"], locked)}</NoShrink>
          </SplitRow>
          <Muted>{m.delegation_repo_hint({}, lo)}</Muted>
        </Stack>
      )}
    </Collapsible>
  );
}
