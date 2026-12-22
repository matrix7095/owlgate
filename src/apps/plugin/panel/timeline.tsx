import {
  Badge, Box, Button, Code, Collapsible, env, List, ListItem, RelativeTime, Row, Separator, Skeleton, Spinner, Stack, Text,
  type OrcaNode,
} from "orca";
import { formatRiskMatchesInline } from "../../../kernel/risk.js";
import { needsAttention, classifyPipelineAttention, resolveBlockerCounts } from "../../shared/pipeline-view.js";
import type { DelegationDecisionRecord } from "../../../ports/store.js";
import {
  DEFAULT_LOCALE, formatRelativeTimeCompact, m, shouldUseNativeRelativeTime,
  type LocalePreference, type SupportedLocale,
} from "../i18n/index.js";
import type {
  FindingView, ModelOptionView, PipelineGroupState, PipelineStepRiskMatchView, PipelineStepView, PipelineTotals, PolicyTestView, ProjectQualityReportView, RepoOptionView, V1PanelSnapshot, WorktreePipelineView,
} from "../v1-panel-service.js";
import { normalizeWorktreePath } from "../worktree-path.js";
import { parseCompensationSummary } from "./delegation.js";
import { formatRubricTitleById } from "./rubrics.js";
import {
  computeTodayTotals, findingSeverityLabel, findingSeverityTone, findingStatusInfo, formatCompactStepPill,
  formatDurationCompact, formatStepAgentModel, formatStepLabel, formatStepResultSnippet, formatTokensCompact, formatTotalsInline,
  formatWorktreeBriefSummary, pipelineStateLabel, pipelineStateTone, shortBranchLabel, shortSha7,
  stepVerdictLabel, stepVerdictTone, unconfirmedActivity, worktreeLeafLabel, type PanelTone,
} from "./format.js";

export type TimelineScope = "worktree" | "project" | "host";

export interface ActiveWorktreeSummary {
  readonly hostId: string; readonly path: string; readonly repoRoot: string | null;
  readonly displayName: string; readonly branch: string | null;
}

export interface TimelineViewProps {
  readonly locale?: SupportedLocale;
  readonly localePref?: LocalePreference;
  readonly snap: V1PanelSnapshot | null; readonly isLoading?: boolean; readonly hostId: string; readonly hostLabel: string;
  readonly scope: TimelineScope; readonly activeWt: ActiveWorktreeSummary | null; readonly selectedWorktreePath: string | null;
  readonly expandedStepKey: string | null; readonly jumpingStepKey?: string | null; readonly models: readonly ModelOptionView[]; readonly isStaleSnapshot: boolean;
  readonly lastSuccessClock: string | null; readonly emptyPreview: PolicyTestView | null;
  readonly attentionOnly?: boolean;
  readonly onFilter?: (enabled: boolean) => void;
  readonly returnScope?: TimelineScope | null;
  readonly onReturn?: (scope: TimelineScope) => void;
  readonly onScopeChange: (next: TimelineScope) => void; readonly onSelectWorktree: (worktreePath: string) => void;
  readonly onToggleStep: (stepKey: string) => void;
  readonly onJumpStep: (step: PipelineStepView, worktreePath: string, mode?: "open" | "resume") => void;
  readonly onOpenFile?: (worktreePath: string, file: string, line: number | null) => void;
  readonly onOpenPolicySettings?: () => void;
  readonly onCopyCommand?: (cmd: string) => void;
  readonly hideInlineStale?: boolean;
  readonly suppressAccentPrimary?: boolean;
  readonly reviewingCaseId?: string | null;
  readonly onReviewDecision?: (caseId: string, action: "accept" | "rollback") => void;
}

const getScopeTabs = (locale: SupportedLocale): readonly (readonly [TimelineScope, string])[] => [
  ["worktree", m.scope_worktree({}, { locale })],
  ["project", m.scope_project({}, { locale })],
  ["host", m.scope_host({}, { locale })],
];

const Grow = ({ children }: { readonly children?: OrcaNode }) => <Box grow minWidth={0}>{children}</Box>;
const NoShrink = ({ children }: { readonly children?: OrcaNode }) => <Box shrink={false}>{children}</Box>;
const SplitRow = ({ children }: { readonly children?: OrcaNode }) => <Row align="center" justify="between" gap="xs">{children}</Row>;
const HRow = ({ gap = "xs", wrap, children }: { readonly gap?: "xs" | "sm"; readonly wrap?: boolean; readonly children?: OrcaNode }) => (
  <Row align="center" gap={gap} {...(wrap ? { wrap: true } : {})}>{children}</Row>
);
export function Chip(p: { readonly tone?: PanelTone; readonly label: string; readonly pill?: boolean; readonly background?: "muted" | "card"; readonly fit?: boolean }) {
  const tone = p.tone ?? "neutral", isNeutral = tone === "neutral";
  return (
    <Box
      direction="row"
      align="center"
      {...(p.fit ? { minWidth: 0, maxWidth: "100%" as const } : { shrink: false })}
      paddingX={p.pill ? "sm" : "xs"}
      paddingY="none"
      radius={p.pill ? "full" : "sm"}
      border={isNeutral ? true : tone}
      background={isNeutral ? (p.background ?? "muted") : tone}
    >
      <Text size="xs" weight="medium" tone={tone} {...(p.fit ? { truncate: true } : {})} {...(!p.pill ? { muted: isNeutral } : {})}>
        {p.label}
      </Text>
    </Box>
  );
}
export const Segmented = (p: {
  readonly columns?: 1 | 2 | 3 | 4;
  readonly items: readonly { readonly id: string; readonly label: string; readonly active: boolean; readonly disabled?: boolean; readonly onPress: () => void }[];
}) => (
  <Box columns={p.columns ?? 2} gap="xs" padding="xs" radius="md" background="muted">
    {p.items.map((it) => (
      <Button
        key={it.id}
        variant={it.active ? "solid" : "ghost"}
        tone={it.active ? "accent" : "neutral"}
        size="xs"
        {...(it.disabled !== undefined ? { disabled: it.disabled } : {})}
        onPress={it.onPress}
      >
        {it.label}
      </Button>
    ))}
  </Box>
);
const RelTime = ({ at, locale, localePref = "auto" }: { readonly at: string; readonly locale: SupportedLocale; readonly localePref?: LocalePreference }) => {
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) return <Text size="xs" muted>—</Text>;
  if (shouldUseNativeRelativeTime(locale, env?.locale, localePref)) return <Text size="xs" muted><RelativeTime at={ms} format="short" muted /></Text>;
  return <Text size="xs" muted>{formatRelativeTimeCompact(ms, locale)}</Text>;
};

const TotalsGrid = ({
  totals, state, findings, steps, locale,
}: {
  readonly totals: PipelineTotals; readonly state?: PipelineGroupState;
  readonly findings?: readonly FindingView[]; readonly steps?: readonly PipelineStepView[];
  readonly locale: SupportedLocale;
}) => {
  const o = { locale };
  const bc = resolveBlockerCounts(totals, findings, steps);
  const issueCell = bc.open > 0
    ? bc.resolved > 0
      ? (
        <HRow>
          <NoShrink><Text size="sm" weight="semibold">{m.timeline_totals_issues_left_sep({ count: bc.open }, o)}</Text></NoShrink>
          <Grow><Text size="sm" weight="semibold" tone="success" truncate>{m.timeline_totals_issues_fixed({ count: bc.resolved }, o)}</Text></Grow>
        </HRow>
      )
      : <Text size="sm" weight="semibold" truncate>{m.timeline_totals_issues_left({ count: bc.open }, o)}</Text>
    : bc.blockers > 0
      ? <Text size="sm" weight="semibold" tone="success" truncate>{m.timeline_totals_issues_fixed({ count: bc.resolved }, o)}</Text>
      : bc.advisories > 0
        ? (
          <HRow>
            <NoShrink><Text size="sm" weight="semibold" tone="success">{m.timeline_totals_issues_clean({}, o)}</Text></NoShrink>
            <Grow><Text size="xs" muted truncate>{m.timeline_totals_issues_tips({ count: bc.advisories }, o)}</Text></Grow>
          </HRow>
        )
        : state === "pass"
          ? <Text size="sm" weight="semibold" tone="success" truncate>{m.common_none({}, o)}</Text>
          : <Text size="sm" weight="semibold">—</Text>;
  return (
    <Row gap="sm" align="start">
      <Box width="27%" shrink={false}><Stack gap="none"><Text size="xs" muted>{m.timeline_totals_time({}, o)}</Text><Text size="sm" weight="semibold" truncate>{formatDurationCompact(totals.durationMs)}</Text></Stack></Box>
      <Box width="28%" shrink={false}><Stack gap="none"><Text size="xs" muted>{m.timeline_totals_tokens({}, o)}</Text><Text size="sm" weight="semibold" truncate>{totals.tokens !== null ? `${formatTokensCompact(totals.tokens)} tok` : "—"}</Text></Stack></Box>
      <Grow>
        <Stack gap="none">
          <Text size="xs" muted>{m.timeline_totals_issues({}, o)}</Text>
          {issueCell}
        </Stack>
      </Grow>
    </Row>
  );
};

