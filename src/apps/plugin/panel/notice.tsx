import { Box, Callout, read, set, Text } from "orca";
import { m } from "../i18n/index.js";
import { readEditedPolicy } from "./flow/draft.js";
import { isUndoOpen, saveOverConflict, undoUnset } from "./flow/save-policy.js";
import type { NoticeView } from "./format/status.js";
import { conflictAtom, noticeAtom, savesInFlightAtom } from "./state/atoms.js";
import { Btn, Grow, HRow, NoShrink, SplitRow } from "./ui/layout.js";
import type { HostView } from "./view/host-view.js";
import type { HostNotice } from "./view/notice.js";

const HostProblem = ({ tone, title, text, actions }: HostNotice) => (
  <Callout tone={tone} title={title}>
    <SplitRow wrap>
      <Grow><Text size="xs">{text}</Text></Grow>
      <HRow wrap>{actions.map(({ variant, label, ...action }, index) => <Btn key={index} v={variant} {...action}>{label}</Btn>)}</HRow>
    </SplitRow>
  </Callout>
);

/** True when the owner can write the change that lost against another one. */
function canOverwrite({ hostId, isReady, isBusy }: HostView): boolean {
  const conflict = read(conflictAtom), { scopeKey, isLoading, policy } = readEditedPolicy();
  return conflict?.hostId === hostId && conflict.scopeKey === scopeKey && isReady && !isBusy && !isLoading && policy !== null;
}
function dismiss(): void {
  set(noticeAtom, null);
  set(conflictAtom, null);
}
/** Takes back the click that this receipt is about. Unsaved edits come first. */
function UndoButton({ notice, view }: { readonly notice: NoticeView; readonly view: HostView }) {
  const lo = { locale: view.locale };
  return <Btn v="outline" disabled={view.isLocked || readEditedPolicy().isDirty || read(savesInFlightAtom) > 0} onPress={() => undoUnset(notice)}>{m.settings_unset_undo({}, lo)}</Btn>;
}
/** What came of the last action. */
function Receipt({ notice, notice: { tone, title, text }, view, hasDanger }: { readonly notice: NoticeView; readonly view: HostView; readonly hasDanger: boolean }) {
  const lo = { locale: view.locale }, canSaveAgain = canOverwrite(view), close = <Btn onPress={dismiss}>{m.common_close({}, lo)}</Btn>;
  if (!canSaveAgain && !title && (tone === "success" || tone === "neutral")) {
    return (
      <Box paddingX="sm" paddingY="xs" radius="sm" background="muted">
        <SplitRow>
          <Grow><Text size="xs" {...(tone === "success" ? { tone } : { muted: true })} truncate>{text}</Text></Grow>
          <NoShrink><HRow>{isUndoOpen(notice) ? <UndoButton notice={notice} view={view} /> : null}{close}</HRow></NoShrink>
        </SplitRow>
      </Box>
    );
  }
  return (
    <Callout tone={hasDanger && tone === "danger" ? "warning" : tone} {...(title ? { title } : {})}>
      <SplitRow wrap>
        <Grow><Text size="xs">{text}</Text></Grow>
        <HRow wrap>
          {canSaveAgain ? <Btn v="outline" tone="warning" disabled={view.cli.isLocked} onPress={saveOverConflict}>{m.notice_conflict_overwrite({}, lo)}</Btn> : null}
          {close}
        </HRow>
      </SplitRow>
    </Callout>
  );
}
export const Notices = ({ problem, receipt, view }: { readonly problem: HostNotice | null; readonly receipt: NoticeView | null; readonly view: HostView }) => (
  <>
    {problem ? <HostProblem {...problem} /> : null}
    {receipt ? <Receipt notice={receipt} view={view} hasDanger={problem?.tone === "danger"} /> : null}
  </>
);
