import {
  Badge,
  Box,
  Button,
  Code,
  Collapsible,
  List,
  ListItem,
  RelativeTime,
  Row,
  Separator,
  Skeleton,
  Spinner,
  Stack,
  Text,
} from "orca";
import type {
  FindingView,
  ModelOptionView,
  PipelineStepView,
  PipelineTotals,
  PolicyTestView,
  RepoOptionView,
  V1PanelSnapshot,
  WorktreePipelineView,
} from "../v1-panel-service.js";
import { normalizeWorktreePath } from "../worktree-path.js";
import { buildLegacyPipelinesFromRows } from "../../shared/pipeline-view.js";
import {
  computeTodayTotals,
  findingSeverityLabel,
  findingSeverityTone,
  findingStatusInfo,
  formatCompactStepPill,
  formatDurationCompact,
  formatStepAgentModel,
  formatStepResultSnippet,
  formatTokensCompact,
  formatTotalsInline,
  formatWorktreeBriefSummary,
  pipelineStateLabel,
  pipelineStateTone,
  shortBranchLabel,
  shortSha7,
  stepVerdictLabel,
  stepVerdictTone,
  worktreeLeafLabel,
} from "./format.js";

export type TimelineScope = "worktree" | "project" | "host";

export interface ActiveWorktreeSummary {
  readonly hostId: string;
  readonly path: string;
  readonly repoRoot: string | null;
  readonly displayName: string;
  readonly branch: string | null;
}

export interface TimelineViewProps {
  readonly snap: V1PanelSnapshot | null;
  readonly isLoading?: boolean;
  readonly hostId: string;
  readonly hostLabel: string;
  readonly scope: TimelineScope;
  readonly activeWt: ActiveWorktreeSummary | null;
  readonly selectedWorktreePath: string | null;
  readonly expandedStepKey: string | null;
  readonly models: readonly ModelOptionView[];
  readonly isStaleSnapshot: boolean;
  readonly lastSuccessClock: string | null;
  readonly emptyPreview: PolicyTestView | null;
  readonly onScopeChange: (next: TimelineScope) => void;
  readonly onSelectWorktree: (worktreePath: string) => void;
  readonly onToggleStep: (stepKey: string) => void;
  readonly onJumpStep: (step: PipelineStepView, worktreePath: string, mode?: "open" | "resume") => void;
  readonly onOpenPolicySettings?: () => void;
}

function TotalsGrid({ totals }: { readonly totals: PipelineTotals }) {
  return (
    <Box columns={3} gap="sm">
      <Stack gap="none">
        <Text size="xs" muted>耗时</Text>
        <Text size="sm" weight="semibold" truncate>{formatDurationCompact(totals.durationMs)}</Text>
      </Stack>
      <Stack gap="none">
        <Text size="xs" muted>消耗</Text>
        <Text size="sm" weight="semibold" truncate>
          {totals.tokens !== null ? `${formatTokensCompact(totals.tokens)} tok` : "—"}
        </Text>
      </Stack>
      <Stack gap="none">
        <Text size="xs" muted>问题</Text>
        {totals.findings > 0 ? (
          <Row gap="xs" align="center">
            <Text size="sm" weight="semibold">{`${totals.findings} ·`}</Text>
            <Text size="sm" weight="semibold" tone="success">{`修 ${totals.resolved}`}</Text>
          </Row>
        ) : (
          <Text size="sm" weight="semibold">—</Text>
        )}
      </Stack>
    </Box>
  );
}

function StateIndicator({
  running,
  tone,
  label,
  pillForDanger,
}: {
  readonly running?: boolean;
  readonly tone: "neutral" | "accent" | "success" | "warning" | "danger";
  readonly label: string;
  readonly pillForDanger?: boolean;
}) {
  if (running) {
    return (
      <Row gap="xs" align="center">
        <Spinner label={label} labelHidden />
        <Text size="xs" weight="semibold" tone="neutral">{label}</Text>
      </Row>
    );
  }
  if (pillForDanger && tone === "danger") {
    return <Badge tone="danger">{label}</Badge>;
  }
  return <Text size="xs" weight="semibold" tone={tone}>{label}</Text>;
}

