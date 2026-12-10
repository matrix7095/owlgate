import {
  Badge, Box, Button, Code, Collapsible, List, ListItem, RelativeTime, Row, Separator, Skeleton, Spinner, Stack, Text,
} from "orca";
import { resolveBlockerCounts } from "../../shared/pipeline-view.js";
import type { DelegationDecisionRecord } from "../../../ports/store.js";
import type {
  FindingView, ModelOptionView, PipelineGroupState, PipelineStepView, PipelineTotals, PolicyTestView, RepoOptionView, V1PanelSnapshot, WorktreePipelineView,
} from "../v1-panel-service.js";
import { normalizeWorktreePath } from "../worktree-path.js";
import { parseCompensationSummary } from "./delegation.js";
import {
  computeTodayTotals, findingSeverityLabel, findingSeverityTone, findingStatusInfo, formatCompactStepPill,
  formatDurationCompact, formatStepAgentModel, formatStepResultSnippet, formatTokensCompact, formatTotalsInline,
  formatWorktreeBriefSummary, pipelineStateLabel, pipelineStateTone, shortBranchLabel, shortSha7,
  stepVerdictLabel, stepVerdictTone, worktreeLeafLabel, type PanelTone,
} from "./format.js";

export type TimelineScope = "worktree" | "project" | "host";

export interface ActiveWorktreeSummary {
  readonly hostId: string; readonly path: string; readonly repoRoot: string | null;
  readonly displayName: string; readonly branch: string | null;
}

export interface TimelineViewProps {
  readonly snap: V1PanelSnapshot | null; readonly isLoading?: boolean; readonly hostId: string; readonly hostLabel: string;
  readonly scope: TimelineScope; readonly activeWt: ActiveWorktreeSummary | null; readonly selectedWorktreePath: string | null;
  readonly expandedStepKey: string | null; readonly jumpingStepKey?: string | null; readonly models: readonly ModelOptionView[]; readonly isStaleSnapshot: boolean;
  readonly lastSuccessClock: string | null; readonly emptyPreview: PolicyTestView | null;
  readonly onScopeChange: (next: TimelineScope) => void; readonly onSelectWorktree: (worktreePath: string) => void;
  readonly onToggleStep: (stepKey: string) => void;
  readonly onJumpStep: (step: PipelineStepView, worktreePath: string, mode?: "open" | "resume") => void;
  readonly onOpenFile?: (worktreePath: string, file: string, line: number | null) => void;
  readonly onOpenPolicySettings?: () => void;
  readonly reviewingCaseId?: string | null;
  readonly onReviewDecision?: (caseId: string, action: "accept" | "rollback") => void;
}

const SCOPE_TABS: readonly (readonly [TimelineScope, string])[] = [["worktree", "worktree"], ["project", "项目"], ["host", "机器"]];
const PREVIEW_ACTION_TEXT: Readonly<Record<string, string>> = { skip: "下次 push 会跳过审查", human: "下次 push 需人工确认" };

const Grow = ({ children }: { readonly children?: unknown }) => <Box grow minWidth={0}>{children}</Box>;
const NoShrink = ({ children }: { readonly children?: unknown }) => <Box shrink={false}>{children}</Box>;
const SplitRow = ({ children }: { readonly children?: unknown }) => <Row align="center" justify="between" gap="xs">{children}</Row>;
const HRow = ({ gap = "xs", wrap, children }: { readonly gap?: "xs" | "sm"; readonly wrap?: boolean; readonly children?: unknown }) => (
  <Row align="center" gap={gap} {...(wrap ? { wrap: true } : {})}>{children}</Row>
);
const RelTime = ({ at }: { readonly at: string }) => {
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? <RelativeTime at={ms} format="short" muted /> : <Text size="xs" muted>—</Text>;
};

