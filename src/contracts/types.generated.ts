// AUTO-GENERATED FROM contracts/schemas/*.schema.json
// DO NOT EDIT BY HAND. Run `pnpm run contracts:generate` instead.

// Source: contracts/schemas/cli-output.schema.json
export interface CliOutput {
  schema_version: 1;
  ok: boolean;
  command: string;
  protocol_version: number;
  data?: {
    [k: string]: unknown | undefined;
  };
  error?: {
    code: string;
    message: string;
    next_command?: string;
    details?: {
      [k: string]: unknown | undefined;
    };
  };
  warnings?: string[];
}

// Source: contracts/schemas/oracle-conclusion.schema.json
export interface OracleConclusion {
  kind: "plan" | "decide" | "arbitrate";
  result: "APPROVE" | "REVISE" | "NO_CHANGE" | "ASK_OWNER" | "DECIDE" | "ESCALATE_HUMAN" | "RULED";
  summary?: string | null;
  option_id?: string | null;
  rollback_plan?: string | null;
  confidence?: "high" | "medium" | "low" | null;
  rationale?: string | null;
  compensation?: null | OracleCompensation;
  findings?: OraclePlanFinding[];
  resolved_prior_ids?: string[];
  same_plan?: boolean | null;
  revisit_when?: string | null;
  reopen_reason?: string | null;
  rulings?: OracleRuling[];
  ask_owner_reason?: "scope_change" | "new_responsibility" | "user_cost" | "low_confidence" | "red_line" | null;
  recommendation?: string | null;
  owner_options?: OracleOwnerOption[];
  if_no_decision?: string | null;
  ledger?: string | null;
}
export interface OracleCompensation {
  kind: "git_revert" | "command" | "manual_steps";
  base_sha?: string | null;
  command?: string | null;
  summary: string;
}
export interface OraclePlanFinding {
  id: string;
  severity: "blocker" | "major" | "minor";
  section: string | null;
  claim: string;
  acceptance_criteria: string | null;
  prior_id: string | null;
  rubric_id?: string | null;
}
export interface OracleRuling {
  finding_id: string;
  ruling: "upheld" | "overruled";
  reason: string;
}
export interface OracleOwnerOption {
  id: string;
  label: string;
  tradeoffs: string;
  reversible: boolean;
}

// Source: contracts/schemas/policy-overlay.schema.json
export type OverlayPolicyRule = OverlayConditionalPolicyRule | OverlayDefaultPolicyRule;

export interface OwlGatePolicyOverlay {
  version?: 1;
  cross_family?: {
    reviewer?: "prefer_cross" | "require_cross" | "any";
    oracle?: "prefer_cross" | "require_cross" | "any";
  };
  roles?: {
    oracle?: OverlayRoleCandidate[];
    reviewer?: OverlayRoleCandidate[];
  };
  review?: {
    arbitrate_after?: number;
    max_rounds?: number;
    rotate_after_rounds?: number;
    rotate_after_tokens?: number;
    timeout_minutes?: number;
    max_concurrent_per_agent?: number;
    generated_paths?: string[];
  };
  oracle?: {
    /**
     * @minItems 1
     */
    require_plan_for?: [string, ...string[]];
    plan_max_rounds?: number;
    confirm_plans?: boolean;
  };
  quota?: {
    agents?: {
      [k: string]: OverlayAgentQuotaRule | undefined;
    };
  };
  delegation?: OverlayDelegationPolicy;
  rubrics?: OverlayRubricsPolicy;
  /**
   * @minItems 1
   */
  rules?: [OverlayPolicyRule, ...OverlayPolicyRule[]];
}
export interface OverlayRoleCandidate {
  agent: string;
  model: string;
  effort?: "low" | "medium" | "high" | "xhigh";
  enabled?: boolean;
}
export interface OverlayAgentQuotaRule {
  session?: number;
  weekly?: number;
}
export interface OverlayDelegationPolicy {
  enabled?: boolean;
  quiet_window?: null | OverlayDelegationQuietWindow;
  script?: string | null;
  default_lease_ttl?: string;
  max_decisions_per_lease?: number;
  allowed_paths?: string[];
}
export interface OverlayDelegationQuietWindow {
  start: string;
  end: string;
  timezone: string;
}
export interface OverlayRubricsPolicy {
  max_tokens_per_stage?: number;
  items?: {
    [k: string]: OverlayRubricPolicyEntry | undefined;
  };
}
export interface OverlayRubricPolicyEntry {
  enforcement?: "off" | "advisory" | "blocking";
  /**
   * @minItems 1
   */
  paths?: [string, ...string[]];
}
export interface OverlayConditionalPolicyRule {
  when: OverlayRuleCondition;
  then: OverlayRuleAction;
}
export interface OverlayRuleCondition {
  /**
   * @minItems 1
   */
  paths?: [string, ...string[]];
  only?: boolean;
  lines_changed?: string;
  risk?: "L0" | "L1" | "L2";
  event?: "push" | "pr_create" | "pr_merge" | "manual";
}
export interface OverlayRuleAction {
  action: "review" | "skip" | "human";
  effort?: "low" | "medium" | "high" | "xhigh";
  model?: string;
}
export interface OverlayDefaultPolicyRule {
  default: null | true;
  then: OverlayRuleAction;
}