function resolveProjectKeyForPipeline(
  p: Pick<WorktreePipelineView, "worktreePath" | "repo">,
  repos: readonly RepoOptionView[],
): { readonly key: string; readonly name: string } {
  const wtNorm = normalizeWorktreePath(p.worktreePath);
  const repoNorm = normalizeWorktreePath(p.repo);
  for (const r of repos) {
    const rp = normalizeWorktreePath(r.path);
    if (
      (wtNorm && rp === wtNorm) ||
      (repoNorm && rp === repoNorm) ||
      r.aliasPaths?.some((a) => {
        const na = normalizeWorktreePath(a);
        return (wtNorm && na === wtNorm) || (repoNorm && na === repoNorm);
      })
    ) {
      return { key: rp || r.name, name: r.name || worktreeLeafLabel(r.path) };
    }
  }
  if (p.repo) {
    const slug = p.repo.includes("/") ? p.repo.split("/").filter(Boolean).pop() ?? p.repo : p.repo;
    return { key: repoNorm || p.repo.toLowerCase(), name: slug };
  }
  const leaf = worktreeLeafLabel(p.worktreePath) || "未分组";
  return { key: wtNorm || leaf, name: leaf };
}

function StepDetailBox({
  step,
  worktreePath,
  findings,
  legacyPipelines,
  onJumpStep,
}: {
  readonly step: PipelineStepView;
  readonly worktreePath: string;
  readonly findings: readonly FindingView[];
  readonly legacyPipelines: boolean;
  readonly onJumpStep: (step: PipelineStepView, worktreePath: string, mode?: "open" | "resume") => void;
}) {
  const findingById = new Map<string, FindingView>();
  for (const f of findings) {
    if (f.caseId) {
      if (f.caseId === step.caseId) findingById.set(f.id, f);
    } else if (!findingById.has(f.id)) {
      findingById.set(f.id, f);
    }
  }
  const raisedItems = step.raised.map((id) => findingById.get(id)).filter((f): f is FindingView => Boolean(f));
  const resolvedItems = step.resolved.map((id) => findingById.get(id)).filter((f): f is FindingView => Boolean(f));
  const targetFindingsById =
    step.kind === "arbitrate" && step.targetCaseId
      ? new Map(findings.filter((f) => f.caseId === step.targetCaseId).map((f) => [f.id, f]))
      : new Map<string, FindingView>();
  const arbRulings = step.kind === "arbitrate" ? (step.rulings ?? []) : [];
  const disputedItems: ReadonlyArray<{ readonly key: string; readonly dispute: string | null; readonly rulingReason: string | null }> =
    step.kind === "arbitrate"
      ? arbRulings
          .map((r) => {
            const linked = targetFindingsById.get(r.findingId);
            return {
              key: `${step.key}:${r.findingId}`,
              dispute: linked?.dispute ?? null,
              rulingReason: r.reason || null,
            };
          })
          .filter((x) => Boolean(x.dispute || x.rulingReason))
      : Array.from(findingById.values())
          .filter((f) => (step.raised.includes(f.id) || step.resolved.includes(f.id)) && Boolean(f.dispute || f.rulingReason))
          .map((f) => ({
            key: `${f.caseId ?? step.caseId}:${f.id}`,
            dispute: f.dispute,
            rulingReason: f.rulingReason,
          }));
  const sha = shortSha7(step.trigger.headSha);
  const triggerParts = [
    step.trigger.ruleIndex !== null ? `规则 #${step.trigger.ruleIndex}` : null,
    step.trigger.reason || null,
  ].filter(Boolean);

  return (
    <Box background="muted" radius="md" padding="sm" gap="xs">
      {triggerParts.length > 0 || sha ? (
        <Row gap="xs" align="center" wrap>
          <Text size="xs" muted>{`触发：${triggerParts.join(" · ") || step.trigger.kind}`}</Text>
          {sha ? <Code>{sha}</Code> : null}
        </Row>
      ) : null}

      {legacyPipelines ? (
        <Text size="xs" muted>远程 CLI 版本较旧，升级后可查看每一轮的详情</Text>
      ) : null}

      {raisedItems.length > 0 ? (
        <Stack gap="xs">
          {raisedItems.map((f) => {
            const st = findingStatusInfo(f);
            const loc = f.file ? `${f.file}${f.line !== null ? `:${f.line}` : ""}` : null;
            return (
              <Row key={`raised-${f.caseId ?? step.caseId}-${f.id}`} gap="xs" align="center" wrap>
                <Text size="xs" weight="semibold" tone={findingSeverityTone(f.severity)}>
                  {findingSeverityLabel(f.severity)}
                </Text>
                <Box grow minWidth={0}>
                  <Text size="xs">{f.claim}</Text>
                </Box>
                {loc ? <Text size="xs" muted>{loc}</Text> : null}
                {st ? <Text size="xs" tone={st.tone}>{st.label}</Text> : null}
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
              <Box grow minWidth={0}>
                <Text size="xs" muted>{f.claim}</Text>
              </Box>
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

      {step.summary && raisedItems.length === 0 && resolvedItems.length === 0 ? (
        <Text size="xs">{step.summary}</Text>
      ) : null}

      <Row gap="xs" align="center">
        {step.sessionAlive ? (
          <Button variant="solid" tone="accent" size="xs" onPress={() => onJumpStep(step, worktreePath, "open")}>
            打开终端
          </Button>
        ) : (
          <Button variant="outline" size="xs" onPress={() => onJumpStep(step, worktreePath, "resume")}>
            恢复会话 · 会重启 agent
          </Button>
        )}
      </Row>
    </Box>
  );
}

export function TimelineView(props: TimelineViewProps) {
  const {
    snap,
    isLoading = true,
    hostId,
    hostLabel,
    scope,
    activeWt,
    selectedWorktreePath,
    expandedStepKey,
    models,
    isStaleSnapshot,
    lastSuccessClock,
    emptyPreview,
    onScopeChange,
    onSelectWorktree,
    onToggleStep,
    onJumpStep,
  } = props;

  if (!snap) {
    const showWt = Boolean(activeWt && activeWt.hostId === hostId && activeWt.displayName);
    if (!isLoading) {
      return showWt ? <Text size="sm" weight="semibold" truncate>{activeWt!.displayName}</Text> : <Box />;
    }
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
  const pipelines = snap.pipelines ?? buildLegacyPipelinesFromRows(snap.reviewers ?? [], snap.oracles ?? []);
  const legacyPipelines = Boolean(snap.legacyPipelines);
  const repos = snap.repos ?? [];

  const targetWorktreePath = selectedWorktreePath || (hostMatchesActiveWt ? activeWt!.path : pipelines[0]?.worktreePath ?? null);
  const targetNorm = normalizeWorktreePath(targetWorktreePath);
  const currentPipeline = targetNorm
    ? (pipelines.find((p) => normalizeWorktreePath(p.worktreePath) === targetNorm) ?? null)
    : null;

  const displayWtName =
    (targetNorm && hostMatchesActiveWt && normalizeWorktreePath(activeWt!.path) === targetNorm
      ? worktreeLeafLabel(activeWt!.path) || activeWt!.displayName
      : worktreeLeafLabel(targetWorktreePath)) ||
    worktreeLeafLabel(snap.repoRoot) ||
    hostLabel;
  const displayWtBranch = shortBranchLabel(
    currentPipeline?.branch ??
      (targetNorm && hostMatchesActiveWt && normalizeWorktreePath(activeWt!.path) === targetNorm
        ? activeWt!.branch
        : null),
  );

  const currentProjectInfo = currentPipeline
    ? resolveProjectKeyForPipeline(currentPipeline, repos)
    : targetWorktreePath
      ? resolveProjectKeyForPipeline({ worktreePath: targetWorktreePath, repo: activeWt?.repoRoot ?? snap.repoRoot ?? "" }, repos)
      : repos[0]
        ? { key: normalizeWorktreePath(repos[0].path) || repos[0].name, name: repos[0].name }
        : { key: "default", name: hostLabel };

  // Build project worktree list (all pipelines belonging to currentProjectInfo + idle known worktrees)
  const pipelinesByProject = new Map<string, { readonly name: string; readonly items: WorktreePipelineView[] }>();
  for (const p of pipelines) {
    const info = resolveProjectKeyForPipeline(p, repos);
    const bucket = pipelinesByProject.get(info.key);
    if (bucket) bucket.items.push(p);
    else pipelinesByProject.set(info.key, { name: info.name, items: [p] });
  }
  const currentProjBucket = pipelinesByProject.get(currentProjectInfo.key);
  const projectPipelines: WorktreePipelineView[] = [...(currentProjBucket?.items ?? [])];
  if (targetNorm && !projectPipelines.some((p) => normalizeWorktreePath(p.worktreePath) === targetNorm) && targetWorktreePath) {
    projectPipelines.push({
      worktreePath: targetWorktreePath,
      repo: activeWt?.repoRoot ?? snap.repoRoot ?? "",
      branch: displayWtBranch || null,
      updatedAt: "",
      state: "idle",
      totals: { durationMs: null, tokens: null, findings: 0, resolved: 0, open: 0 },
      steps: [],
      findings: [],
    });
  }
  // Ensure idle worktrees sort last
  projectPipelines.sort((a, b) => {
    if (a.steps.length === 0 && b.steps.length > 0) return 1;
    if (a.steps.length > 0 && b.steps.length === 0) return -1;
    return Date.parse(b.updatedAt || "0") - Date.parse(a.updatedAt || "0");
  });

  const siblingWorktrees = projectPipelines
    .filter((p) => normalizeWorktreePath(p.worktreePath) !== targetNorm && p.steps.length > 0)
    .slice(0, 3);

  const renderStaleNoticeLine = () =>
    isStaleSnapshot ? (
      <Text size="xs" tone="warning">
        {lastSuccessClock ? `数据已过期 · 最后成功 ${lastSuccessClock}` : "主机离线 · 暂无历史成功记录"}
      </Text>
    ) : null;

  const matchingWorktreeDiff =
    snap.worktreeDiff && targetNorm && normalizeWorktreePath(snap.worktreeDiff.worktreePath) === targetNorm
      ? snap.worktreeDiff
      : null;

  const renderWorktreeDiffLine = () => {
    if (!matchingWorktreeDiff) return null;
    if (matchingWorktreeDiff.scope === "clean") {
      return (
        <Row align="center" gap="xs" wrap>
          <Text size="xs" muted>改动</Text>
          <Text size="xs" muted>工作区干净</Text>
        </Row>
      );
    }
    const prefix = matchingWorktreeDiff.scope === "working" ? "未提交" : "相对主干";
    return (
      <Row align="center" gap="xs" wrap>
        <Text size="xs" muted>改动</Text>
        <Text size="xs" muted>{`${prefix} · ${matchingWorktreeDiff.files} 个文件 ·`}</Text>
        <Text size="xs" weight="semibold" tone="success">
          {`+${matchingWorktreeDiff.added.toLocaleString("en-US")}`}
        </Text>
        <Text size="xs" weight="semibold" tone="danger">
          {`-${matchingWorktreeDiff.deleted.toLocaleString("en-US")}`}
        </Text>
      </Row>
    );
  };

  const renderSiblingWorktrees = () => {
    if (siblingWorktrees.length === 0) return null;
    return (
      <Stack gap="xs">
        <Separator />
        <Row justify="between" align="center" gap="xs">
          <Text size="xs" muted>同项目其他 worktree</Text>
          <Button variant="ghost" tone="accent" size="xs" onPress={() => onScopeChange("project")}>
            项目 ›
          </Button>
        </Row>
        <List label="同项目其他 worktree">
          {siblingWorktrees.map((wt) => {
            const wtMs = Date.parse(wt.updatedAt);
            const wtTone = pipelineStateTone(wt.state);
            return (
              <ListItem key={wt.worktreePath} onPress={() => onSelectWorktree(wt.worktreePath)}>
                <Row align="center" gap="sm">
                  <Text size="xs" tone={wtTone}>●</Text>
                  <Box shrink={false}>
                    <Text size="xs" weight="medium">{worktreeLeafLabel(wt.worktreePath)}</Text>
                  </Box>
                  <Box grow minWidth={0}>
                    <Text size="xs" muted truncate>{formatWorktreeBriefSummary(wt)}</Text>
                  </Box>
                  <Box shrink={false}>
                    {Number.isFinite(wtMs) ? <RelativeTime at={wtMs} format="short" muted /> : <Text size="xs" muted>—</Text>}
                  </Box>
                </Row>
              </ListItem>
            );
          })}
        </List>
      </Stack>
    );
  };

  const renderWorktreeScope = () => {
    const latestStep = currentPipeline?.steps[0] ?? null;
    const wtState = currentPipeline?.state ?? "idle";
    const wtStateLabel = pipelineStateLabel(wtState, latestStep);
    const wtStateTone = pipelineStateTone(wtState);

    if (!currentPipeline || currentPipeline.steps.length === 0) {
      return (
        <Stack gap="sm">
          <Row align="center" justify="between" gap="xs">
            <Box grow minWidth={0}>
              <Row align="center" gap="sm">
                <Box shrink={false}>
                  <Text size="md" weight="semibold">{displayWtName}</Text>
                </Box>
                {displayWtBranch ? (
                  <Box grow minWidth={0}>
                    <Text size="xs" muted truncate>{displayWtBranch}</Text>
                  </Box>
                ) : null}
              </Row>
            </Box>
            <Box shrink={false}>
              <Text size="xs" muted>无记录</Text>
            </Box>
          </Row>
          {renderWorktreeDiffLine()}
          {renderStaleNoticeLine()}
          <Separator />
          <Stack gap="sm">
            <Text size="sm" weight="semibold">还没有门禁记录</Text>
            {emptyPreview?.ok ? (
              <Box background="muted" radius="md" padding="sm" gap="xs">
                <Text size="xs" muted>按当前改动预演</Text>
                <Text size="xs" weight="medium">
                  {emptyPreview.action === "skip"
                    ? "下次 push 会跳过审查"
                    : emptyPreview.action === "human"
                      ? "下次 push 需人工确认"
                      : "下次 push 会触发审查"}
                </Text>
                <Text size="xs" muted truncate>
                  {[
                    emptyPreview.ruleIndex !== null && emptyPreview.ruleIndex !== undefined
                      ? `规则 #${emptyPreview.ruleIndex}`
                      : null,
                    emptyPreview.reason || null,
                    emptyPreview.agent && emptyPreview.model
                      ? formatStepAgentModel({ agent: emptyPreview.agent, model: emptyPreview.model }, models)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </Box>
            ) : null}
            <Row gap="xs" align="center" wrap>
              <Text size="xs" muted>改协议或表结构前，先跑</Text>
              <Code>owlgate oracle plan</Code>
            </Row>
          </Stack>
          {renderSiblingWorktrees()}
        </Stack>
      );
    }

    return (
      <Stack gap="sm">
        <Stack gap="sm">
          <Row align="center" justify="between" gap="xs">
            <Box grow minWidth={0}>
              <Row align="center" gap="sm">
                <Box shrink={false}>
                  <Text size="md" weight="semibold">{displayWtName}</Text>
                </Box>
                {displayWtBranch ? (
                  <Box grow minWidth={0}>
                    <Text size="xs" muted truncate>{displayWtBranch}</Text>
                  </Box>
                ) : null}
              </Row>
            </Box>
            <Box shrink={false}>
              <StateIndicator
                running={wtState === "running"}
                tone={wtStateTone}
                label={wtStateLabel}
                pillForDanger
              />
            </Box>
          </Row>
          <TotalsGrid totals={currentPipeline.totals} />
          {renderWorktreeDiffLine()}
          {renderStaleNoticeLine()}
        </Stack>

        <Separator />

        <Stack gap="none">
          {currentPipeline.steps.map((step) => {
            const isExpanded = expandedStepKey === step.key;
            const isRunning = step.verdict === "running";
            const vTone = stepVerdictTone(step.verdict);
            const vLabel = stepVerdictLabel(step.verdict, step.conclusion);
            const agentModel = formatStepAgentModel(step, models);
            const snippet = formatStepResultSnippet(step);
            const durText = formatDurationCompact(step.durationMs);
            const tokText = formatTokensCompact(step.tokens);
            const metaLine = [durText, tokText, snippet].filter((x) => x && x !== "—").join(" · ") || "—";
            const tsMs = Date.parse(step.endedAt || step.startedAt);
            const chevron = isExpanded ? "▾" : "▸";

            return (
              <Stack key={step.key} gap="xs">
                <Box
                  direction="column"
                  gap="xs"
                  background={isRunning ? "card" : "none"}
                  radius="sm"
                  paddingX={isRunning ? "xs" : "none"}
                  paddingY={isRunning ? "xs" : "none"}
                >
                  <List label={`步骤 ${step.label}`}>
                    <ListItem current={isExpanded} onPress={() => onToggleStep(step.key)}>
                      <Stack gap="none">
                        <Row align="center" justify="between" gap="xs">
                          <Box grow minWidth={0}>
                            <Row align="center" gap="xs">
                              <Text size="xs" tone={vTone}>●</Text>
                              <Box shrink={false}>
                                <Text size="sm" weight="semibold">{`${chevron} ${step.label}`}</Text>
                              </Box>
                              {agentModel ? (
                                <Box grow minWidth={0}>
                                  <Text size="xs" muted truncate>{agentModel}</Text>
                                </Box>
                              ) : null}
                            </Row>
                          </Box>
                          <Box shrink={false}>
                            <StateIndicator
                              running={isRunning}
                              tone={vTone}
                              label={vLabel}
                              pillForDanger
                            />
                          </Box>
                        </Row>
                        <Row align="center" justify="between" gap="xs">
                          <Box grow minWidth={0}>
                            <Text size="xs" muted truncate>{metaLine}</Text>
                          </Box>
                          <Box shrink={false}>
                            {Number.isFinite(tsMs) ? (
                              <RelativeTime at={tsMs} format="short" muted />
                            ) : (
                              <Text size="xs" muted>—</Text>
                            )}
                          </Box>
                        </Row>
                      </Stack>
                    </ListItem>
                  </List>

                  {isRunning && !isExpanded ? (
                    <Box paddingX="xs">
                      <Row gap="xs">
                        <Button
                          variant="solid"
                          tone="accent"
                          size="xs"
                          onPress={() => onJumpStep(step, currentPipeline.worktreePath, "open")}
                        >
                          打开终端
                        </Button>
                      </Row>
                    </Box>
                  ) : null}
                </Box>

                {isExpanded ? (
                  <StepDetailBox
                    step={step}
                    worktreePath={currentPipeline.worktreePath}
                    findings={currentPipeline.findings}
                    legacyPipelines={legacyPipelines}
                    onJumpStep={onJumpStep}
                  />
                ) : null}
              </Stack>
            );
          })}
        </Stack>

        {renderSiblingWorktrees()}
      </Stack>
    );
  };

  const renderScopeHeadlineBadge = (items: readonly WorktreePipelineView[]) => {
    const humanCount = items.filter((p) => p.state === "human").length;
    const runningCount = items.filter((p) => p.state === "running").length;
    const blockedCount = items.filter((p) => p.state === "blocked").length;
    const passCount = items.filter((p) => p.state === "pass").length;
    if (humanCount > 0) return <Badge tone="danger">{`${humanCount} 需人工`}</Badge>;
    if (runningCount > 0) return <StateIndicator running tone="neutral" label={`${runningCount} 进行中`} />;
    if (blockedCount > 0) return <Text size="xs" tone="neutral" weight="semibold">{`${blockedCount} 拦截`}</Text>;
    if (passCount > 0) return <Text size="xs" tone="success" weight="semibold">放行</Text>;
    return <Text size="xs" muted>无记录</Text>;
  };

  const renderProjectScope = () => {
    const todayTotals = computeTodayTotals(projectPipelines);

    return (
      <Stack gap="sm">
        <Stack gap="sm">
          <Row align="center" justify="between" gap="xs">
            <Box grow minWidth={0}>
              <Row align="center" gap="sm">
                <Box shrink={false}>
                  <Text size="md" weight="semibold">{currentProjectInfo.name}</Text>
                </Box>
                <Box grow minWidth={0}>
                  <Text size="xs" muted truncate>{`${projectPipelines.length} 个 worktree · 今天`}</Text>
                </Box>
              </Row>
            </Box>
            <Box shrink={false}>
              {renderScopeHeadlineBadge(projectPipelines)}
            </Box>
          </Row>
          <TotalsGrid totals={todayTotals} />
          {renderStaleNoticeLine()}
        </Stack>

        <Separator />

        {projectPipelines.length === 0 ? (
          <Text size="xs" muted>该项目暂无 worktree 门禁记录。</Text>
        ) : (
          <Stack gap="none">
            {projectPipelines.map((p, idx) => {
              const isCurrent = Boolean(targetNorm && normalizeWorktreePath(p.worktreePath) === targetNorm);
              const wtMs = Date.parse(p.updatedAt);
              const latest = p.steps[0] ?? null;
              const pTone = pipelineStateTone(p.state);
              const pLabel = pipelineStateLabel(p.state, latest);
              const br = shortBranchLabel(p.branch);
              const stepPills = p.steps.slice(0, 4).map(formatCompactStepPill);

              return (
                <Stack key={p.worktreePath} gap="none">
                  <List label={`工作区 ${worktreeLeafLabel(p.worktreePath)}`}>
                    <ListItem current={isCurrent} onPress={() => onSelectWorktree(p.worktreePath)}>
                      <Stack gap="xs">
                        <Row align="center" justify="between" gap="xs">
                          <Box grow minWidth={0}>
                            <Row align="center" gap="sm">
                              <Text size="xs" tone={pTone}>●</Text>
                              <Box shrink={false}>
                                <Text size="sm" weight="semibold">{worktreeLeafLabel(p.worktreePath)}</Text>
                              </Box>
                              {isCurrent ? <Badge tone="neutral">当前</Badge> : null}
                              {br ? (
                                <Box grow minWidth={0}>
                                  <Text size="xs" muted truncate>{br}</Text>
                                </Box>
                              ) : null}
                            </Row>
                          </Box>
                          <Box shrink={false}>
                            {Number.isFinite(wtMs) ? (
                              <RelativeTime at={wtMs} format="short" muted />
                            ) : (
                              <Text size="xs" muted>—</Text>
                            )}
                          </Box>
                        </Row>

                        <Row align="center" gap="xs" wrap>
                          <StateIndicator running={p.state === "running"} tone={pTone} label={pLabel} pillForDanger />
                          {stepPills.map((pill, pi) => (
                            <Badge key={pi} tone={pill.tone}>{pill.label}</Badge>
                          ))}
                        </Row>

                        <Text size="xs" muted truncate>
                          {p.steps.length === 0 ? "无记录" : formatTotalsInline(p.totals)}
                        </Text>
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
  };

  const renderHostScope = () => {
    const projectGroups = Array.from(pipelinesByProject.entries())
      .map(([key, bucket]) => {
        const latestMs = Math.max(0, ...bucket.items.map((p) => Date.parse(p.updatedAt || "0") || 0));
        return { key, name: bucket.name, items: bucket.items, latestMs };
      })
      .sort((a, b) => b.latestMs - a.latestMs || a.name.localeCompare(b.name));

    const runningCount = pipelines.filter((p) => p.state === "running").length;
    const humanCount = pipelines.filter((p) => p.state === "human").length;
    const blockedCount = pipelines.filter((p) => p.state === "blocked").length;
    const passCount = pipelines.filter((p) => p.state === "pass").length;
    const todayTotals = computeTodayTotals(pipelines);

    return (
      <Stack gap="sm">
        <Stack gap="sm">
          <Row align="center" justify="between" gap="xs">
            <Box grow minWidth={0}>
              <Row align="center" gap="sm">
                <Box shrink={false}>
                  <Text size="md" weight="semibold">{hostLabel}</Text>
                </Box>
                <Box grow minWidth={0}>
                  <Text size="xs" muted truncate>
                    {`${projectGroups.length} 个项目 · ${pipelines.length} 个 worktree`}
                  </Text>
                </Box>
              </Row>
            </Box>
            <Box shrink={false}>
              {renderScopeHeadlineBadge(pipelines)}
            </Box>
          </Row>
          <TotalsGrid totals={todayTotals} />
          {renderStaleNoticeLine()}
        </Stack>

        <Row gap="xs" wrap>
          <Badge tone={humanCount > 0 ? "danger" : "neutral"}>{`${humanCount} 需人工`}</Badge>
          <Badge tone="neutral">{`${runningCount} 进行中`}</Badge>
          {blockedCount > 0 ? <Badge tone="neutral">{`${blockedCount} 拦截`}</Badge> : null}
          <Badge tone="success">{`${passCount} 已放行`}</Badge>
        </Row>

        {projectGroups.length === 0 ? (
          <Text size="xs" muted>该主机暂无门禁记录。</Text>
        ) : (
          <Stack gap="xs">
            {projectGroups.map((grp, gIdx) => {
              const gRunning = grp.items.filter((i) => i.state === "running").length;
              const gHuman = grp.items.filter((i) => i.state === "human").length;
              const gBlocked = grp.items.filter((i) => i.state === "blocked").length;
              const gSummary = [
                `${grp.items.length}`,
                gRunning > 0 ? `${gRunning} 进行中` : null,
                gHuman > 0 ? `${gHuman} 需人工` : null,
                gBlocked > 0 ? `${gBlocked} 拦截` : null,
                gRunning === 0 && gHuman === 0 && gBlocked === 0 && grp.items.length > 0 && grp.items.every((i) => i.state === "pass")
                  ? "全部放行"
                  : null,
              ]
                .filter(Boolean)
                .join(" · ");

              return (
                <Collapsible key={grp.key} title={grp.name} description={gSummary} defaultOpen={gIdx < 2}>
                  <List label={`项目 ${grp.name}`}>
                    {grp.items.map((wt) => {
                      const wtMs = Date.parse(wt.updatedAt);
                      const wtTone = pipelineStateTone(wt.state);
                      return (
                        <ListItem key={wt.worktreePath} onPress={() => onSelectWorktree(wt.worktreePath)}>
                          <Row align="center" gap="sm">
                            <Text size="xs" tone={wtTone}>●</Text>
                            <Box shrink={false}>
                              <Text size="xs" weight="medium">{worktreeLeafLabel(wt.worktreePath)}</Text>
                            </Box>
                            <Box grow minWidth={0}>
                              <Text size="xs" muted truncate>{formatWorktreeBriefSummary(wt)}</Text>
                            </Box>
                            <Box shrink={false}>
                              {Number.isFinite(wtMs) ? (
                                <RelativeTime at={wtMs} format="short" muted />
                              ) : (
                                <Text size="xs" muted>—</Text>
                              )}
                            </Box>
                          </Row>
                        </ListItem>
                      );
                    })}
                  </List>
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
        <Button
          variant={scope === "worktree" ? "solid" : "ghost"}
          tone="neutral"
          size="xs"
          onPress={() => onScopeChange("worktree")}
        >
          worktree
        </Button>
        <Button
          variant={scope === "project" ? "solid" : "ghost"}
          tone="neutral"
          size="xs"
          onPress={() => onScopeChange("project")}
        >
          项目
        </Button>
        <Button
          variant={scope === "host" ? "solid" : "ghost"}
          tone="neutral"
          size="xs"
          onPress={() => onScopeChange("host")}
        >
          机器
        </Button>
      </Box>
      {scope === "project" ? renderProjectScope() : scope === "host" ? renderHostScope() : renderWorktreeScope()}
    </Stack>
  );
}