const TotalsGrid = ({
  totals, state, findings, steps,
}: {
  readonly totals: PipelineTotals; readonly state?: PipelineGroupState;
  readonly findings?: readonly FindingView[]; readonly steps?: readonly PipelineStepView[];
}) => {
  const bc = resolveBlockerCounts(totals, findings, steps);
  const issueCell = bc.open > 0
    ? bc.resolved > 0
      ? <HRow><Text size="sm" weight="semibold">{`剩 ${bc.open} ·`}</Text><Text size="sm" weight="semibold" tone="success">{`修 ${bc.resolved}`}</Text></HRow>
      : <Text size="sm" weight="semibold">{`剩 ${bc.open}`}</Text>
    : bc.blockers > 0
      ? <Text size="sm" weight="semibold" tone="success">{`修 ${bc.resolved}`}</Text>
      : bc.advisories > 0
        ? <HRow><Text size="sm" weight="semibold" tone="success">无阻断</Text><Text size="xs" muted>{`· ${bc.advisories} 建议`}</Text></HRow>
        : state === "pass"
          ? <Text size="sm" weight="semibold" tone="success">无</Text>
          : <Text size="sm" weight="semibold">—</Text>;
  return (
    <Box columns={3} gap="sm">
      <Stack gap="none"><Text size="xs" muted>耗时</Text><Text size="sm" weight="semibold" truncate>{formatDurationCompact(totals.durationMs)}</Text></Stack>
      <Stack gap="none"><Text size="xs" muted>消耗</Text><Text size="sm" weight="semibold" truncate>{totals.tokens !== null ? `${formatTokensCompact(totals.tokens)} tok` : "—"}</Text></Stack>
      <Stack gap="none">
        <Text size="xs" muted>问题</Text>
        {issueCell}
      </Stack>
    </Box>
  );
};

const StateIndicator = ({ running, tone, label, pillForDanger }: {
  readonly running?: boolean; readonly tone: PanelTone; readonly label: string; readonly pillForDanger?: boolean;
}) => running
  ? <HRow><Spinner label={label} labelHidden /><Text size="xs" weight="semibold" tone="neutral">{label}</Text></HRow>
  : pillForDanger && tone === "danger"
    ? <Badge tone="danger">{label}</Badge>
    : <Text size="xs" weight="semibold" tone={tone}>{label}</Text>;

const ScopeHeader = ({ title, subtitle, right }: { readonly title: string; readonly subtitle?: string | null; readonly right: unknown }) => (
  <SplitRow>
    <Grow>
      <HRow gap="sm">
        <NoShrink><Text size="md" weight="semibold">{title}</Text></NoShrink>
        {subtitle ? <Grow><Text size="xs" muted truncate>{subtitle}</Text></Grow> : null}
      </HRow>
    </Grow>
    <NoShrink>{right}</NoShrink>
  </SplitRow>
);

const WorktreeBriefList = ({ label, items, onSelect }: {
  readonly label: string; readonly items: readonly WorktreePipelineView[]; readonly onSelect: (path: string) => void;
}) => (
  <List label={label}>
    {items.map((wt) => (
      <ListItem key={wt.worktreePath} onPress={() => onSelect(wt.worktreePath)}>
        <HRow gap="sm">
          <Text size="xs" tone={pipelineStateTone(wt.state)}>●</Text>
          <NoShrink><Text size="xs" weight="medium">{worktreeLeafLabel(wt.worktreePath)}</Text></NoShrink>
          <Grow><Text size="xs" muted truncate>{formatWorktreeBriefSummary(wt)}</Text></Grow>
          <NoShrink><RelTime at={wt.updatedAt} /></NoShrink>
        </HRow>
      </ListItem>
    ))}
  </List>
);

function countStates(items: readonly WorktreePipelineView[]) {
  let human = 0, running = 0, blocked = 0, pass = 0;
  for (const p of items) {
    if (p.state === "human") human += 1;
    else if (p.state === "running") running += 1;
    else if (p.state === "blocked") blocked += 1;
    else if (p.state === "pass") pass += 1;
  }
  return { human, running, blocked, pass };
}