// Source: contracts/schemas/policy.schema.json
export type PolicyRule = ConditionalPolicyRule | DefaultPolicyRule;

export interface OwlGatePolicy {
  version: 1;
  cross_family?: {
    reviewer?: "prefer_cross" | "require_cross" | "any";
    oracle?: "prefer_cross" | "require_cross" | "any";
  };
  roles: {
    oracle: RoleCandidate[];
    reviewer: RoleCandidate[];
  };
  review?: {
    arbitrate_after?: number;
    max_rounds?: number;
    rotate_after_rounds?: number;
    rotate_after_tokens?: number;
    timeout_minutes?: number;
    max_concurrent_per_agent?: number;
    generated_paths?: string[];
  };
  oracle?: {
    /**
     * @minItems 1
     */
    require_plan_for?: [string, ...string[]];
    plan_max_rounds?: number;
    confirm_plans?: boolean;
  };
  quota?: {
    agents?: {
      [k: string]: AgentQuotaRule | undefined;
    };
  };
  delegation?: DelegationPolicy;
  rubrics?: RubricsPolicy;
  /**
   * @minItems 1
   */
  rules: [PolicyRule, ...PolicyRule[]];
}
export interface RoleCandidate {
  agent: string;
  model: string;
  effort?: "low" | "medium" | "high" | "xhigh";
  enabled?: boolean;
}
export interface AgentQuotaRule {
  session?: number;
  weekly?: number;
}
export interface DelegationPolicy {
  enabled?: boolean;
  quiet_window?: null | DelegationQuietWindow;
  script?: string | null;
  default_lease_ttl?: string;
  max_decisions_per_lease?: number;
  allowed_paths?: string[];
}
export interface DelegationQuietWindow {
  start: string;
  end: string;
  timezone: string;
}
export interface RubricsPolicy {
  max_tokens_per_stage?: number;
  items?: {
    [k: string]: RubricPolicyEntry | undefined;
  };
}
export interface RubricPolicyEntry {
  enforcement?: "off" | "advisory" | "blocking";
  /**
   * @minItems 1
   */
  paths?: [string, ...string[]];
}
export interface ConditionalPolicyRule {
  when: RuleCondition;
  then: RuleAction;
}
export interface RuleCondition {
  /**
   * @minItems 1
   */
  paths?: [string, ...string[]];
  only?: boolean;
  lines_changed?: string;
  risk?: "L0" | "L1" | "L2";
  event?: "push" | "pr_create" | "pr_merge" | "manual";
}
export interface RuleAction {
  action: "review" | "skip" | "human";
  effort?: "low" | "medium" | "high" | "xhigh";
  model?: string;
}
export interface DefaultPolicyRule {
  default: null | true;
  then: RuleAction;
}

// Source: contracts/schemas/reviewer-conclusion.schema.json
export interface ReviewerConclusion {
  verdict: "PASS" | "BLOCK";
  head_sha: string;
  summary: string;
  findings: ReviewerFinding[];
  resolved_prior_ids: string[];
}
export interface ReviewerFinding {
  id: string;
  severity: "blocker" | "major" | "minor";
  file: string | null;
  line: number | null;
  claim: string;
  evidence: string;
  repro: string | null;
  acceptance_criteria?: string | null;
  prior_id: string | null;
  rubric_id?: string | null;
}

// Source: contracts/schemas/status-snapshot.schema.json
/**
 * The part of `owlgate status --json` that the CLI and the panel share. Readers accept unknown keys. A new enumerated value or a changed meaning needs a new snapshotVersion.
 */
