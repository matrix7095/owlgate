import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  EmptyState,
  Heading,
  List,
  ListItem,
  plugin,
  read,
  Row,
  Separator,
  set,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  type PanelContext,
} from "orca";
import type {
  OracleRowView,
  PolicyTestView,
  ReviewerRowView,
  V1JumpResult,
  V1PanelSnapshot,
} from "./v1-panel-service.js";

type PanelTab = "reviewer" | "oracle" | "policy";
type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

const activeTab = atom<string>("panelTab", "reviewer", { persist: "storage" });
const snapshotAtom = atom<V1PanelSnapshot | null>(null);
const loadingAtom = atom<boolean>(true);
const testingPolicyAtom = atom<boolean>(false);
const policyTestAtom = atom<PolicyTestView | null>(null);
const noticeAtom = atom<{ readonly tone: Tone; readonly text: string } | null>(null);

const normalizeTab = (raw: string): PanelTab =>
  raw === "oracle" ? "oracle" : raw === "policy" ? "policy" : "reviewer";

function formatTokens(tokens: number | null | undefined): string {
  if (tokens === null || tokens === undefined || !Number.isFinite(tokens)) return "— tokens";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tokens`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k tokens`;
  return `${Math.round(tokens)} tokens`;
}

function reviewerSubtitle(row: ReviewerRowView): string {
  const parts = [`第 ${row.round} 轮`];
  if (row.arbitrated) parts.push("已仲裁");
  if (row.sameFamily) parts.push("同家族");
  parts.push(row.modelLabel);
  parts.push(formatTokens(row.totalTokens));
  return parts.join(" · ");
}

function oracleSubtitle(row: OracleRowView): string {
  return `${row.conclusion} · ${row.modelLabel} · ${formatTokens(row.totalTokens)}`;
}

function statusTone(status: string): Tone {
  if (status === "pass" || status === "approve" || status === "decided") return "success";
  if (status === "block" || status === "revise" || status === "tampered" || status === "error") {
    return "danger";
  }
  if (status === "human" || status === "skipped") return "warning";
  if (status === "running") return "accent";
  return "neutral";
}

function formatPolicyTestCallout(res: PolicyTestView): { readonly tone: Tone; readonly text: string } {
  if (!res.ok) {
    return { tone: "danger", text: res.error ?? "策略试跑失败" };
  }
  const parts: string[] = [
    `动作: ${res.action ?? "unknown"}`,
    `规则: ${typeof res.ruleIndex === "number" ? `#${res.ruleIndex}` : "默认"}`,
  ];
  if (res.agent && res.model) {
    const fam =
      res.crossFamily === true ? "跨家族" : res.crossFamily === false ? "同家族" : "家族未定";
    parts.push(`模型: ${res.agent}/${res.model} (${res.effort ?? "high"}, ${fam})`);
  }
  if (res.reason) parts.push(`说明: ${res.reason}`);
  const tone: Tone =
    res.action === "skip"
      ? "neutral"
      : res.action === "human" || res.action === "no_model"
        ? "warning"
        : "success";
  return { tone, text: parts.join(" | ") };
}

async function refreshSnapshot(): Promise<void> {
  set(loadingAtom, true);
  try {
    const snap = await plugin.request<V1PanelSnapshot>("v1.snapshot", {});
    if (snap) set(snapshotAtom, snap);
  } catch (err) {
    set(noticeAtom, {
      tone: "danger",
      text: err instanceof Error ? err.message : "加载 OwlGate 状态失败",
    });
  } finally {
    set(loadingAtom, false);
  }
}

async function handleJump(target: {
  readonly sessionId: string | null;
  readonly terminalHandle: string | null;
  readonly worktreePath: string;
  readonly agent: string | null;
  readonly startedAt: string;
}): Promise<void> {
  set(noticeAtom, null);
  try {
    const res = await plugin.request<V1JumpResult>("v1.jump", target);
    if (!res?.ok && res?.message) {
      set(noticeAtom, { tone: res.mode === "error" ? "danger" : "warning", text: res.message });
    } else if (res?.ok && res?.message) {
      set(noticeAtom, { tone: "neutral", text: res.message });
    }
  } catch (err) {
    set(noticeAtom, {
      tone: "danger",
      text: err instanceof Error ? err.message : "跳转会话失败",
    });
  }
}

async function handlePolicyTest(): Promise<void> {
  set(testingPolicyAtom, true);
  set(noticeAtom, null);
  try {
    const snap = read(snapshotAtom);
    const res = await plugin.request<PolicyTestView>("v1.policyTest", {
      ...(snap?.repoRoot ? { repoRoot: snap.repoRoot } : {}),
    });
    set(policyTestAtom, res);
  } catch (err) {
    set(policyTestAtom, {
      ok: false,
      error: err instanceof Error ? err.message : "策略试跑失败",
    });
  } finally {
    set(testingPolicyAtom, false);
  }
}

export function setup(ctx: PanelContext): void {
  const sub = plugin.on("v1.snapshot.updated", (payload) => {
    if (payload && typeof payload === "object") {
      set(snapshotAtom, payload as V1PanelSnapshot);
      set(loadingAtom, false);
    }
  });
  ctx.subscriptions.push(sub);
  void refreshSnapshot();
}