function resolveProjectKeyForPipeline(p: Pick<WorktreePipelineView, "worktreePath" | "repo">, repos: readonly RepoOptionView[]): { readonly key: string; readonly name: string } {
  const wtNorm = normalizeWorktreePath(p.worktreePath), repoNorm = normalizeWorktreePath(p.repo);
  const hit = (raw: string) => { const n = normalizeWorktreePath(raw); return Boolean((wtNorm && n === wtNorm) || (repoNorm && n === repoNorm)); };
  for (const r of repos) {
    if (hit(r.path) || r.aliasPaths?.some(hit)) return { key: normalizeWorktreePath(r.path) || r.name, name: r.name || worktreeLeafLabel(r.path) };
  }
  if (p.repo) return { key: repoNorm || p.repo.toLowerCase(), name: p.repo.includes("/") ? (p.repo.split("/").filter(Boolean).pop() ?? p.repo) : p.repo };
  const leaf = worktreeLeafLabel(p.worktreePath) || "未分组";
  return { key: wtNorm || leaf, name: leaf };
}

function StepDetailBox({ step, worktreePath, findings, decision, reviewingCaseId, jumpingStepKey, onJumpStep, onOpenFile, onReviewDecision }: {
  readonly step: PipelineStepView; readonly worktreePath: string; readonly findings: readonly FindingView[];
  readonly decision?: DelegationDecisionRecord | null;
  readonly reviewingCaseId?: string | null;
  readonly jumpingStepKey?: string | null;
  readonly onJumpStep: (step: PipelineStepView, worktreePath: string, mode?: "open" | "resume") => void;
  readonly onOpenFile?: (worktreePath: string, file: string, line: number | null) => void;
  readonly onReviewDecision?: (caseId: string, action: "accept" | "rollback") => void;
}) {
  const byId = new Map<string, FindingView>();
  for (const f of findings) if (f.caseId ? f.caseId === step.caseId : !byId.has(f.id)) byId.set(f.id, f);
  const pick = (ids: readonly string[]) => ids.map((id) => byId.get(id)).filter((f): f is FindingView => Boolean(f));
  const raisedItems = pick(step.raised), resolvedItems = pick(step.resolved);
  const targetById = step.kind === "arbitrate" && step.targetCaseId
    ? new Map(findings.filter((f) => f.caseId === step.targetCaseId).map((f) => [f.id, f])) : new Map<string, FindingView>();
  const disputedItems = step.kind === "arbitrate"
    ? (step.rulings ?? []).map((r) => ({ key: `${step.key}:${r.findingId}`, dispute: targetById.get(r.findingId)?.dispute ?? null, rulingReason: r.reason || null })).filter((x) => Boolean(x.dispute || x.rulingReason))
    : Array.from(byId.values()).filter((f) => (step.raised.includes(f.id) || step.resolved.includes(f.id)) && Boolean(f.dispute || f.rulingReason))
        .map((f) => ({ key: `${f.caseId ?? step.caseId}:${f.id}`, dispute: f.dispute, rulingReason: f.rulingReason }));
  const sha = shortSha7(step.trigger.headSha);
  const triggerParts = [step.trigger.ruleIndex !== null ? `规则 #${step.trigger.ruleIndex}` : null, step.trigger.reason || null].filter(Boolean);

  return (
    <Box background="muted" radius="md" padding="sm" gap="xs">
      {triggerParts.length > 0 || sha ? (
        <HRow wrap><Text size="xs" muted>{`触发：${triggerParts.join(" · ") || step.trigger.kind}`}</Text>{sha ? <Code>{sha}</Code> : null}</HRow>
      ) : null}
      {raisedItems.length > 0 ? (
        <Stack gap="xs">
          {raisedItems.map((f) => {
            const st = findingStatusInfo(f, {
              advisoryStep: step.verdict === "approve" || step.verdict === "pass",
              approvedPlanStep: step.kind === "plan" && step.verdict === "approve",
            });
            const loc = f.file ? `${f.file}${f.line !== null ? `:${f.line}` : ""}` : null;
            return (
              <Row key={`raised-${f.caseId ?? step.caseId}-${f.id}`} gap="xs" align="center" wrap>
                <Text size="xs" weight="semibold" tone={findingSeverityTone(f.severity)}>{findingSeverityLabel(f.severity)}</Text>
                <Grow><Text size="xs">{f.claim}</Text></Grow>
                {loc && f.file && onOpenFile ? (
                  <Button
                    variant="ghost"
                    tone="accent"
                    size="xs"
                    tooltip={f.line !== null ? `在编辑器中打开 ${loc}（第 ${f.line} 行）` : `在编辑器中打开 ${loc}`}
                    onPress={() => onOpenFile(worktreePath, f.file!, f.line)}
                  >
                    {loc}
                  </Button>
                ) : loc ? <Text size="xs" muted>{loc}</Text> : null}
                {st ? <Text size="xs" tone={st.tone} {...(st.tone === "neutral" ? { muted: true } : {})}>{st.label}</Text> : null}
              </Row>
            );
          })}
        </Stack>
      ) : null}
      {resolvedItems.length > 0 ? (
        <Stack gap="xs">
          <Text size="xs" tone="success" weight="medium">{`本轮确认修复 ${resolvedItems.length} 项`}</Text>
          {resolvedItems.map((f) => (
            <Row key={`res-${f.caseId ?? step.caseId}-${f.id}`} gap="xs" align="center" wrap>
              <Text size="xs" tone="success">已修</Text>
              <Grow><Text size="xs" muted>{f.claim}</Text></Grow>
            </Row>
          ))}
        </Stack>
      ) : null}
      {disputedItems.length > 0 ? (
        <Stack gap="xs">
          {disputedItems.map((f) => (
            <Stack key={`disp-${f.key}`} gap="none">
              {f.dispute ? <Text size="xs" muted>{`争议：${f.dispute}`}</Text> : null}
              {f.rulingReason ? <Text size="xs">{`裁决：${f.rulingReason}`}</Text> : null}
            </Stack>
          ))}
        </Stack>
      ) : null}
      {step.summary && raisedItems.length === 0 && resolvedItems.length === 0 ? <Text size="xs">{step.summary}</Text> : null}
      {step.kind === "decide" && decision ? (() => {
        const comp = parseCompensationSummary(decision.compensationJson);
        return (
          <Stack gap="xs">
            {decision.rationale && decision.rationale !== step.summary ? <Text size="xs" muted>{decision.rationale}</Text> : null}
            {comp ? <HRow wrap><Text size="xs" muted>{comp.label}</Text><Code>{comp.detail}</Code></HRow> : null}
            {decision.reviewStatus === "accepted" ? <Text size="xs" tone="success">已确认采纳</Text>
              : decision.reviewStatus === "rolled_back" ? <Text size="xs" tone="warning">已推翻并回滚</Text>
                : onReviewDecision ? (
                  <HRow wrap>
                    <Button variant="outline" size="xs" disabled={Boolean(reviewingCaseId)} onPress={() => onReviewDecision(decision.caseId, "accept")}>
                      {reviewingCaseId === decision.caseId ? "提交中…" : "确认采纳"}
                    </Button>
                    <Button variant="outline" tone="danger" size="xs" disabled={Boolean(reviewingCaseId)} onPress={() => onReviewDecision(decision.caseId, "rollback")}>
                      推翻并回滚
                    </Button>
                  </HRow>
                ) : null}
          </Stack>
        );
      })() : null}
      <HRow>
        {jumpingStepKey === step.key ? (
          <>
            <Spinner label={step.sessionAlive ? "正在打开" : "正在恢复"} labelHidden />
            <Button variant={step.sessionAlive ? "solid" : "outline"} tone={step.sessionAlive ? "accent" : "neutral"} size="xs" disabled>
              {step.sessionAlive ? "正在打开…" : "正在恢复…"}
            </Button>
          </>
        ) : step.sessionAlive
          ? <Button variant="solid" tone="accent" size="xs" disabled={Boolean(jumpingStepKey)} onPress={() => onJumpStep(step, worktreePath, "open")}>打开终端</Button>
          : <Button variant="outline" size="xs" disabled={Boolean(jumpingStepKey)} onPress={() => onJumpStep(step, worktreePath, "resume")}>恢复会话 · 会重启 agent</Button>}
      </HRow>
    </Box>
  );
}