export interface StatusSnapshot {
  snapshotVersion: 1;
  presence: "online" | "resting";
  paused: boolean;
  delegation: StatusDelegation;
  worktreeBadge: StatusBadge;
  pipelines: StatusPipeline[];
  projectReports?: StatusProjectReport[];
  worktreeDiff?: StatusWorktreeDiff;
  rubricsCatalog?: StatusRubric[];
  rubricsWarnings?: string[];
}
export interface StatusDelegation {
  presence: "online" | "resting";
  route: "paused" | "pep_blocked" | "lease" | "script_resting" | "script_online" | "quiet_window" | "default_online";
  reason: string;
  allowOracleDecide: boolean;
  enabled: boolean;
  activeLease: null | StatusLease;
  remainingLeaseMs: number | null;
  remainingBudget: number | null;
  quietWindow: null | StatusQuietWindow;
  script: string | null;
  scriptProbe: null | StatusScriptProbe;
  pendingDecisions: StatusDecision[];
  reasonCode?: string;
  reasonParams?: {
    [k: string]: string | number | undefined;
  };
  onlineOverrideUntil?: string | null;
  recentDecisions?: StatusDecision[];
}
export interface StatusLease {
  leaseId: string;
  scopeType: "repo" | "global";
  repo: string | null;
  maxDecisions: number;
  usedDecisions: number;
  grantedAt: string;
  expiresAt: string;
}
export interface StatusQuietWindow {
  start: string;
  end: string;
  timezone: string;
}
export interface StatusScriptProbe {
  ok: boolean;
  state?: "online" | "resting" | "default";
  reason?: string | null;
  error?: string;
  durationMs?: number;
}
export interface StatusDecision {
  caseId: string;
  leaseId: string | null;
  route: string;
  optionId: string | null;
  confidence: string | null;
  rationale: string | null;
  compensationJson: string | null;
  reviewStatus: "pending" | "accepted" | "rolled_back";
  reviewedAt: string | null;
  createdAt: string;
}
export interface StatusBadge {
  enabled: boolean;
  style: "emoji" | "minimal" | "text";
}
export interface StatusPipeline {
  worktreePath: string;
  repo: string;
  branch: string | null;
  updatedAt: string;
  state: "running" | "pass" | "blocked" | "human" | "idle";
  totals: StatusTotals;
  steps: StatusStep[];
  findings: StatusFinding[];
}
export interface StatusTotals {
  durationMs: number | null;
  tokens: number | null;
  findings: number;
  resolved: number;
  open: number;
  blockers?: number;
  blockersResolved?: number;
  blockersOpen?: number;
  advisories?: number;
}
export interface StatusStep {
  key: string;
  caseId: string;
  role: "reviewer" | "oracle";
  kind: string;
  label: string;
  round: number;
  agent: string | null;
  model: string | null;
  effort: string | null;
  family: string | null;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  tokens: number | null;
  verdict:
    | "running"
    | "block"
    | "pass"
    | "approve"
    | "revise"
    | "decided"
    | "ruled"
    | "skipped"
    | "human"
    | "error"
    | "tampered";
  conclusion: string | null;
  summary: string | null;
  trigger: StatusTrigger;
  raised: string[];
  resolved: string[];
  sessionId: string | null;
  terminalHandle: string | null;
  sessionAlive: boolean;
  unconfirmedSince?: string;
  attention?: "reviewer_question" | "invalid_conclusion";
  ownerQuestion?: StatusOwnerQuestion;
  remaining?: string[];
  targetCaseId?: string | null;
  ruledFindingIds?: string[];
  rulings?: StatusRuling[];
  risk?: StatusRisk;
}
export interface StatusTrigger {
  kind: string;
  ruleIndex: number | null;
  reason: string;
  headSha: string | null;
}
export interface StatusOwnerQuestion {
  reason: string | null;
  recommendation: string | null;
  options: {
    id: string;
    label: string;
    tradeoffs: string;
    reversible: boolean;
  }[];
  ifNoDecision: string | null;
}
export interface StatusRuling {
  findingId: string;
  ruling: string;
  reason: string;
}
export interface StatusRisk {
  tier: "L0" | "L1" | "L2";
  reviewBlocking: boolean;
  ruleIds: string[];
  reasons: string[];
  matchedFiles: string[];
  matches: StatusRiskMatch[];
}
export interface StatusRiskMatch {
  id: string;
  reason: string;
  matchedPaths: string[];
  reviewMode: "block" | "warn";
}
export interface StatusFinding {
  id: string;
  severity: "blocker" | "major" | "minor";
  claim: string;
  file: string | null;
  line: number | null;
  acceptanceCriteria: string | null;
  status: "open" | "resolved" | "overruled" | "upheld";
  firstRound: number;
  lastRound: number;
  dispute: string | null;
  rulingReason: string | null;
  caseId: string;
  evidence?: string | null;
  repro?: string | null;
}
export interface StatusProjectReport {
  repo: string;
  repoRoot: string | null;
  worktreePath: string;
  worktreePaths: string[];
  windowDays: number;
  reviewedCases: number;
  firstPassCount: number;
  averageRounds: number | null;
  medianRoundDurationMs: number | null;
  multiRoundBlockers: number;
  hotspotFiles: StatusHotspotFile[];
  rubricStats: StatusRubricStat[];
}
export interface StatusHotspotFile {
  file: string;
  casesCount: number;
  findingsCount: number;
  blockerCount: number;
}
export interface StatusRubricStat {
  rubricId: string;
  total: number;
  overruled: number;
  effectiveFalsePositiveRate: number;
}
export interface StatusWorktreeDiff {
  worktreePath: string;
  scope: "working" | "branch" | "clean";
  files: number;
  added: number;
  deleted: number;
}
export interface StatusRubric {
  id: string;
  namespace: "owlgate" | "user" | "repo";
  version: number;
  description: string;
  roles: ("reviewer" | "oracle")[];
  stages: ("review" | "plan" | "decide" | "arbitrate")[];
  paths: string[];
  defaultEnforcement: "off" | "advisory" | "blocking";
  estimatedTokens: number;
  sourcePath: string;
  hasPrecheck: boolean;
  preview: string;
}
