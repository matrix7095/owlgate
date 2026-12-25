import type { DelegationDecisionRecord } from "../../../../ports/store.js";
import type { PipelineStepView } from "../../../../kernel/pipeline/types.js";
import type { LocalePreference, SupportedLocale } from "../../i18n/index.js";
import type { ModelOptionView } from "../../hosts/types.js";
import type { PolicyTestView } from "../../views/policy.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import type { ActiveWorktreeSummary, ShownWorktree, TimelineScope } from "./scope.js";

export interface TimelineActions {
  readonly filter: (attentionOnly: boolean) => void; readonly changeScope: (scope: TimelineScope) => void; readonly returnTo: (scope: TimelineScope) => void; readonly selectWorktree: (path: string) => void;
  readonly toggleStep: (key: string) => void; readonly jump: (step: PipelineStepView, worktreePath: string, mode: "open" | "resume") => void; readonly openFile: (worktreePath: string, file: string, line: number | null) => void;
  readonly openPolicySettings: () => void; readonly copyCommand: (command: string) => void; readonly copyAnswer: (text: string) => void;
  /** Absent while the host cannot take the answer. */ readonly reviewDecision?: (caseId: string, action: "accept" | "rollback") => void;
}
export interface TimelineProps {
  readonly locale: SupportedLocale; readonly localePref: LocalePreference; readonly snap: V1PanelSnapshot | null; readonly isLoading: boolean; readonly hostId: string; readonly hostLabel: string; readonly models: readonly ModelOptionView[];
  readonly scope: TimelineScope; readonly returnScope: TimelineScope | null; readonly activeWt: ActiveWorktreeSummary | null; readonly selectedWorktreePath: string | null; readonly attentionOnly: boolean;
  readonly expandedStepKey: string | null; readonly jumpingStepKey: string | null; readonly reviewingCaseId: string | null; readonly emptyPreview: PolicyTestView | null;
  readonly isStale: boolean; readonly hidesStaleLine: boolean; readonly lastSuccessClock: string | null; /** Something else on the panel has the one button with the accent color. */ readonly suppressAccentPrimary: boolean; readonly actions: TimelineActions;
}
/** What each part of the timeline can use. */
export interface TimelineContext extends TimelineProps {
  readonly snap: V1PanelSnapshot; readonly worktree: ShownWorktree; /** The rows come from the host itself, and are not old. */ readonly isCurrent: boolean;
  readonly pendingDecisions: readonly DelegationDecisionRecord[]; readonly decisionOf: (caseId: string) => DelegationDecisionRecord | undefined;
}