export function TimelineView({
  snap, isLoading = true, hostId, hostLabel, scope, activeWt, selectedWorktreePath,
  expandedStepKey, jumpingStepKey = null, models, isStaleSnapshot, lastSuccessClock, emptyPreview,
  onScopeChange, onSelectWorktree, onToggleStep, onJumpStep, onOpenFile, reviewingCaseId = null, onReviewDecision,
}: TimelineViewProps) {
  if (!snap) {
    const showWt = Boolean(activeWt && activeWt.hostId === hostId && activeWt.displayName);
    if (!isLoading) return showWt ? <Text size="sm" weight="semibold" truncate>{activeWt!.displayName}</Text> : <Box />;
    return (
      <Stack gap="md">
        {showWt ? <Text size="sm" weight="semibold" truncate>{activeWt!.displayName}</Text> : null}
        <Skeleton shape="text" lines={2} label="加载门禁时间线" />
        <Separator />
        <Skeleton shape="block" lines={3} label="加载流水线步骤" />
      </Stack>
    );
  }

  const hostMatchesActiveWt = Boolean(activeWt && activeWt.hostId === hostId && activeWt.path);
  const pipelines = snap.pipelines ?? [], repos = snap.repos ?? [];
  const pendingDecisions = snap.delegation?.pendingDecisions ?? [];
  const decisionByCaseId = new Map<string, DelegationDecisionRecord>(pendingDecisions.map((d) => [d.caseId, d]));
  const targetWorktreePath = selectedWorktreePath || (hostMatchesActiveWt ? activeWt!.path : (pipelines[0]?.worktreePath ?? null));
  const targetNorm = normalizeWorktreePath(targetWorktreePath);
  const currentPipeline = targetNorm ? (pipelines.find((p) => normalizeWorktreePath(p.worktreePath) === targetNorm) ?? null) : null;
  const targetIsActiveWt = Boolean(targetNorm && hostMatchesActiveWt && normalizeWorktreePath(activeWt!.path) === targetNorm);
  const displayWtName = (targetIsActiveWt ? worktreeLeafLabel(activeWt!.path) || activeWt!.displayName : worktreeLeafLabel(targetWorktreePath)) || worktreeLeafLabel(snap.repoRoot) || hostLabel;
  const displayWtBranch = shortBranchLabel(currentPipeline?.branch ?? (targetIsActiveWt ? activeWt!.branch : null));

  const currentProjectInfo = currentPipeline
    ? resolveProjectKeyForPipeline(currentPipeline, repos)
    : targetWorktreePath
      ? resolveProjectKeyForPipeline({ worktreePath: targetWorktreePath, repo: activeWt?.repoRoot ?? snap.repoRoot ?? "" }, repos)
      : repos[0] ? { key: normalizeWorktreePath(repos[0].path) || repos[0].name, name: repos[0].name } : { key: "default", name: hostLabel };

  const pipelinesByProject = new Map<string, { readonly name: string; readonly items: WorktreePipelineView[] }>();
  for (const p of pipelines) {
    const info = resolveProjectKeyForPipeline(p, repos);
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

  const staleLine = isStaleSnapshot
    ? <Text size="xs" tone="warning">{lastSuccessClock ? `数据已过期 · 最后成功 ${lastSuccessClock}` : "主机离线 · 暂无历史成功记录"}</Text> : null;
  const diff = snap.worktreeDiff && targetNorm && normalizeWorktreePath(snap.worktreeDiff.worktreePath) === targetNorm ? snap.worktreeDiff : null;
  const diffLine = !diff ? null : diff.scope === "clean"
    ? <HRow wrap><Text size="xs" muted>改动</Text><Text size="xs" muted>工作区干净</Text></HRow>
    : (
      <HRow wrap>
        <Text size="xs" muted>改动</Text>
        <Text size="xs" muted>{`${diff.scope === "working" ? "未提交" : "相对主干"} · ${diff.files} 个文件 ·`}</Text>
        <Text size="xs" weight="semibold" tone="success">{`+${diff.added.toLocaleString("en-US")}`}</Text>
        <Text size="xs" weight="semibold" tone="danger">{`-${diff.deleted.toLocaleString("en-US")}`}</Text>
      </HRow>
    );

  const renderScopeHeadlineBadge = (items: readonly WorktreePipelineView[]) => {
    const c = countStates(items);
    if (c.human > 0) return <Badge tone="danger">{`${c.human} 需人工`}</Badge>;
    if (c.running > 0) return <StateIndicator running tone="neutral" label={`${c.running} 进行中`} />;
    if (c.blocked > 0) return <Text size="xs" tone="neutral" weight="semibold">{`${c.blocked} 拦截`}</Text>;
    if (c.pass > 0) return <Text size="xs" tone="success" weight="semibold">放行</Text>;
    return <Text size="xs" muted>无记录</Text>;
  };

  const renderWorktreeScope = () => {
    const hasSteps = Boolean(currentPipeline && currentPipeline.steps.length > 0);
    const wtState = currentPipeline?.state ?? "idle";
    const rightBadge = hasSteps
      ? <StateIndicator running={wtState === "running"} tone={pipelineStateTone(wtState)} label={pipelineStateLabel(wtState, currentPipeline!.steps[0] ?? null)} pillForDanger />
      : <Text size="xs" muted>无记录</Text>;
    return (
      <Stack gap="sm">
        <Stack gap="sm">
          <ScopeHeader title={displayWtName} subtitle={displayWtBranch} right={rightBadge} />
          {hasSteps ? <TotalsGrid totals={currentPipeline!.totals} state={wtState} findings={currentPipeline!.findings} steps={currentPipeline!.steps} /> : null}
          {diffLine}{staleLine}
        </Stack>
        <Separator />
        {!hasSteps ? (
          <Stack gap="sm">
            <Text size="sm" weight="semibold">还没有门禁记录</Text>
            {emptyPreview?.ok ? (
              <Box background="muted" radius="md" padding="sm" gap="xs">
                <Text size="xs" muted>按当前改动预演</Text>
                <Text size="xs" weight="medium">{PREVIEW_ACTION_TEXT[emptyPreview.action ?? ""] ?? "下次 push 会触发审查"}</Text>
                <Text size="xs" muted truncate>
                  {[emptyPreview.ruleIndex != null ? `规则 #${emptyPreview.ruleIndex}` : null, emptyPreview.reason || null,
                    emptyPreview.agent && emptyPreview.model ? formatStepAgentModel({ agent: emptyPreview.agent, model: emptyPreview.model }, models) : null].filter(Boolean).join(" · ")}
                </Text>
              </Box>
            ) : null}
            <HRow wrap><Text size="xs" muted>改协议或表结构前，先跑</Text><Code>owlgate oracle plan</Code></HRow>
          </Stack>
        ) : (
          <Stack gap="none">
            {currentPipeline!.steps.map((step) => {
              const isExpanded = expandedStepKey === step.key, isRunning = step.verdict === "running";
              const vTone = stepVerdictTone(step.verdict), agentModel = formatStepAgentModel(step, models);
              const metaLine = [formatDurationCompact(step.durationMs), formatTokensCompact(step.tokens), formatStepResultSnippet(step)].filter((x) => x && x !== "—").join(" · ") || "—";
              return (
                <Stack key={step.key} gap="xs">
                  <Box direction="column" gap="xs" background={isRunning ? "card" : "none"} radius="sm" paddingX={isRunning ? "xs" : "none"} paddingY={isRunning ? "xs" : "none"}>
                    <List label={`步骤 ${step.label}`}>
                      <ListItem current={isExpanded} onPress={() => onToggleStep(step.key)}>
                        <Stack gap="none">
                          <SplitRow>
                            <Grow>
                              <HRow>
                                <Text size="xs" tone={vTone}>●</Text>
                                <NoShrink><Text size="sm" weight="semibold">{`${isExpanded ? "▾" : "▸"} ${step.label}`}</Text></NoShrink>
                                {agentModel ? <Grow><Text size="xs" muted truncate>{agentModel}</Text></Grow> : null}
                              </HRow>
                            </Grow>
                            <NoShrink><StateIndicator running={isRunning} tone={vTone} label={stepVerdictLabel(step.verdict, step.conclusion)} pillForDanger /></NoShrink>
                          </SplitRow>
                          <SplitRow>
                            <Grow><Text size="xs" muted truncate>{metaLine}</Text></Grow>
                            <NoShrink><RelTime at={step.endedAt || step.startedAt} /></NoShrink>
                          </SplitRow>
                        </Stack>
                      </ListItem>
                    </List>
                    {isRunning && !isExpanded ? (
                      <Box paddingX="xs">
                        <Row gap="xs" align="center">
                          {jumpingStepKey === step.key ? (
                            <>
                              <Spinner label="正在打开" labelHidden />
                              <Button variant="solid" tone="accent" size="xs" disabled>正在打开…</Button>
                            </>
                          ) : (
                            <Button variant="solid" tone="accent" size="xs" disabled={Boolean(jumpingStepKey)} onPress={() => onJumpStep(step, currentPipeline!.worktreePath, "open")}>打开终端</Button>
                          )}
                        </Row>
                      </Box>
                    ) : null}
                  </Box>
                  {isExpanded ? (
                    <StepDetailBox
                      step={step}
                      worktreePath={currentPipeline!.worktreePath}
                      findings={currentPipeline!.findings}
                      decision={decisionByCaseId.get(step.caseId) ?? null}
                      reviewingCaseId={reviewingCaseId}
                      jumpingStepKey={jumpingStepKey}
                      onJumpStep={onJumpStep}
                      {...(onOpenFile ? { onOpenFile } : {})}
                      {...(onReviewDecision ? { onReviewDecision } : {})}
                    />
                  ) : null}
                </Stack>
              );
            })}
          </Stack>
        )}
      </Stack>
    );
  };

  const renderProjectScope = () => (
    <Stack gap="sm">
      <Stack gap="sm">
        <ScopeHeader title={currentProjectInfo.name} subtitle={`${projectPipelines.length} 个 worktree · 今天`} right={renderScopeHeadlineBadge(projectPipelines)} />
        <TotalsGrid totals={computeTodayTotals(projectPipelines)} />
        {staleLine}
      </Stack>
      <Separator />
      {projectPipelines.length === 0 ? <Text size="xs" muted>该项目暂无 worktree 门禁记录。</Text> : (
        <Stack gap="none">
          {projectPipelines.map((p, idx) => {
            const isCurrent = Boolean(targetNorm && normalizeWorktreePath(p.worktreePath) === targetNorm);
            const pTone = pipelineStateTone(p.state), br = shortBranchLabel(p.branch);
            return (
              <Stack key={p.worktreePath} gap="none">
                <List label={`工作区 ${worktreeLeafLabel(p.worktreePath)}`}>
                  <ListItem current={isCurrent} onPress={() => onSelectWorktree(p.worktreePath)}>
                    <Stack gap="xs">
                      <SplitRow>
                        <Grow>
                          <HRow gap="sm">
                            <Text size="xs" tone={pTone}>●</Text>
                            <NoShrink><Text size="sm" weight="semibold">{worktreeLeafLabel(p.worktreePath)}</Text></NoShrink>
                            {isCurrent ? <Badge tone="neutral">当前</Badge> : null}
                            {br ? <Grow><Text size="xs" muted truncate>{br}</Text></Grow> : null}
                          </HRow>
                        </Grow>
                        <NoShrink><RelTime at={p.updatedAt} /></NoShrink>
                      </SplitRow>
                      <HRow wrap>
                        <StateIndicator running={p.state === "running"} tone={pTone} label={pipelineStateLabel(p.state, p.steps[0] ?? null)} pillForDanger />
                        {p.steps.slice(0, 4).map((st, pi) => { const pill = formatCompactStepPill(st); return <Badge key={pi} tone={pill.tone}>{pill.label}</Badge>; })}
                      </HRow>
                      <Text size="xs" muted truncate>{p.steps.length === 0 ? "无记录" : formatTotalsInline(p.totals, p.findings, p.steps)}</Text>
                    </Stack>
                  </ListItem>
                </List>
                {idx < projectPipelines.length - 1 ? <Separator /> : null}
              </Stack>
            );
          })}
        </Stack>
      )}
    </Stack>
  );

  const renderHostScope = () => {
    const projectGroups = Array.from(pipelinesByProject.entries())
      .map(([key, b]) => ({ key, name: b.name, items: b.items, latestMs: Math.max(0, ...b.items.map((p) => Date.parse(p.updatedAt || "0") || 0)) }))
      .sort((a, b) => b.latestMs - a.latestMs || a.name.localeCompare(b.name));
    const c = countStates(pipelines);
    return (
      <Stack gap="sm">
        <Stack gap="sm">
          <ScopeHeader title={hostLabel} subtitle={`${projectGroups.length} 个项目 · ${pipelines.length} 个 worktree`} right={renderScopeHeadlineBadge(pipelines)} />
          <TotalsGrid totals={computeTodayTotals(pipelines)} />
          {staleLine}
        </Stack>
        <Row gap="xs" wrap>
          <Badge tone={c.human > 0 ? "danger" : "neutral"}>{`${c.human} 需人工`}</Badge>
          <Badge tone="neutral">{`${c.running} 进行中`}</Badge>
          {c.blocked > 0 ? <Badge tone="neutral">{`${c.blocked} 拦截`}</Badge> : null}
          <Badge tone="success">{`${c.pass} 已放行`}</Badge>
        </Row>
        {pendingDecisions.length > 0 ? (
          <Stack gap="xs">
            <Separator />
            <SplitRow>
              <Text size="sm" weight="semibold">待审阅托管决策</Text>
              <Badge tone="warning">{`${pendingDecisions.length} 项`}</Badge>
            </SplitRow>
            {pendingDecisions.map((d, idx) => {
              const comp = parseCompensationSummary(d.compensationJson);
              return (
                <Stack key={d.caseId} gap="xs">
                  {idx > 0 ? <Separator /> : null}
                  <SplitRow>
                    <Grow><Text size="xs" weight="semibold" truncate>{d.optionId ? `选 ${d.optionId}` : d.route}</Text></Grow>
                    <NoShrink><RelTime at={d.createdAt} /></NoShrink>
                  </SplitRow>
                  {d.rationale ? <Text size="xs" muted>{d.rationale}</Text> : null}
                  {comp ? <HRow wrap><Text size="xs" muted>{comp.label}</Text><Code>{comp.detail}</Code></HRow> : null}
                  {onReviewDecision ? (
                    <HRow wrap>
                      <Button variant="outline" size="xs" disabled={Boolean(reviewingCaseId)} onPress={() => onReviewDecision(d.caseId, "accept")}>
                        {reviewingCaseId === d.caseId ? "提交中…" : "确认采纳"}
                      </Button>
                      <Button variant="outline" tone="danger" size="xs" disabled={Boolean(reviewingCaseId)} onPress={() => onReviewDecision(d.caseId, "rollback")}>
                        推翻并回滚
                      </Button>
                    </HRow>
                  ) : null}
                </Stack>
              );
            })}
            <Separator />
          </Stack>
        ) : null}
        {projectGroups.length === 0 ? <Text size="xs" muted>该主机暂无门禁记录。</Text> : (
          <Stack gap="xs">
            {projectGroups.map((grp, gIdx) => {
              const g = countStates(grp.items);
              const gSummary = [
                `${grp.items.length}`, g.running > 0 ? `${g.running} 进行中` : null, g.human > 0 ? `${g.human} 需人工` : null,
                g.blocked > 0 ? `${g.blocked} 拦截` : null,
                g.running === 0 && g.human === 0 && g.blocked === 0 && grp.items.length > 0 && grp.items.every((i) => i.state === "pass") ? "全部放行" : null,
              ].filter(Boolean).join(" · ");
              return (
                <Collapsible key={grp.key} title={grp.name} description={gSummary} defaultOpen={gIdx < 2}>
                  <WorktreeBriefList label={`项目 ${grp.name}`} items={grp.items} onSelect={onSelectWorktree} />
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
      <Box columns={3} gap="xs" padding="xs" radius="md" background="muted">
        {SCOPE_TABS.map(([id, label]) => (
          <Button key={id} variant={scope === id ? "solid" : "ghost"} tone="neutral" size="xs" onPress={() => onScopeChange(id)}>{label}</Button>
        ))}
      </Box>
      {scope === "project" ? renderProjectScope() : scope === "host" ? renderHostScope() : renderWorktreeScope()}
    </Stack>
  );
}