const StateIndicator = ({ running, tone, label, pillForDanger }: {
  readonly running?: boolean; readonly tone: PanelTone; readonly label: string; readonly pillForDanger?: boolean;
}) => running
  ? <HRow><Spinner label={label} labelHidden /><Text size="xs" weight="semibold" tone="neutral">{label}</Text></HRow>
  : pillForDanger && tone === "danger"
    ? <Badge tone="danger">{label}</Badge>
    : <Text size="xs" weight="semibold" tone={tone}>{label}</Text>;

const ScopeHeader = ({ title, subtitle, right }: { readonly title: string; readonly subtitle?: string | null; readonly right: OrcaNode }) => (
  <SplitRow>
    <Grow>
      <HRow gap="sm">
        <Box maxWidth="65%" minWidth={0} shrink><Text size="md" weight="semibold" truncate>{title}</Text></Box>
        {subtitle ? <Grow><Text size="xs" muted truncate>{subtitle}</Text></Grow> : null}
      </HRow>
    </Grow>
    <NoShrink>{right}</NoShrink>
  </SplitRow>
);

const WorktreeBriefList = ({ label, items, onSelect, locale, localePref }: {
  readonly label: string; readonly items: readonly WorktreePipelineView[]; readonly onSelect: (path: string) => void; readonly locale: SupportedLocale; readonly localePref: LocalePreference;
}) => (
  <List label={label}>
    {items.map((wt) => (
      <ListItem key={wt.worktreePath} onPress={() => onSelect(wt.worktreePath)}>
        <HRow gap="sm">
          <Text size="xs" tone={pipelineStateTone(wt.state, wt.steps[0] ?? null)}>●</Text>
          <Box maxWidth="45%" minWidth={0} shrink><Text size="xs" weight="medium" truncate>{worktreeLeafLabel(wt.worktreePath)}</Text></Box>
          <Grow><Text size="xs" muted truncate>{formatWorktreeBriefSummary(wt, locale)}</Text></Grow>
          <NoShrink><RelTime at={wt.updatedAt} locale={locale} localePref={localePref} /></NoShrink>
        </HRow>
      </ListItem>
    ))}
  </List>
);

function countStates(items: readonly WorktreePipelineView[]) {
  let human = 0, error = 0, unconfirmed = 0, running = 0, blocked = 0, pass = 0, skipped = 0;
  for (const p of items) {
    const attention = classifyPipelineAttention(p);
    if (attention === "human") human += 1;
    else if (attention === "error") error += 1;
    else if (p.state === "running" && unconfirmedActivity(p.steps)) unconfirmed += 1;
    else if (p.state === "running") running += 1;
    else if (p.state === "blocked") blocked += 1;
    else if (p.state === "pass") {
      if (p.steps[0]?.verdict === "skipped") skipped += 1;
      else pass += 1;
    }
  }
  return { human, error, unconfirmed, running, blocked, pass, skipped };
}

