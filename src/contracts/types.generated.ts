// AUTO-GENERATED FROM contracts/schemas/*.schema.json
// DO NOT EDIT BY HAND. Run `npm run contracts:generate` instead.

// Source: contracts/schemas/attestation.schema.json
export interface Attestation {
  v: 1;
  repo: string;
  head_sha: string;
  tree_sha: string;
  patch_id: string;
  base_sha: string;
  verdict: "APPROVED" | "WAIVE_AND_MERGE";
  source: "settled" | "reused" | "manual";
  run_id: string;
  ledger_seq: number;
  issued_at: string;
  reused_from_run?: string;
  manual?: boolean;
  manual_reason?: string;
  mac: string;
}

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
  next_cursor?: string;
}

// Source: contracts/schemas/config.schema.json
export interface OwlGateConfig {
  configVersion: 1;
  defaultsVersion: number;
  preset: "balanced-overnight" | "afk-autopilot" | "strict-guard" | "lightweight-gate";
  timezone: string;
  defaultBranch: string;
  overnightWindow: {
    enabled?: boolean;
    start: string;
    end: string;
  };
  models: {
    mode: "simple" | "detailed";
    budget: "small" | "medium" | "large";
    roles?: {
      [k: string]: RoleModelConfig | undefined;
    };
    externalRouterCommand?: string;
  };
  setup?: {
    command?: string;
    keep?: string[];
    env?: string[];
  };
  preflight: {
    commands: string[];
    timeoutSec?: number;
  };
  sandbox?: {
    image?: string;
    timeoutSec?: number;
  };
  limits: {
    maxQaRounds: number;
    maxExtendedRounds: number;
    maxWaiveFollowUps: number;
    diffReviewMaxLines: number;
    staleMultiplier: number;
    defaultTimeoutMinutes: number;
  };
  forge: {
    type: "auto" | "github" | "gitlab" | "gitea" | "generic-git";
    baseUrl?: string;
    apiBaseUrl?: string;
    caFile?: string;
  };
  experimental?: {
    [k: string]: boolean | undefined;
  };
}
export interface RoleModelConfig {
  agent: string;
  model: string;
  effort?: "low" | "medium" | "high" | "xhigh";
  fallbacks?: ModelTarget[];
  /**
   * Try chain entries whose model family differs from the author first, keeping their order.
   */
  crossFamily?: boolean;
}
export interface ModelTarget {
  agent: string;
  model: string;
  effort?: "low" | "medium" | "high" | "xhigh";
}

// Source: contracts/schemas/frame.schema.json
export interface FrameMetadata {
  schema_version: 1;
  id: string;
  sha256: string;
  line_width: 64;
  encoding: "base64";
  payload_bytes: number;
  next_cursor?: string;
}

// Source: contracts/schemas/ketchup.schema.json
export interface KetchupBrief {
  schema_version: 1;
  generated_at: string;
  window_start: string;
  window_end: string;
  waiting_summary: string;
  what_happened: string;
  stats: {
    merged_prs: number;
    delegated_decisions: number;
    pending_escalations: number;
    unaudited_commits: number;
  };
  action_items: KetchupActionItem[];
  focus_review: {
    cross_family_checked: boolean;
    reviewer_family?: string;
    note: string;
    highlights: string[];
  };
}
export interface KetchupActionItem {
  id: string;
  call: string;
  pick: string;
  changes_for_users: string;
  evidence: string;
  risk: string;
  link: string;
}

// Source: contracts/schemas/model-selection.schema.json
export interface ModelSelection {
  schema_version: 1;
  role: "reviewer" | "oracle" | "arbitrator" | "planner" | "ketchup";
  primary: SelectedModel;
  fallbacks: SelectedModel[];
  same_family: boolean;
  warnings?: string[];
}
export interface SelectedModel {
  agent: string;
  model: string;
  effort?: "low" | "medium" | "high" | "xhigh";
  family?: string;
}

// Source: contracts/schemas/oracle-conclusion.schema.json
export interface OracleConclusion {
  kind: "plan" | "decide" | "arbitrate";
  result: "APPROVE" | "REVISE" | "DECIDE" | "ESCALATE_HUMAN" | "RULED";
  option_id?: string | null;
  rollback_plan?: string | null;
  points?: string[];
  rulings?: OracleRuling[];
}
export interface OracleRuling {
  finding_id: string;
  ruling: "upheld" | "overruled";
  reason: string;
}

// Source: contracts/schemas/policy.schema.json
export type PolicyRule = ConditionalPolicyRule | DefaultPolicyRule;

export interface OwlGatePolicy {
  version: 1;
  enforce?: boolean;
  roles: {
    oracle: RoleCandidate[];
    reviewer: RoleCandidate[];
  };
  review?: {
    reviewer_family?: "prefer_cross" | "require_cross" | "any";
    arbitrate_after?: number;
    max_rounds?: number;
    rotate_after_rounds?: number;
    rotate_after_tokens?: number;
    timeout_minutes?: number;
  };
  /**
   * @minItems 1
   */
  rules: [PolicyRule, ...PolicyRule[]];
}
export interface RoleCandidate {
  agent: string;
  model: string;
  effort?: "low" | "medium" | "high" | "xhigh";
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
  prior_id: string | null;
}

// Source: contracts/schemas/verdict.schema.json
export type RiskFlag = "security" | "data_loss" | "irreversible";

export interface Verdict {
  schema_version: 1;
  run_id: string;
  nonce: string;
  gate: "plan-review" | "decision" | "release-qa" | "arbitration";
  head_sha: string;
  decision: "APPROVED" | "REJECTED" | "DECIDE" | "WAIVE_AND_MERGE" | "EXTEND" | "ESCALATE_HUMAN";
  summary: string;
  findings: VerdictFinding[];
  safety_facts?: SafetyFact[];
  follow_ups?: FollowUp[];
  option_id?: string;
  rollback_plan?: string;
  same_family?: boolean;
  risk_flags?: RiskFlag[];
  review_scope?: "full" | "diff_review" | "delta" | "convergence";
  prior_finding_statuses?: PriorFindingStatus[];
  waived_finding_ids?: string[];
}
export interface VerdictFinding {
  id: string;
  severity: "P0" | "P1" | "P2";
  category: string;
  title: string;
  file?: string;
  line?: number;
  proof_type: "command_output" | "failing_test" | "file_line_trace";
  repro?: ReproSpec;
  trace?: string[];
  risk_flags?: RiskFlag[];
  resolved?: boolean;
  covers?: string;
}
export interface ReproSpec {
  cmd: string;
  files?: ReproFile[];
  expect: ReproExpect;
}
export interface ReproFile {
  path: string;
  content: string;
}
export interface ReproExpect {
  exit: "nonzero" | number;
  output_regex?: string;
}
export interface SafetyFact {
  fact: string;
  proof_level: 1 | 2 | 3 | 4 | 5;
  ref?: string;
}
export interface FollowUp {
  title: string;
  category: string;
  details: string;
  file?: string;
  line?: number;
}
export interface PriorFindingStatus {
  id: string;
  status: "ADDRESSED" | "NOT_ADDRESSED";
  note?: string;
}