export default function Panel() {

  const snap = read(snapshotAtom);
  const isLoading = read(loadingAtom);
  const tab = normalizeTab(read(activeTab));
  const notice = read(noticeAtom);
  const testingPolicy = read(testingPolicyAtom);
  const policyTest = read(policyTestAtom);

  const renderReviewerTab = () => {
    const rows = snap?.reviewers ?? [];
    if (rows.length === 0) {
      return (
        <EmptyState
          title="暂无 Reviewer 记录"
          description="在 Orca 终端运行 `owlgate review` 启动代码审查。"
        />
      );
    }
    return (
      <List>
        {rows.map((row) => (
          <ListItem key={row.caseId} onPress={() => void handleJump(row)}>
            <Row justify="between" align="center" gap="xs">
              <Box grow minWidth={0}>
                <Stack gap="none">
                  <Text size="sm" weight="medium" truncate>
                    {`${row.branch} · ${row.verdictLabel}`}
                  </Text>
                  <Text size="xs" muted truncate>
                    {reviewerSubtitle(row)}
                  </Text>
                </Stack>
              </Box>
              <Badge tone={row.running ? "accent" : statusTone(row.status)}>
                {row.running ? "运行中" : row.verdictLabel}
              </Badge>
            </Row>
          </ListItem>
        ))}
      </List>
    );
  };

  const renderOracleTab = () => {
    const rows = snap?.oracles ?? [];
    if (rows.length === 0) {
      return (
        <EmptyState
          title="暂无 Oracle 记录"
          description="运行 `owlgate oracle plan|decide|arbitrate` 发起方案评审、决策或仲裁。"
        />
      );
    }
    return (
      <List>
        {rows.map((row) => (
          <ListItem key={row.caseId} onPress={() => void handleJump(row)}>
            <Row justify="between" align="center" gap="xs">
              <Box grow minWidth={0}>
                <Stack gap="none">
                  <Text size="sm" weight="medium" truncate>
                    {`[${row.kindLabel}] ${row.title}`}
                  </Text>
                  <Text size="xs" muted truncate>
                    {oracleSubtitle(row)}
                  </Text>
                </Stack>
              </Box>
              <Badge tone={row.running ? "accent" : statusTone(row.status)}>
                {row.running ? "运行中" : row.conclusion}
              </Badge>
            </Row>
          </ListItem>
        ))}
      </List>
    );
  };

  const renderPolicyTab = () => {
    const pol = snap?.policy;
    const testCallout = policyTest ? formatPolicyTestCallout(policyTest) : null;
    return (
      <Stack gap="sm">
        <Row justify="between" align="center">
          <Text size="sm">
            {pol
              ? `模式: ${pol.enforce ? "强制拦截" : "仅提醒"} · 家族策略: ${pol.reviewerFamily}`
              : "策略未加载"}
          </Text>
          <Button
            variant="solid"
            disabled={testingPolicy}
            onPress={() => void handlePolicyTest()}
          >
            {testingPolicy ? "试跑中…" : "用当前改动试跑"}
          </Button>
        </Row>

        {pol?.error ? <Callout tone="danger" title="策略配置错误">{pol.error}</Callout> : null}
        {testCallout ? (
          <Callout tone={testCallout.tone} title="试跑结果">
            {testCallout.text}
          </Callout>
        ) : null}

        <Separator />
        <Heading level={3}>Oracle 候选表</Heading>
        {pol && pol.oracleCandidates.length > 0 ? (
          <List>
            {pol.oracleCandidates.map((c, idx) => (
              <ListItem
                key={`oracle-${idx}`}
                title={`${idx + 1}. ${c.agent}/${c.model}`}
                description={`effort: ${c.effort}`}
              />
            ))}
          </List>
        ) : (
          <Text size="sm">暂无 Oracle 候选模型</Text>
        )}

        <Heading level={3}>Reviewer 候选表</Heading>
        {pol && pol.reviewerCandidates.length > 0 ? (
          <List>
            {pol.reviewerCandidates.map((c, idx) => (
              <ListItem
                key={`reviewer-${idx}`}
                title={`${idx + 1}. ${c.agent}/${c.model}`}
                description={`effort: ${c.effort}`}
              />
            ))}
          </List>
        ) : (
          <Text size="sm">暂无 Reviewer 候选模型</Text>
        )}

        <Heading level={3}>规则列表</Heading>
        {pol && pol.rules.length > 0 ? (
          <List>
            {pol.rules.map((r) => (
              <ListItem
                key={`rule-${r.index}`}
                title={`#${r.index} ${r.when}`}
                description={`-> ${r.then}`}
              />
            ))}
          </List>
        ) : (
          <Text size="sm">暂无规则</Text>
        )}
      </Stack>
    );
  };

  return (
    <Box padding="sm">
      <Stack gap="sm">
        <Row justify="between" align="center">
          <Heading level={3}>OwlGate</Heading>
          <Button variant="ghost" onPress={() => void refreshSnapshot()}>
            刷新
          </Button>
        </Row>

        {notice ? <Callout tone={notice.tone}>{notice.text}</Callout> : null}
        {isLoading && !snap ? <Spinner label="加载中…" /> : null}

        <Tabs
          value={tab}
          label="OwlGate 视图"
          onChange={(next: string) => set(activeTab, normalizeTab(next))}
        >
          <Tab value="reviewer" label="Reviewer">
            {renderReviewerTab()}
          </Tab>
          <Tab value="oracle" label="Oracle">
            {renderOracleTab()}
          </Tab>
          <Tab value="policy" label="策略">
            {renderPolicyTab()}
          </Tab>
        </Tabs>
      </Stack>
    </Box>
  );
}