const isVerifiedSlug = (repo: string | null | undefined): boolean =>
  Boolean(repo && /^[^/\\:\s]+\/[^/\\:\s]+$/.test(repo) && !/^local\//i.test(repo));

function resolveProjectKeyForPipeline(
  p: Pick<WorktreePipelineView, "worktreePath" | "repo">,
  repos: readonly RepoOptionView[],
  locale: SupportedLocale,
  verifiedSlugByRoot?: ReadonlyMap<string, string>,
): { readonly key: string; readonly name: string } {
  const wtNorm = normalizeWorktreePath(p.worktreePath);
  const isLocalFallback = /^local\//i.test(p.repo);
  const repoNorm = isLocalFallback ? "" : normalizeWorktreePath(p.repo);
  const mappedSlug = (wtNorm && verifiedSlugByRoot?.get(wtNorm)) || (repoNorm && verifiedSlugByRoot?.get(repoNorm)) || (isVerifiedSlug(p.repo) ? p.repo.toLowerCase() : "");
  const hit = (raw: string) => {
    const n = normalizeWorktreePath(raw);
    if (!n) return false;
    if ((wtNorm && n === wtNorm) || (repoNorm && n === repoNorm)) return true;
    return Boolean(mappedSlug && verifiedSlugByRoot?.get(n) === mappedSlug);
  };
  for (const r of repos) {
    if (hit(r.path) || r.aliasPaths?.some(hit)) return { key: normalizeWorktreePath(r.path) || r.name, name: r.name || worktreeLeafLabel(r.path) };
  }
  if (mappedSlug) return { key: mappedSlug, name: mappedSlug.split("/").filter(Boolean).pop() ?? mappedSlug };
  if (p.repo && !isLocalFallback) return { key: repoNorm || p.repo.toLowerCase(), name: p.repo.includes("/") ? (p.repo.split("/").filter(Boolean).pop() ?? p.repo) : p.repo };
  const leaf = worktreeLeafLabel(p.worktreePath) || (p.repo ? (p.repo.split("/").filter(Boolean).pop() ?? p.repo) : "") || m.timeline_ungrouped({}, { locale });
  return { key: wtNorm || leaf, name: leaf };
}

const DecisionReviewActions = ({ caseId, reviewingCaseId, consequenceTip, locale, onReviewDecision }: {
  readonly caseId: string; readonly reviewingCaseId?: string | null | undefined; readonly consequenceTip?: string | undefined;
  readonly locale: SupportedLocale; readonly onReviewDecision?: (caseId: string, action: "accept" | "rollback") => void;
}) => !onReviewDecision ? null : (
  <HRow wrap>
    <Button variant="outline" size="xs" disabled={Boolean(reviewingCaseId)} onPress={() => onReviewDecision(caseId, "accept")}>
      {reviewingCaseId === caseId ? m.common_submitting({}, { locale }) : m.delegation_accept({}, { locale })}
    </Button>
    <Button
      variant="outline"
      size="xs"
      tooltip={consequenceTip ?? m.delegation_rollback_tip({}, { locale })}
      disabled={Boolean(reviewingCaseId)}
      onPress={() => onReviewDecision(caseId, "rollback")}
    >
      {m.delegation_rollback({}, { locale })}
    </Button>
  </HRow>
);

const PREVIEW_COMMAND = "owlgate policy test --explain";

const WhyCommandRow = ({ caseId, hostId, hostLabel, locale, onCopyCommand }: {
  readonly caseId: string; readonly hostId: string; readonly hostLabel: string;
  readonly locale: SupportedLocale; readonly onCopyCommand?: (cmd: string) => void;
}) => {
  const o = { locale }, cmd = `owlgate why ${caseId}`;
  const prefix = hostId === "local" ? m.timeline_why_label({}, o) : m.timeline_why_remote_label({ host: hostLabel }, o);
  return (
    <HRow wrap>
      <Text size="xs" muted>{prefix}</Text>
      <Code>{cmd}</Code>
      {onCopyCommand ? (
        <Button variant="ghost" size="xs" icon="copy" onPress={() => onCopyCommand(cmd)}>
          {m.common_copy({}, o)}
        </Button>
      ) : null}
    </HRow>
  );
};

const StepJumpControl = ({ step, worktreePath, alive, jumpingStepKey, suppressAccentPrimary = false, locale, onJumpStep }: {
  readonly step: PipelineStepView; readonly worktreePath: string; readonly alive: boolean;
  readonly jumpingStepKey?: string | null | undefined; readonly suppressAccentPrimary?: boolean; readonly locale: SupportedLocale;
  readonly onJumpStep: (step: PipelineStepView, worktreePath: string, mode?: "open" | "resume") => void;
}) => {
  const o = { locale }, busy = jumpingStepKey === step.key;
  const busyLabel = alive ? m.timeline_btn_opening({}, o) : m.timeline_btn_resuming({}, o);
  const useAccent = alive && !suppressAccentPrimary;
  return (
    <HRow>
      {busy ? <Spinner label={busyLabel} labelHidden /> : null}
      <Button
        variant={useAccent ? "solid" : "outline"} tone={useAccent ? "accent" : "neutral"} size="xs"
        disabled={Boolean(jumpingStepKey)} onPress={() => onJumpStep(step, worktreePath, alive ? "open" : "resume")}
      >
        {busy ? busyLabel : alive ? m.timeline_btn_open({}, o) : m.timeline_btn_resume({}, o)}
      </Button>
    </HRow>
  );
};

function humanNextStep(step: PipelineStepView, locale: SupportedLocale): string {
  const o = { locale };
  if (step.attention === "reviewer_question") {
    return step.terminalHandle ? m.timeline_next_question({}, o) : m.timeline_next_question_no_handle({}, o);
  }
  if (step.attention === "invalid_conclusion") return m.timeline_next_invalid({}, o);
  if (step.risk?.reviewBlocking === true && step.risk.matches.length > 0) {
    return m.timeline_next_l2_block({ detail: formatRiskMatchesInline(step.risk.matches) }, o);
  }
  if (step.role === "oracle") {
    if (step.kind === "decide") return m.timeline_next_decide({}, o);
    if (step.kind === "plan") {
      if (step.conclusion === "CONFIRM") return m.timeline_next_confirm({}, o);
      if (step.conclusion === "ASK_OWNER") return m.timeline_next_owner({}, o);
      return m.timeline_next_plan({}, o);
    }
    if (step.kind === "arbitrate") return m.timeline_next_arbitrate({}, o);
  }
  if (step.conclusion === "BLOCK") return m.timeline_next_blockers({}, o);
  return m.timeline_next_review({}, o);
}

function RiskMatchesBlock({
  matches, blocking, worktreePath, locale, onOpenFile,
}: {
  readonly matches: readonly PipelineStepRiskMatchView[];
  readonly blocking: boolean;
  readonly worktreePath?: string;
  readonly locale: SupportedLocale;
  readonly onOpenFile?: (worktreePath: string, file: string, line: number | null) => void;
}) {
  if (matches.length === 0) return null;
  const o = { locale };
  return (
    <Stack gap="xs">
      <Text size="xs" weight="semibold" tone={blocking ? "danger" : "warning"}>
        {blocking ? m.timeline_risk_block_heading({}, o) : m.timeline_risk_warn_heading({}, o)}
      </Text>
      {matches.map((rm, idx) => (
        <Stack key={`${rm.id}:${rm.reviewMode}:${idx}`} gap="none">
          <HRow wrap>
            <Code>{rm.id}</Code>
            {rm.reason ? <Grow><Text size="xs">{rm.reason}</Text></Grow> : null}
          </HRow>
          {rm.matchedPaths.length > 0 ? (
            <HRow wrap>
              <Text size="xs" muted>{m.timeline_risk_files_label({}, o)}</Text>
              {rm.matchedPaths.map((fp, fIdx) => (
                worktreePath && onOpenFile ? (
                  <Button
                    key={`${fp}:${fIdx}`}
                    variant="ghost"
                    tone="accent"
                    size="xs"
                    tooltip={m.timeline_open_file_tip({ loc: fp }, o)}
                    onPress={() => onOpenFile(worktreePath, fp, null)}
                  >
                    {fp}
                  </Button>
                ) : (
                  <Code key={`${fp}:${fIdx}`}>{fp}</Code>
                )
              ))}
            </HRow>
          ) : null}
        </Stack>
      ))}
    </Stack>
  );
}

function StepDetailBox({
  step, worktreePath, findings, decision, reviewingCaseId, jumpingStepKey, hostId, hostLabel, cliMissing, suppressAccentPrimary = false, locale,
  onJumpStep, onOpenFile, onCopyCommand, onReviewDecision,
}: {
  readonly step: PipelineStepView; readonly worktreePath: string; readonly findings: readonly FindingView[];
  readonly decision?: DelegationDecisionRecord | null;
  readonly reviewingCaseId?: string | null;
  readonly jumpingStepKey?: string | null;
  readonly hostId: string;
  readonly hostLabel: string;
  readonly cliMissing?: boolean;
  readonly suppressAccentPrimary?: boolean;
  readonly locale: SupportedLocale;
  readonly onJumpStep: (step: PipelineStepView, worktreePath: string, mode?: "open" | "resume") => void;
  readonly onOpenFile?: (worktreePath: string, file: string, line: number | null) => void;
  readonly onCopyCommand?: (cmd: string) => void;
  readonly onReviewDecision?: (caseId: string, action: "accept" | "rollback") => void;
}) {
  const o = { locale };
  const byId = new Map<string, FindingView>();
  for (const f of findings) if (f.caseId ? f.caseId === step.caseId : !byId.has(f.id)) byId.set(f.id, f);
  const pick = (ids: readonly string[]) => ids.map((id) => byId.get(id)).filter((f): f is FindingView => Boolean(f));
  const raisedItems = pick(step.raised), resolvedItems = pick(step.resolved);
  const shownIds = new Set([...step.raised, ...step.resolved]);
  const remainingItems = pick((step.remaining ?? []).filter((id) => !shownIds.has(id)));
  const targetById = step.kind === "arbitrate" && step.targetCaseId
    ? new Map(findings.filter((f) => f.caseId === step.targetCaseId).map((f) => [f.id, f])) : new Map<string, FindingView>();
  const disputedItems = step.kind === "arbitrate"
    ? (step.rulings ?? []).map((r) => ({ key: `${step.key}:${r.findingId}`, dispute: targetById.get(r.findingId)?.dispute ?? null, rulingReason: r.reason || null })).filter((x) => Boolean(x.dispute || x.rulingReason))
    : Array.from(byId.values()).filter((f) => (step.raised.includes(f.id) || step.resolved.includes(f.id) || (step.remaining?.includes(f.id) ?? false)) && Boolean(f.dispute || f.rulingReason))
        .map((f) => ({ key: `${f.caseId || step.caseId}:${f.id}`, dispute: f.dispute, rulingReason: f.rulingReason }));
  const sha = shortSha7(step.trigger.headSha);
  const triggerParts = [step.trigger.ruleIndex !== null ? m.timeline_rule_index({ index: step.trigger.ruleIndex }, o) : null, step.trigger.reason || null].filter(Boolean);
  const renderFindingBlock = (f: FindingView, keyPrefix: string) => {
    const st = findingStatusInfo(f, {
      advisoryStep: step.verdict === "approve" || step.verdict === "pass",
      approvedPlanStep: step.kind === "plan" && step.verdict === "approve",
      locale,
    });
    const loc = f.file ? `${f.file}${f.line !== null ? `:${f.line}` : ""}` : null;
    const ac = f.acceptanceCriteria?.trim() || null, ev = f.evidence?.trim() || null, rp = f.repro?.trim() || null;
    return (
      <Stack key={`${keyPrefix}-${f.caseId || step.caseId}-${f.id}`} gap="none">
        <Row gap="xs" align="center" wrap>
          <Text size="xs" weight="semibold" tone={findingSeverityTone(f.severity)}>{findingSeverityLabel(f.severity, locale)}</Text>
          <Grow><Text size="xs">{f.claim}</Text></Grow>
          {loc && f.file && onOpenFile ? (
            <Button
              variant="ghost"
              tone="accent"
              size="xs"
              tooltip={f.line !== null ? m.timeline_open_file_line_tip({ loc, line: f.line }, o) : m.timeline_open_file_tip({ loc }, o)}
              onPress={() => onOpenFile(worktreePath, f.file!, f.line)}
            >
              {loc}
            </Button>
          ) : loc ? <Text size="xs" muted>{loc}</Text> : null}
          {st ? <Text size="xs" tone={st.tone} {...(st.tone === "neutral" ? { muted: true } : {})}>{st.label}</Text> : null}
        </Row>
        {ac ? <Text size="xs" muted>{m.timeline_fix_criteria_prefix({ text: ac }, o)}</Text> : null}
        {ev ? <Text size="xs" muted>{m.timeline_evidence_prefix({ text: ev }, o)}</Text> : null}
        {rp ? <HRow wrap><Text size="xs" muted>{m.timeline_repro_label({}, o)}</Text><Code>{rp}</Code></HRow> : null}
      </Stack>
    );
  };

  return (
    <Box background="muted" radius="md" padding="sm" gap="xs">
      {triggerParts.length > 0 || sha ? (
        <HRow wrap><Text size="xs" muted>{m.timeline_trigger_prefix({ text: triggerParts.join(" · ") || step.trigger.kind }, o)}</Text>{sha ? <Code>{sha}</Code> : null}</HRow>
      ) : null}
      {step.risk && step.risk.matches.length > 0 ? (
        <RiskMatchesBlock
          matches={step.risk.matches}
          blocking={step.risk.reviewBlocking}
          worktreePath={worktreePath}
          locale={locale}
          {...(onOpenFile ? { onOpenFile } : {})}
        />
      ) : null}
      {raisedItems.length > 0 ? (
        <Stack gap="xs">
          {raisedItems.map((f) => renderFindingBlock(f, "raised"))}
        </Stack>
      ) : null}
      {remainingItems.length > 0 ? (
        <Stack gap="xs">
          <Text size="xs" weight="medium" muted>{m.timeline_remaining_heading({ count: remainingItems.length }, o)}</Text>
          {remainingItems.map((f) => renderFindingBlock(f, "rem"))}
        </Stack>
      ) : null}
      {resolvedItems.length > 0 ? (
        <Stack gap="xs">
          <Text size="xs" tone="success" weight="medium">{m.timeline_fixed_heading({ count: resolvedItems.length }, o)}</Text>
          {resolvedItems.map((f) => (
            <Row key={`res-${f.caseId || step.caseId}-${f.id}`} gap="xs" align="center" wrap>
              <Text size="xs" tone="success">{m.timeline_fixed_badge({}, o)}</Text>
              <Grow><Text size="xs" muted>{f.claim}</Text></Grow>
            </Row>
          ))}
        </Stack>
      ) : null}
      {disputedItems.length > 0 ? (
        <Stack gap="xs">
          {disputedItems.map((f) => (
            <Stack key={`disp-${f.key}`} gap="none">
              {f.dispute ? <Text size="xs" muted>{m.timeline_dispute_prefix({ text: f.dispute }, o)}</Text> : null}
              {f.rulingReason ? <Text size="xs">{m.timeline_ruling_prefix({ text: f.rulingReason }, o)}</Text> : null}
            </Stack>
          ))}
        </Stack>
      ) : null}
      {step.summary && raisedItems.length === 0 && remainingItems.length === 0 && resolvedItems.length === 0 && !(step.risk && step.risk.reviewBlocking && step.risk.matches.length > 0) ? <Text size="xs">{step.summary}</Text> : null}
      {!cliMissing && step.caseId && (step.verdict === "block" || step.verdict === "revise" || step.verdict === "human" || step.verdict === "error" || step.verdict === "tampered") ? (
        <WhyCommandRow caseId={step.caseId} hostId={hostId} hostLabel={hostLabel} locale={locale} {...(onCopyCommand ? { onCopyCommand } : {})} />
      ) : null}
      {step.kind === "decide" && decision ? (() => {
        const comp = parseCompensationSummary(decision.compensationJson, locale);
        return (
          <Stack gap="xs">
            {decision.rationale && decision.rationale !== step.summary ? <Text size="xs" muted>{decision.rationale}</Text> : null}
            {comp ? <HRow wrap><Text size="xs" muted>{comp.label}</Text><Code>{comp.detail}</Code></HRow> : <Text size="xs" muted>{m.delegation_rollback_tip({}, o)}</Text>}
            {decision.reviewStatus === "accepted" ? <Text size="xs" tone="success">{m.delegation_accepted({}, o)}</Text>
              : decision.reviewStatus === "rolled_back" ? <Text size="xs" tone="warning">{m.delegation_rolled_back({}, o)}</Text>
                : (
                  <DecisionReviewActions
                    caseId={decision.caseId}
                    reviewingCaseId={reviewingCaseId}
                    consequenceTip={comp ? `${comp.label} ${comp.detail}` : undefined}
                    locale={locale}
                    {...(onReviewDecision ? { onReviewDecision } : {})}
                  />
                )}
          </Stack>
        );
      })() : null}
      {step.attention !== "reviewer_question" && (step.sessionId !== null || step.terminalHandle !== null) ? (
        <StepJumpControl
          step={step}
          worktreePath={worktreePath}
          alive={step.attention !== "invalid_conclusion" && step.sessionAlive}
          jumpingStepKey={jumpingStepKey}
          suppressAccentPrimary={suppressAccentPrimary}
          locale={locale}
          onJumpStep={onJumpStep}
        />
      ) : null}
    </Box>
  );
}

export function resolveTimelineScope(
  snap: V1PanelSnapshot, hostId: string, hostLabel: string, activeWt: ActiveWorktreeSummary | null,
  selectedWorktreePath: string | null, locale: SupportedLocale,
) {
  const hostMatchesActiveWt = Boolean(activeWt && activeWt.hostId === hostId && activeWt.path);
  const pipelines = snap.pipelines ?? [], repos = snap.repos ?? [];
  const targetWorktreePath = selectedWorktreePath || (hostMatchesActiveWt ? activeWt!.path : (pipelines[0]?.worktreePath ?? null));
  const targetNorm = normalizeWorktreePath(targetWorktreePath);
  const currentPipeline = targetNorm ? (pipelines.find((p) => normalizeWorktreePath(p.worktreePath) === targetNorm) ?? null) : null;
  const targetIsActiveWt = Boolean(targetNorm && hostMatchesActiveWt && normalizeWorktreePath(activeWt!.path) === targetNorm);
  const displayWtName = (targetIsActiveWt ? worktreeLeafLabel(activeWt!.path) || activeWt!.displayName : worktreeLeafLabel(targetWorktreePath)) || worktreeLeafLabel(snap.repoRoot) || hostLabel;
  const rawWtBranch = shortBranchLabel(currentPipeline?.branch ?? (targetIsActiveWt ? activeWt!.branch : null));
  const displayWtBranch = rawWtBranch && rawWtBranch.toLowerCase() === displayWtName.toLowerCase() ? "" : rawWtBranch;

  const groupByProject = () => {
    const verifiedSlugByRoot = new Map<string, string>();
    for (const p of pipelines) {
      if (isVerifiedSlug(p.repo)) {
        const wn = normalizeWorktreePath(p.worktreePath);
        if (wn && !verifiedSlugByRoot.has(wn)) verifiedSlugByRoot.set(wn, p.repo.toLowerCase());
      }
    }
    for (const r of snap.projectReports ?? []) {
      if (isVerifiedSlug(r.repo)) {
        const slugLower = r.repo.toLowerCase();
        for (const cand of [r.repoRoot, r.worktreePath, ...(r.worktreePaths ?? [])]) {
          const cn = normalizeWorktreePath(cand);
          if (cn && !verifiedSlugByRoot.has(cn)) verifiedSlugByRoot.set(cn, slugLower);
        }
      }
    }

    const currentProjectInfo = currentPipeline
      ? resolveProjectKeyForPipeline(currentPipeline, repos, locale, verifiedSlugByRoot)
      : targetWorktreePath
        ? resolveProjectKeyForPipeline({ worktreePath: targetWorktreePath, repo: activeWt?.repoRoot ?? snap.repoRoot ?? "" }, repos, locale, verifiedSlugByRoot)
        : repos[0] ? { key: normalizeWorktreePath(repos[0].path) || repos[0].name, name: repos[0].name } : { key: "default", name: hostLabel };

    const pipelinesByProject = new Map<string, { readonly name: string; readonly items: WorktreePipelineView[] }>();
    for (const p of pipelines) {
      const info = resolveProjectKeyForPipeline(p, repos, locale, verifiedSlugByRoot);
      const bucket = pipelinesByProject.get(info.key);
      if (bucket) bucket.items.push(p); else pipelinesByProject.set(info.key, { name: info.name, items: [p] });
    }
    const projectPipelines: WorktreePipelineView[] = [...(pipelinesByProject.get(currentProjectInfo.key)?.items ?? [])];
    if (targetNorm && targetWorktreePath && !projectPipelines.some((p) => normalizeWorktreePath(p.worktreePath) === targetNorm)) {
      projectPipelines.push({
        worktreePath: targetWorktreePath, repo: activeWt?.repoRoot ?? snap.repoRoot ?? "", branch: displayWtBranch || null,
        updatedAt: "", state: "idle", totals: { durationMs: null, tokens: null, findings: 0, resolved: 0, open: 0 }, steps: [], findings: [],
      });
    }
    projectPipelines.sort((a, b) => (a.steps.length === 0) !== (b.steps.length === 0) ? (a.steps.length === 0 ? 1 : -1) : Date.parse(b.updatedAt || "0") - Date.parse(a.updatedAt || "0"));

    const matchesProject = (worktreePath: string, repo = "") =>
      resolveProjectKeyForPipeline({ worktreePath, repo }, repos, locale, verifiedSlugByRoot).key === currentProjectInfo.key ||
      (!repo && projectPipelines.some((p) => normalizeWorktreePath(p.worktreePath) === normalizeWorktreePath(worktreePath)));
    return { verifiedSlugByRoot, currentProjectInfo, pipelinesByProject, projectPipelines, matchesProject };
  };

  return { pipelines, repos, hostMatchesActiveWt, targetWorktreePath, targetNorm, currentPipeline, targetIsActiveWt, displayWtName, displayWtBranch, groupByProject };
}

export function TimelineView({
  locale = DEFAULT_LOCALE, localePref = "auto", snap, isLoading = true, hostId, hostLabel, scope, activeWt, selectedWorktreePath,
  expandedStepKey, jumpingStepKey = null, models, isStaleSnapshot, hideInlineStale = false, suppressAccentPrimary = false, lastSuccessClock, emptyPreview,
  attentionOnly = false, onFilter, returnScope, onReturn,
  onScopeChange, onSelectWorktree, onToggleStep, onJumpStep, onOpenFile, onOpenPolicySettings, onCopyCommand,
  reviewingCaseId = null, onReviewDecision,
}: TimelineViewProps) {
  const o = { locale };
  if (!snap) {
    const showWt = Boolean(activeWt && activeWt.hostId === hostId && activeWt.displayName);
    if (!isLoading) {
      return (
        <Stack gap="xs">
          <Text size="sm" weight="semibold" truncate>{showWt ? activeWt!.displayName : hostLabel}</Text>
          <Text size="xs" muted>{m.panel_no_snapshot_body({}, o)}</Text>
        </Stack>
      );
    }
    return (
      <Stack gap="md">
        {showWt ? <Text size="sm" weight="semibold" truncate>{activeWt!.displayName}</Text> : null}
        <Skeleton shape="text" lines={2} label={m.timeline_skeleton_title({}, o)} />
        <Separator />
        <Skeleton shape="block" lines={3} label={m.timeline_skeleton_steps({}, o)} />
      </Stack>
    );
  }

  const pendingDecisions = snap.delegation?.pendingDecisions ?? [];
  const recentDecisions = snap.delegation?.recentDecisions ?? [];
  const decisionByCaseId = new Map<string, DelegationDecisionRecord>();
  for (const d of recentDecisions) decisionByCaseId.set(d.caseId, d);
  for (const d of pendingDecisions) decisionByCaseId.set(d.caseId, d);
  const { pipelines, repos, hostMatchesActiveWt, targetNorm, currentPipeline, targetIsActiveWt, displayWtName, displayWtBranch, groupByProject } = resolveTimelineScope(snap, hostId, hostLabel, activeWt, selectedWorktreePath, locale);

  const filterControl = (items: readonly WorktreePipelineView[]) => {
    const count = items.filter(needsAttention).length;
    if (!onFilter || (!attentionOnly && !count)) return null;
    return <Segmented columns={2} items={[
      { id: "all", label: m.timeline_filter_all({ count: items.length }, o), active: !attentionOnly, onPress: () => onFilter(false) },
      { id: "attention", label: m.timeline_filter_attention({ count }, o), active: attentionOnly, onPress: () => onFilter(true) },
    ]} />;
  };

  const staleLine = isStaleSnapshot && !hideInlineStale
    ? <Text size="xs" muted>{lastSuccessClock ? m.timeline_stale_prior({ clock: lastSuccessClock }, o) : m.timeline_stale_never({}, o)}</Text> : null;
  const current = snap.hostId === hostId && !isStaleSnapshot && !snap.hostError && !snap.cliMissing;
  const syncedAt = snap.timelineSyncedAt;
  const ageSeconds = syncedAt ? Math.floor((Date.now() - Date.parse(syncedAt)) / 1000) : NaN;
  const syncLine = current && hostId !== "local" ? (
    <HRow>
      <Box minWidth={0} shrink><Text size="xs" muted truncate>{hostLabel}</Text></Box>
      <NoShrink>
        {syncedAt && ageSeconds >= 0 ? (
          <HRow>
            <Text size="xs" muted>·</Text>
            <Text size="xs" muted>{m.timeline_last_sync({}, o)}</Text>
            {ageSeconds > 0 && ageSeconds < 60
              ? <Text size="xs" muted>{m.timeline_sync_seconds({ seconds: ageSeconds }, o)}</Text>
              : <RelTime at={syncedAt} locale={locale} localePref={localePref} />}
          </HRow>
        ) : <Text size="xs" muted>{m.timeline_sync_unknown({}, o)}</Text>}
      </NoShrink>
    </HRow>
  ) : null;
  const diff = snap.worktreeDiff && targetNorm && normalizeWorktreePath(snap.worktreeDiff.worktreePath) === targetNorm ? snap.worktreeDiff : null;
  const diffLine = !diff ? null : diff.scope === "clean"
    ? <HRow wrap><Text size="xs" muted>{m.timeline_diff_label({}, o)}</Text><Text size="xs" muted>{m.timeline_diff_clean({}, o)}</Text></HRow>
    : (
      <HRow wrap>
        <Text size="xs" muted>{m.timeline_diff_label({}, o)}</Text>
        <Text size="xs" muted>{m.timeline_diff_files({ scope: diff.scope === "working" ? m.timeline_diff_working({}, o) : m.timeline_diff_branch({}, o), files: diff.files }, o)}</Text>
        <Text size="xs" weight="semibold" tone="success">{`+${diff.added.toLocaleString("en-US")}`}</Text>
        <Text size="xs" weight="semibold" tone="danger">{`-${diff.deleted.toLocaleString("en-US")}`}</Text>
      </HRow>
    );

  const renderScopeHeadlineBadge = (items: readonly WorktreePipelineView[]) => {
    const c = countStates(items);
    if (c.human > 0) return <Badge tone="danger">{m.timeline_count_human({ count: c.human }, o)}</Badge>;
    if (c.error > 0) return <Badge tone="danger">{m.timeline_count_error({ count: c.error }, o)}</Badge>;
    if (c.unconfirmed > 0) return <StateIndicator tone="neutral" label={m.status_unconfirmed({}, o)} />;
    if (c.running > 0) return <StateIndicator running tone="neutral" label={m.timeline_count_running({ count: c.running }, o)} />;
    if (c.blocked > 0) return <Text size="xs" tone="neutral" weight="semibold">{m.timeline_count_blocked({ count: c.blocked }, o)}</Text>;
    if (c.pass > 0) return <Text size="xs" tone="success" weight="semibold">{m.status_pass({}, o)}</Text>;
    if (c.skipped > 0) return <Text size="xs" tone="warning" weight="semibold">{m.status_skipped({}, o)}</Text>;
    return <Text size="xs" muted>{m.status_idle({}, o)}</Text>;
  };

  const renderPendingDecisionsBlock = (items: readonly DelegationDecisionRecord[], leadingSeparator: boolean) => (
    <Stack gap="xs">
      {leadingSeparator ? <Separator /> : null}
      <SplitRow>
        <Text size="sm" weight="semibold">{m.delegation_pending_title({}, o)}</Text>
        <Badge tone="warning">{m.delegation_pending_count({ count: items.length }, o)}</Badge>
      </SplitRow>
      {items.map((d, idx) => {
        const comp = parseCompensationSummary(d.compensationJson, locale);
        return (
          <Stack key={d.caseId} gap="xs">
            {idx > 0 ? <Separator /> : null}
            <SplitRow>
              <Grow><Text size="xs" weight="semibold" tone="success" truncate>{d.optionId ? m.status_decided_opt({ option: d.optionId }, o) : d.route}</Text></Grow>
              <NoShrink><RelTime at={d.createdAt} locale={locale} localePref={localePref} /></NoShrink>
            </SplitRow>
            {d.rationale ? <Text size="xs" muted>{d.rationale}</Text> : null}
            {comp ? <HRow wrap><Text size="xs" muted>{comp.label}</Text><Code>{comp.detail}</Code></HRow> : <Text size="xs" muted>{m.delegation_rollback_tip({}, o)}</Text>}
            <DecisionReviewActions
              caseId={d.caseId}
              reviewingCaseId={reviewingCaseId}
              consequenceTip={comp ? `${comp.label} ${comp.detail}` : undefined}
              locale={locale}
              {...(onReviewDecision ? { onReviewDecision } : {})}
            />
          </Stack>
        );
      })}
      <Separator />
    </Stack>
  );

  const renderWorktreeScope = () => {
    const hasSteps = Boolean(currentPipeline && currentPipeline.steps.length > 0);
    const wtCaseIds = new Set((currentPipeline?.steps ?? []).map((s) => s.caseId));
    const wtPendingDecisions = pendingDecisions.filter((d) => wtCaseIds.has(d.caseId));
    const wtState = currentPipeline?.state ?? "idle";
    const rightBadge = hasSteps
      ? <StateIndicator running={wtState === "running" && !unconfirmedActivity(currentPipeline!.steps)} tone={pipelineStateTone(wtState, currentPipeline!.steps[0] ?? null)} label={pipelineStateLabel(wtState, currentPipeline!.steps[0] ?? null, locale, currentPipeline!.steps)} pillForDanger />
      : <Text size="xs" muted>{m.status_idle({}, o)}</Text>;
    const previewActionText = emptyPreview?.action === "skip"
      ? m.timeline_empty_preview_skip({}, o)
      : emptyPreview?.action === "human"
        ? m.timeline_empty_preview_human({}, o)
        : emptyPreview?.riskWarnings && emptyPreview.riskWarnings.length > 0
          ? m.timeline_empty_preview_review_warn({}, o)
          : m.timeline_empty_preview_review({}, o);
    return (
      <Stack gap="sm">
        <Stack gap="sm">
          <ScopeHeader title={displayWtName} subtitle={displayWtBranch} right={rightBadge} />
          {hasSteps ? <TotalsGrid totals={currentPipeline!.totals} state={wtState} findings={currentPipeline!.findings} steps={currentPipeline!.steps} locale={locale} /> : null}
          {diffLine}{syncLine}{staleLine}
        </Stack>
        <Separator />
        {wtPendingDecisions.length > 0 ? renderPendingDecisionsBlock(wtPendingDecisions, false) : null}
        {!hasSteps ? (
          <Stack gap="sm">
            <Text size="sm" weight="semibold">{m.timeline_empty_title({}, o)}</Text>
            {emptyPreview?.ok ? (
              <Box background="muted" radius="md" padding="sm" gap="xs">
                <Text size="xs" muted>{m.timeline_empty_preview_label({}, o)}</Text>
                <Text size="xs" weight="medium">{previewActionText}</Text>
                <Text size="xs" muted truncate>
                  {[emptyPreview.ruleIndex != null ? m.timeline_rule_index({ index: emptyPreview.ruleIndex }, o) : null, emptyPreview.reason || null,
                    emptyPreview.agent && emptyPreview.model ? formatStepAgentModel({ agent: emptyPreview.agent, model: emptyPreview.model }, models) : null].filter(Boolean).join(" · ")}
                </Text>
                {emptyPreview.riskMatches && emptyPreview.riskMatches.length > 0 ? (
                  <RiskMatchesBlock
                    matches={emptyPreview.riskMatches}
                    blocking={Boolean(emptyPreview.reviewBlocking || emptyPreview.action === "human")}
                    locale={locale}
                  />
                ) : null}
              </Box>
            ) : null}
            {current ? (
              <Stack gap="xs">
                <Text size="sm" weight="semibold">{m.timeline_empty_try({}, o)}</Text>
                <Text size="xs" muted>{m.timeline_empty_bounds({}, o)}</Text>
                <HRow wrap>
                  {hostId !== "local" ? <Text size="xs" muted>{m.timeline_why_remote_label({ host: hostLabel }, o)}</Text> : null}
                  <Code>{PREVIEW_COMMAND}</Code>
                  {onCopyCommand ? (
                    <Button variant="ghost" size="xs" icon="copy" onPress={() => onCopyCommand(PREVIEW_COMMAND)}>
                      {m.common_copy({}, o)}
                    </Button>
                  ) : null}
                </HRow>
                {emptyPreview?.action === "review" && emptyPreview.ok && !snap.paused ? (
                  <HRow wrap><Text size="xs" muted>{m.timeline_empty_verify({}, o)}</Text><Code>owlgate review</Code></HRow>
                ) : null}
                {snap.delegation?.enabled && !snap.paused && snap.presence === "online" ? (
                  <Text size="xs" muted>{m.timeline_empty_delegate({}, o)}</Text>
                ) : null}
              </Stack>
            ) : null}
            {!snap.cliMissing ? (
              <HRow wrap><Text size="xs" muted>{m.timeline_empty_hint_plan({}, o)}</Text><Code>owlgate oracle plan</Code></HRow>
            ) : null}
            {!snap.cliMissing && onOpenPolicySettings ? (
              <Row>
                <Button variant="ghost" tone="accent" size="xs" onPress={onOpenPolicySettings}>{m.timeline_empty_open_policy({}, o)}</Button>
              </Row>
            ) : null}
          </Stack>
        ) : (() => {
          const renderStepItem = (step: PipelineStepView) => {
            const isExpanded = expandedStepKey === step.key, isRunning = step.verdict === "running";
            const vTone = stepVerdictTone(step.verdict), agentModel = formatStepAgentModel(step, models);
            const stepLbl = formatStepLabel(step, locale);
            const warnIds = step.risk && !step.risk.reviewBlocking && step.risk.ruleIds.length > 0 ? step.risk.ruleIds.join(", ") : "";
            const metaLine = [formatDurationCompact(step.durationMs), formatTokensCompact(step.tokens), warnIds, formatStepResultSnippet(step, locale)].filter((x) => x && x !== "—").join(" · ") || "—";
            return (
              <ListItem key={step.key} current={isExpanded} onPress={() => onToggleStep(step.key)}>
                <Stack gap="none">
                  <SplitRow>
                    <Grow>
                      <HRow>
                        <Text size="xs" tone={vTone}>●</Text>
                        <NoShrink><Text size="sm" weight="semibold">{`${isExpanded ? "▾" : "▸"} ${stepLbl}`}</Text></NoShrink>
                        {agentModel ? <Grow><Text size="xs" muted truncate>{agentModel}</Text></Grow> : null}
                      </HRow>
                    </Grow>
                    <NoShrink><StateIndicator running={isRunning && !step.unconfirmedSince} tone={vTone} label={step.unconfirmedSince ? m.status_unconfirmed({}, o) : stepVerdictLabel(step.verdict, step.conclusion, locale)} pillForDanger /></NoShrink>
                  </SplitRow>
                  <SplitRow>
                    <Grow><Text size="xs" muted truncate>{step.unconfirmedSince ? step.caseId + " · " + m.timeline_last_update({}, o) : metaLine}</Text></Grow>
                    <NoShrink><RelTime at={step.unconfirmedSince || step.endedAt || step.startedAt} locale={locale} localePref={localePref} /></NoShrink>
                  </SplitRow>
                </Stack>
              </ListItem>
            );
          };
          const blocks: OrcaNode[] = [];
          let plainBatch: PipelineStepView[] = [];
          const flushPlainBatch = () => {
            if (plainBatch.length === 0) return;
            const batch = plainBatch;
            plainBatch = [];
            blocks.push(
              <List key={`steps-${batch[0]!.key}`} label={m.timeline_list_step_aria({ label: displayWtName }, o)}>
                {batch.map(renderStepItem)}
              </List>,
            );
          };
          currentPipeline!.steps.forEach((step, index) => {
            const needsHuman = current && index === 0 && wtState === "human" && step.verdict === "human";
            const openQuestion = needsHuman && step.attention === "reviewer_question" && Boolean(step.terminalHandle);
            const isExpanded = expandedStepKey === step.key, isRunning = step.verdict === "running";
            const showCollapsedRiskWarning = current && index === 0 && !isExpanded && Boolean(step.risk && !step.risk.reviewBlocking && step.risk.matches.length > 0);
            const showCollapsedWhy = current && index === 0 && !isExpanded && !snap.cliMissing && Boolean(step.caseId) && (wtState === "human" || wtState === "blocked");
            const showInlineJump = (current && isRunning && !isExpanded) || openQuestion;
            const highlightRunning = current && isRunning;
            if (!needsHuman && !showCollapsedRiskWarning && !showCollapsedWhy && !showInlineJump && !isExpanded && !highlightRunning) {
              plainBatch.push(step);
              return;
            }
            flushPlainBatch();
            const stepLbl = formatStepLabel(step, locale);
            blocks.push(
              <Stack key={step.key} gap="xs">
                <Box direction="column" gap="xs" background={highlightRunning ? "muted" : "none"} {...(highlightRunning ? { border: true } : {})} radius="sm" paddingX={highlightRunning ? "xs" : "none"} paddingY={highlightRunning ? "xs" : "none"}>
                  <List label={m.timeline_list_step_aria({ label: stepLbl }, o)}>
                    {renderStepItem(step)}
                  </List>
                  {needsHuman ? <Box paddingX="xs"><Text size="xs">{humanNextStep(step, locale)}</Text></Box> : null}
                  {showCollapsedRiskWarning ? (
                    <Box paddingX="xs">
                      <Text size="xs" tone="warning">
                        {m.timeline_risk_warn_inline({ detail: formatRiskMatchesInline(step.risk!.matches) }, o)}
                      </Text>
                    </Box>
                  ) : null}
                  {showCollapsedWhy ? (
                    <Box paddingX="xs">
                      <WhyCommandRow caseId={step.caseId} hostId={hostId} hostLabel={hostLabel} locale={locale} {...(onCopyCommand ? { onCopyCommand } : {})} />
                    </Box>
                  ) : null}
                  {showInlineJump ? (
                    <Box paddingX="xs">
                      <StepJumpControl
                        step={step}
                        worktreePath={currentPipeline!.worktreePath}
                        alive
                        jumpingStepKey={jumpingStepKey}
                        suppressAccentPrimary={suppressAccentPrimary}
                        locale={locale}
                        onJumpStep={onJumpStep}
                      />
                    </Box>
                  ) : null}
                </Box>
                {!isExpanded && !highlightRunning && (needsHuman || showCollapsedRiskWarning || showCollapsedWhy || showInlineJump) && index < currentPipeline!.steps.length - 1 ? <Separator /> : null}
                {isExpanded ? (
                  <StepDetailBox
                    step={step}
                    worktreePath={currentPipeline!.worktreePath}
                    findings={currentPipeline!.findings}
                    decision={decisionByCaseId.get(step.caseId) ?? null}
                    reviewingCaseId={reviewingCaseId}
                    jumpingStepKey={jumpingStepKey}
                    hostId={hostId}
                    hostLabel={hostLabel}
                    cliMissing={snap.cliMissing}
                    suppressAccentPrimary={suppressAccentPrimary}
                    locale={locale}
                    onJumpStep={onJumpStep}
                    {...(onOpenFile ? { onOpenFile } : {})}
                    {...(onCopyCommand ? { onCopyCommand } : {})}
                    {...(onReviewDecision ? { onReviewDecision } : {})}
                  />
                ) : null}
              </Stack>,
            );
          });
          flushPlainBatch();
          return <Stack gap="none">{blocks}</Stack>;
        })()}
      </Stack>
    );
  };

  const renderProjectScope = () => {
    const { verifiedSlugByRoot, currentProjectInfo, projectPipelines } = groupByProject();
    const visible = attentionOnly ? projectPipelines.filter(needsAttention) : projectPipelines;
    const activeProjectPathKeys = new Set<string>();
    if (targetNorm) activeProjectPathKeys.add(targetNorm);
    if (hostMatchesActiveWt && activeWt?.repoRoot) {
      const ar = normalizeWorktreePath(activeWt.repoRoot);
      if (ar) activeProjectPathKeys.add(ar);
    }
    const activeVerifiedSlugs = new Set<string>();
    for (const p of projectPipelines) {
      const wn = normalizeWorktreePath(p.worktreePath);
      if (wn) {
        activeProjectPathKeys.add(wn);
        const mapped = verifiedSlugByRoot.get(wn);
        if (mapped) activeVerifiedSlugs.add(mapped);
      }
      if (isVerifiedSlug(p.repo)) {
        activeVerifiedSlugs.add(p.repo.toLowerCase());
      } else if (p.repo && !/^local\//i.test(p.repo)) {
        const rn = normalizeWorktreePath(p.repo);
        if (rn) {
          activeProjectPathKeys.add(rn);
          const mapped = verifiedSlugByRoot.get(rn);
          if (mapped) activeVerifiedSlugs.add(mapped);
        }
      }
    }
    for (const pk of activeProjectPathKeys) {
      const mapped = verifiedSlugByRoot.get(pk);
      if (mapped) activeVerifiedSlugs.add(mapped);
    }

    const projectReport: ProjectQualityReportView | null = (snap.projectReports ?? []).find((r) => {
      if (isVerifiedSlug(r.repo) && (activeVerifiedSlugs.has(r.repo.toLowerCase()) || r.repo.toLowerCase() === currentProjectInfo.key)) {
        return true;
      }
      const candidates = [r.repoRoot, r.worktreePath, ...(r.worktreePaths ?? [])].filter((x): x is string => Boolean(x));
      for (const wt of candidates) {
        const wn = normalizeWorktreePath(wt);
        if (wn && activeProjectPathKeys.has(wn)) return true;
        if (resolveProjectKeyForPipeline({ worktreePath: wt, repo: r.repoRoot || r.repo }, repos, locale, verifiedSlugByRoot).key === currentProjectInfo.key) {
          return true;
        }
      }
      return false;
    }) ?? null;

    const projectCaseIds = new Set(projectPipelines.flatMap((p) => p.steps.map((s) => s.caseId)));
    const projectPendingDecisions = pendingDecisions.filter((d) => projectCaseIds.has(d.caseId));

    return (
      <Stack gap="sm">
        <Stack gap="sm">
          <ScopeHeader title={currentProjectInfo.name} subtitle={m.timeline_project_subtitle({ count: projectPipelines.length }, o)} right={renderScopeHeadlineBadge(projectPipelines)} />
          <TotalsGrid totals={computeTodayTotals(projectPipelines)} locale={locale} />
          {staleLine}
        </Stack>
        <Separator />
        {projectPendingDecisions.length > 0 ? renderPendingDecisionsBlock(projectPendingDecisions, false) : null}
        {filterControl(projectPipelines)}
        {visible.length === 0 ? <Text size="xs" muted>{attentionOnly ? m.timeline_filter_empty({}, o) : m.timeline_project_empty({}, o)}</Text> : (
          <List label={m.timeline_list_project_aria({ name: currentProjectInfo.name }, o)}>
            {visible.map((p) => {
              const isCurrent = Boolean(targetNorm && normalizeWorktreePath(p.worktreePath) === targetNorm);
              const pTone = pipelineStateTone(p.state, p.steps[0] ?? null), br = shortBranchLabel(p.branch);
              return (
                <ListItem key={p.worktreePath} current={isCurrent} onPress={() => onSelectWorktree(p.worktreePath)}>
                  <Stack gap="xs">
                    <SplitRow>
                      <Grow>
                        <HRow gap="sm">
                          <Text size="xs" tone={pTone}>●</Text>
                          <Box maxWidth="55%" minWidth={0} shrink><Text size="sm" weight="semibold" truncate>{worktreeLeafLabel(p.worktreePath)}</Text></Box>
                          {isCurrent ? <Badge tone="accent">{m.common_current({}, o)}</Badge> : null}
                          {br ? <Grow><Text size="xs" muted truncate>{br}</Text></Grow> : null}
                        </HRow>
                      </Grow>
                      <NoShrink><RelTime at={p.updatedAt} locale={locale} localePref={localePref} /></NoShrink>
                    </SplitRow>
                    <HRow wrap>
                      <StateIndicator running={p.state === "running" && !unconfirmedActivity(p.steps)} tone={pTone} label={pipelineStateLabel(p.state, p.steps[0] ?? null, locale, p.steps)} pillForDanger />
                      {p.steps.length > 0 ? <Text size="xs" muted>·</Text> : null}
                      {p.steps.slice(0, 4).map((st, pi) => {
                        const pill = formatCompactStepPill(st, locale);
                        return pill.tone === "neutral"
                          ? <Chip key={pi} tone="neutral" background="card" pill label={pill.label} />
                          : pill.tone === "success"
                            ? <Text key={pi} size="xs" weight="medium" tone="success">{pill.label}</Text>
                            : <Badge key={pi} tone={pill.tone}>{pill.label}</Badge>;
                      })}
                    </HRow>
                    <Text size="xs" muted truncate>{p.steps.length === 0 ? m.status_idle({}, o) : formatTotalsInline(p.totals, p.findings, p.steps, locale)}</Text>
                  </Stack>
                </ListItem>
              );
            })}
          </List>
        )}
        {projectReport && projectReport.reviewedCases > 0 ? (
          <>
            <Separator />
            <Collapsible
              title={m.timeline_project_report_title({}, o)}
              description={m.timeline_project_report_desc({ firstPass: projectReport.firstPassCount, total: projectReport.reviewedCases }, o)}
              defaultOpen={false}
            >
              <Stack gap="xs">
                <Box columns={3} gap="sm">
                  <Stack gap="none">
                    <Text size="xs" muted>{m.timeline_project_kpi_reviews({}, o)}</Text>
                    <Text size="sm" weight="semibold" truncate>{String(projectReport.reviewedCases)}</Text>
                  </Stack>
                  <Stack gap="none">
                    <Text size="xs" muted>{m.timeline_project_kpi_first_pass({}, o)}</Text>
                    <Text size="sm" weight="semibold" truncate>{`${projectReport.firstPassCount} / ${projectReport.reviewedCases}`}</Text>
                  </Stack>
                  <Stack gap="none">
                    <Text size="xs" muted>{m.timeline_project_kpi_avg_rounds({}, o)}</Text>
                    <Text size="sm" weight="semibold" truncate>{projectReport.averageRounds !== null ? String(projectReport.averageRounds) : "—"}</Text>
                  </Stack>
                </Box>
                <SplitRow>
                  <Text size="xs" muted>{m.timeline_project_median_round({}, o)}</Text>
                  <Text size="xs" weight="medium">{formatDurationCompact(projectReport.medianRoundDurationMs)}</Text>
                </SplitRow>
                <SplitRow>
                  <Text size="xs" muted>{m.timeline_project_multi_blockers({}, o)}</Text>
                  <Text size="xs" weight="medium">{String(projectReport.multiRoundBlockers)}</Text>
                </SplitRow>
                {projectReport.hotspotFiles.length > 0 ? (
                  <Stack gap="xs">
                    <Separator />
                    <Text size="xs" muted>{m.timeline_project_hotfiles_heading({}, o)}</Text>
                    {projectReport.hotspotFiles.slice(0, 3).map((hf) => (
                      <SplitRow key={hf.file}>
                        <Grow><Text size="xs" truncate>{hf.file}</Text></Grow>
                        <NoShrink><Text size="xs" muted>{m.timeline_project_hotfile_counts({ cases: hf.casesCount, findings: hf.findingsCount }, o)}</Text></NoShrink>
                      </SplitRow>
                    ))}
                  </Stack>
                ) : null}
                {projectReport.rubricStats.length > 0 ? (
                  <Stack gap="xs">
                    <Separator />
                    <Text size="xs" muted>{m.timeline_project_rubrics_heading({}, o)}</Text>
                    {projectReport.rubricStats.slice(0, 4).map((rs) => (
                      <SplitRow key={rs.rubricId}>
                        <Grow><Text size="xs" truncate>{formatRubricTitleById(rs.rubricId, snap.rubricsCatalog, locale)}</Text></Grow>
                        <NoShrink><Text size="xs" muted>{m.timeline_project_rubric_counts({ total: rs.total, overruled: rs.overruled }, o)}</Text></NoShrink>
                      </SplitRow>
                    ))}
                    <Text size="xs" muted>{m.timeline_project_rubrics_caveat({}, o)}</Text>
                  </Stack>
                ) : null}
              </Stack>
            </Collapsible>
          </>
        ) : null}
      </Stack>
    );
  };

  const renderHostScope = () => {
    const { pipelinesByProject } = groupByProject();
    const projectGroups = Array.from(pipelinesByProject.entries())
      .map(([key, b]) => ({ key, name: b.name, items: b.items, latestMs: Math.max(0, ...b.items.map((p) => Date.parse(p.updatedAt || "0") || 0)) }))
      .sort((a, b) => b.latestMs - a.latestMs || a.name.localeCompare(b.name));
    const visibleGroups = attentionOnly
      ? projectGroups.map(group => ({ ...group, items: group.items.filter(needsAttention) })).filter(group => group.items.length)
      : projectGroups;
    const c = countStates(pipelines);
    const hostCountItems: OrcaNode[] = [];
    const pushCountItem = (node: OrcaNode) => {
      if (hostCountItems.length > 0) hostCountItems.push(<Text key={`sep-${hostCountItems.length}`} size="xs" muted>·</Text>);
      hostCountItems.push(node);
    };
    if (c.human > 0 && c.error > 0) pushCountItem(<Text key="error" size="xs" muted>{m.timeline_count_error({ count: c.error }, o)}</Text>);
    if (c.running > 0) pushCountItem(<Text key="running" size="xs" muted>{m.timeline_count_running({ count: c.running }, o)}</Text>);
    if (c.blocked > 0) pushCountItem(<Text key="blocked" size="xs" muted>{m.timeline_count_blocked({ count: c.blocked }, o)}</Text>);
    if (c.pass > 0) pushCountItem(<Text key="pass" size="xs" weight="medium" tone="success">{m.timeline_count_passed({ count: c.pass }, o)}</Text>);
    if (c.skipped > 0) pushCountItem(<Text key="skipped" size="xs" weight="medium" tone="warning">{m.status_skipped({}, o)}</Text>);
    return (
      <Stack gap="sm">
        <Stack gap="sm">
          <ScopeHeader title={hostLabel} subtitle={m.timeline_host_subtitle({ projects: projectGroups.length, worktrees: pipelines.length }, o)} right={renderScopeHeadlineBadge(pipelines)} />
          <TotalsGrid totals={computeTodayTotals(pipelines)} locale={locale} />
          {staleLine}
        </Stack>
        {hostCountItems.length > 0 ? <Row gap="xs" wrap>{hostCountItems}</Row> : null}
        {pendingDecisions.length === 0 ? <Separator /> : null}
        {pendingDecisions.length > 0 ? renderPendingDecisionsBlock(pendingDecisions, true) : null}
        {filterControl(pipelines)}
        {visibleGroups.length === 0 ? <Text size="xs" muted>{attentionOnly ? m.timeline_filter_empty({}, o) : m.timeline_host_empty({}, o)}</Text> : (
          <Stack gap="xs">
            {visibleGroups.map((grp, gIdx) => {
              const g = countStates(grp.items);
              const gSummary = [
                `${grp.items.length}`, g.running > 0 ? m.timeline_count_running({ count: g.running }, o) : null,
                g.unconfirmed > 0 ? m.status_unconfirmed({}, o) : null,
                g.human > 0 ? m.timeline_count_human({ count: g.human }, o) : null,
                g.error > 0 ? m.timeline_count_error({ count: g.error }, o) : null,
                g.blocked > 0 ? m.timeline_count_blocked({ count: g.blocked }, o) : null,
                g.running === 0 && g.human === 0 && g.error === 0 && g.blocked === 0 && grp.items.length > 0 && g.pass === grp.items.length ? m.timeline_all_pass({}, o)
                  : g.unconfirmed === 0 && g.running === 0 && g.human === 0 && g.error === 0 && g.blocked === 0 && g.pass === 0 && g.skipped > 0 ? m.status_skipped({}, o) : null,
              ].filter(Boolean).join(" · ");
              return (
                <Collapsible key={attentionOnly ? "focus-" + grp.key : grp.key} title={grp.name} description={gSummary} defaultOpen={attentionOnly || gIdx < 2}>
                  <WorktreeBriefList label={m.timeline_list_project_aria({ name: grp.name }, o)} items={grp.items} onSelect={onSelectWorktree} locale={locale} localePref={localePref} />
                </Collapsible>
              );
            })}
          </Stack>
        )}
      </Stack>
    );
  };

  return (
    <Stack gap="sm">
      <Segmented
        columns={3}
        items={getScopeTabs(locale).map(([id, label]) => ({
          id,
          label,
          active: scope === id,
          onPress: () => onScopeChange(id),
        }))}
      />
      {scope === "worktree" && returnScope && onReturn ? (
        <HRow wrap>
          <Button size="xs" variant="ghost" onPress={() => onReturn(returnScope)}>{returnScope === "host" ? m.timeline_return_host({}, o) : m.timeline_return_project({}, o)}</Button>
          {hostMatchesActiveWt && !targetIsActiveWt ? <Button size="xs" variant="outline" onPress={() => onReturn("worktree")}>{m.timeline_return_current({}, o)}</Button> : null}
        </HRow>
      ) : null}
      {scope === "project" ? renderProjectScope() : scope === "host" ? renderHostScope() : renderWorktreeScope()}
    </Stack>
  );
}
