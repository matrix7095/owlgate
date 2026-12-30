import type { CommandEntry, FlagSpec } from "./command-spec.js";

/** Every command with its flags, usage and examples. The help, the check of the arguments and the published command reference all come from this table. */
const flag = (name: string, description: string): FlagSpec => ({ name, kind: "boolean", description });
const option = (name: string, placeholder: string, description: string, more: Partial<FlagSpec> = {}): FlagSpec => ({ name, kind: "string", placeholder, description, ...more });

export const GLOBAL_CLI_FLAGS: readonly FlagSpec[] = [flag("json", "Emit machine-readable JSON envelope (`cli-output.schema.json`)"), flag("help", "Show command or subcommand help (`-h`, `--help`)")];

export const APPLY_UPGRADE = "gh release download -R matrix7095/owlgate -p 'owlgate-*.mjs' -O - | owlgate upgrade --apply --json";

const REPO_ROOT = option("repo-root", "<dir>", "Repository root directory override");
const FORCE = flag("force", "Force a fresh run even when an unchanged pass/approval is cached");
const TIMEOUT = option("timeout", "<minutes>", "Worker timeout override in minutes (positive number)");
const FROM = option("from", "<handle>", "Caller Orca terminal or session handle override");
const EXPECT_HASH = option("expect-hash", "<sha256|absent>", "Optimistic concurrency hash guard for target policy file");
const EXPECT_PATH = option("expect-path", "<path>", "Expected target policy file path guard");
const AGENT = option("agent", "<id>", "Target agent client (claude, antigravity/agy, codex, opencode, pi)");

export const COMMAND_TABLE: Readonly<Record<string, CommandEntry>> = {
  init: {
    syntax: "init", group: "Setup", summary: "Install the pre-push reminder and report the Project Scope",
    usage: "owlgate init [--repo-root <dir>] [--json]",
    examples: ["owlgate init", "owlgate init --json"],
    flags: [REPO_ROOT],
  },
  doctor: {
    syntax: "doctor", group: "Setup", summary: "Check Orca version, available models, candidate chains, forge permissions, hooks and the Project Scope (read-only)",
    usage: "owlgate doctor [--repo-root <dir>] [--json]",
    examples: ["owlgate doctor", "owlgate doctor --json"],
    flags: [REPO_ROOT],
  },
  review: {
    syntax: "review", group: "Review & Resolve", summary: "Run Reviewer on current HEAD via Orca orchestration (or --skip --reason <text>)",
    usage: "owlgate review [--base <ref>] [--pr <id>] [--sync-only | --force] [--timeout <minutes>] [--from <handle>] [--repo-root <dir>] [--skip --reason <text>] [--json]",
    examples: ["owlgate review", "owlgate review --base origin/main", 'owlgate review --skip --reason "Emergency hotfix authorized by owner"'], maxPositionals: 1,
    flags: [option("base", "<ref>", "Explicit comparison base commit or branch"), option("pr", "<number|url>", "Pull request number or URL to resolve base branch", { missingValueCode: "INVALID_ARGUMENT" }), flag("sync-only", "Publish an exact PASS without starting a review"), FORCE, TIMEOUT, FROM, REPO_ROOT, flag("skip", "Record an authorized manual review skip (requires --reason)"), option("reason", "<text>", "Mandatory justification when running with --skip")],
  },
  oracle: {
    syntax: "oracle <plan|decide|arbitrate>", group: "Plan & Policy", summary: "Run Oracle plan review (`plan`), L1 decision (`decide`), or arbitration (`arbitrate`)",
    usage: "owlgate oracle <plan <file> | decide <options-file> | arbitrate <case_id>> [--from <handle>] [--timeout <minutes>] [--repo-root <dir>] [--json]",
    examples: ["owlgate oracle plan /tmp/plan.md", "owlgate oracle decide /tmp/options.yaml", "owlgate oracle arbitrate rev-1a2b3c4d"],
    flags: [FROM, TIMEOUT, REPO_ROOT],
    subcommands: [
      {
        name: "plan", maxPositionals: 3, summary: "Review a plan before coding. State the requested outcome, what must keep working, and the smallest check that verifies the outcome.",
        usage: "owlgate oracle plan <file> [--note <rationale>] [--force] [--from <handle>] [--timeout <minutes>] [--repo-root <dir>] [--json]", examples: ["owlgate oracle plan /tmp/plan.md", 'owlgate oracle plan /tmp/plan.md --note "Accepted sync read"'],
        flags: [option("note", "<rationale>", "Explain accepted trade-offs when re-running after REVISE"), FORCE],
      },
      {
        name: "decide", summary: "Delegate a reversible L1 choice only if you have authorization and the effective presence is resting. Compare options against the same outcome. Include evidence and rollback steps for each.",
        usage: "owlgate oracle decide <options-file> [--from <handle>] [--timeout <minutes>] [--repo-root <dir>] [--json]", examples: ["owlgate oracle decide /tmp/options.yaml"],
      },
      {
        name: "arbitrate", summary: "Escalate open blocking Reviewer findings on a case to Oracle arbitration",
        usage: "owlgate oracle arbitrate <case_id> [--from <handle>] [--timeout <minutes>] [--repo-root <dir>] [--json]", examples: ["owlgate oracle arbitrate rev-1a2b3c4d"],
      },
    ],
  },
  dispute: {
    syntax: "dispute <case_id> <finding_id>", group: "Review & Resolve", summary: "Dispute a Reviewer finding and escalate to Oracle arbitration",
    usage: "owlgate dispute <case_id> <finding_id> --reason <text> [--arbitrate] [--from <handle>] [--repo-root <dir>] [--json]",
    examples: ['owlgate dispute rev-1a2b3c4d F1 --reason "Validated at adapter boundary"', 'owlgate dispute rev-1a2b3c4d F1 --reason "Per ADR-0006" --arbitrate'], maxPositionals: 3,
    flags: [option("reason", "<text>", "Technical explanation for disputing the finding"), flag("arbitrate", "Immediately trigger Oracle arbitration after recording the dispute"), FROM, REPO_ROOT],
  },
  policy: {
    syntax: "policy test", group: "Plan & Policy", summary: "Dry-run policy against the current diff (`policy test [--explain]`)",
    usage: "owlgate policy test [--event <push|pr_create|pr_merge|manual>] [--stage <review|plan|decide>] [--paths <p1,p2>] [--explain] [--repo-root <dir>] [--json]",
    examples: ["owlgate policy test --explain", "owlgate policy test --json"],
    subcommands: [
      {
        name: "test", summary: "Evaluate risk tier, matched rule, Reviewer/Oracle candidates, and rubrics without dispatching",
        usage: "owlgate policy test [--event <push|pr_create|pr_merge|manual>] [--stage <review|plan|decide>] [--paths <p1,p2>] [--explain] [--repo-root <dir>] [--json]", examples: ["owlgate policy test --explain", "owlgate policy test --event push --paths src/kernel/policy.ts --explain"],
        flags: [option("event", "<push|pr_create|pr_merge|manual>", "Lifecycle trigger event to simulate (default: manual)"), option("stage", "<review|plan|decide>", "Rubric evaluation stage (default: review)"), option("paths", "<p1,p2>", "Comma-separated file paths to simulate instead of Git diff"), flag("explain", "Render human-readable multi-line policy preview with quotas and rubrics"), REPO_ROOT],
      },
    ],
  },
  why: {
    syntax: "why [ref|case_id]", group: "Plan & Policy", summary: "Explain a policy match, model selection or delegated choice, or show a question waiting for the owner",
    usage: "owlgate why [HEAD | <sha> | <case_id>] [--event <push|pr_create|pr_merge|manual>] [--repo-root <dir>] [--json]",
    examples: ["owlgate why HEAD", "owlgate why rev-1a2b3c4d", "owlgate policy test --json | owlgate why"],
    flags: [option("event", "<push|pr_create|pr_merge|manual>", "Event to evaluate when previewing workspace policy"), REPO_ROOT],
  },
  status: {
    syntax: "status", group: "Delegation & Ops", summary: "List branch review statuses and recent Oracle cases",
    usage: "owlgate status [--all] [--short | --attention | --compact] [--limit <N|all>] [--include-policy] [--repo-root <dir>] [--json]",
    examples: ["owlgate status --short", "owlgate status --all --attention", "owlgate status --json"],
    flags: [option("limit", "<N|all>", "History depth for --short or --attention (default 100, all reads the entire scope)"), flag("short", "Read-only worktree summary without transcript scans"), flag("attention", "Show only blocked, human, error or tampered worktrees (implies --short)"), flag("all", "Include cases across all repositories in the local ledger"), flag("include-policy", "Include effective/global policy and rubric catalog payloads"), flag("compact", "Omit top-level reviewers/oracles arrays and compact inactive pipelines"), REPO_ROOT],
  },
  report: {
    syntax: "report", group: "Delegation & Ops", summary: "Generate morning/period or 30-day project quality summary (`--since <iso>` | `--days <n>`, `--project`, `--repo-root <dir>`, `--usage`)",
    usage: "owlgate report [--since <iso> | --days <n>] [--project] [--repo-root <dir>] [--usage] [--json]",
    examples: ["owlgate report", "owlgate report --days 7 --project", "owlgate report --since 2026-01-15T00:00:00Z --usage"], strictFlags: true, maxPositionals: 1, mutuallyExclusiveFlags: [["since", "days"]],
    flags: [option("since", "<iso>", "ISO-8601 cutoff timestamp (e.g. 2026-01-15T00:00:00Z)", { kind: "iso", missingValueCode: "INVALID_SINCE" }), option("days", "<n>", "Lookback window in days (integer 1..3650)", { kind: "int", missingValueCode: "INVALID_DAYS", intRange: [1, 3650] }), flag("project", "Scope report to the current Git project (defaults to 30 days)"), option("repo-root", "<dir>", "Repository root directory override", { missingValueCode: "INVALID_REPO_ROOT" }), flag("usage", "Estimate whole-session token usage from local agent transcripts")],
  },
  presence: {
    syntax: "presence [subcommand]", group: "Delegation & Ops", summary: "Inspect delegation status, grant/revoke TTL leases, or test custom script (`status` | `delegate` | `online` | `test-script`)",
    usage: "owlgate presence [status | delegate [--for <dur> | --until <HH:MM>] [--repo | --global] | online [--repo] | revoke [--repo] | test-script [--script <path>]] [--repo-root <dir>] [--json]",
    examples: ["owlgate presence status", "owlgate presence delegate --for 4h --repo", "owlgate presence online"], defaultSubcommand: "status", invalidSubcommandCode: "INVALID_PRESENCE", strictFlags: true, maxPositionals: 2, mutuallyExclusiveFlags: [["repo", "global"], ["for", "until"]],
    flags: [REPO_ROOT],
    subcommands: [
      {
        name: "status", aliases: ["show"], summary: "Show current presence state, active lease, and delegation route",
        usage: "owlgate presence status [--repo-root <dir>] [--json]", examples: ["owlgate presence status"],
      },
      {
        name: "delegate", summary: "Delegate reversible choices until expiry or revocation, with no decision count",
        usage: "owlgate presence delegate [--for <duration> | --until <HH:MM>] [--repo | --global] [--repo-root <dir>] [--json]", examples: ["owlgate presence delegate --for 4h --repo", "owlgate presence delegate --until 09:00 --global"],
        flags: [option("for", "<duration>", "Lease duration (e.g. 2h, 8h, 30m)", { missingValueCode: "INVALID_LEASE_ARGS" }), option("until", "<HH:MM>", "Wall-clock expiry time in configured timezone (e.g. 09:00)", { missingValueCode: "INVALID_LEASE_ARGS" }), flag("repo", "Scope lease to the current repository only"), flag("global", "Scope lease globally across repositories (default)")],
      },
      {
        name: "online", summary: "Return to online mode, revoking leases and overriding quiet window or resting script",
        usage: "owlgate presence online [--repo] [--for <duration> | --until <HH:MM>] [--repo-root <dir>] [--json]", examples: ["owlgate presence online", "owlgate presence online --repo", "owlgate presence online --for 2h"],
        flags: [flag("repo", "Scope online return to the current repository only"), option("for", "<duration>", "Bounded online override duration (e.g. 2h, 8h, 30m)"), option("until", "<HH:MM>", "Wall-clock online override expiry time (e.g. 08:30)")],
      },
      {
        name: "revoke", summary: "Revoke active delegation leases without setting an online override",
        usage: "owlgate presence revoke [--repo] [--repo-root <dir>] [--json]", examples: ["owlgate presence revoke --repo"],
        flags: [flag("repo", "Revoke leases for the current repository only")],
      },
      {
        name: "test-script", summary: "Run the availability script without using cached results",
        usage: "owlgate presence test-script [--script <path>] [--timezone <tz>] [--quiet-window <HH:MM-HH:MM|none>] [--global | --repo-root <dir>] [--json]", examples: ["owlgate presence test-script"],
        flags: [flag("global", "Use personal settings and omit OWLGATE_REPO"), option("script", "<path>", "Script path override"), option("timezone", "<tz>", "IANA timezone override"), option("quiet-window", "<HH:MM-HH:MM|none>", "Override the quiet window or clear it with none")],
      },
    ],
  },
  "decide-review": {
    syntax: "decide-review <case_id>", group: "Delegation & Ops", summary: "Accept or rollback an Oracle delegated L1 decision (`--accept` | `--rollback`)",
    usage: "owlgate decide-review <case_id> (--accept | --rollback [--confirm-manual]) [--json]",
    examples: ["owlgate decide-review dec-1a2b3c4d --accept", "owlgate decide-review dec-1a2b3c4d --rollback"], maxPositionals: 2,
    flags: [flag("accept", "Mark the delegated L1 decision as accepted"), flag("rollback", "Revert attributed decision commits or display manual rollback steps"), flag("confirm-manual", "Confirm completion of manual rollback steps")],
  },
  pause: {
    syntax: "pause", group: "Delegation & Ops", summary: "Pause new Reviewer/Oracle dispatches",
    usage: "owlgate pause [--json]",
    examples: ["owlgate pause"], strictFlags: true, maxPositionals: 1,
  },
  resume: {
    syntax: "resume", group: "Delegation & Ops", summary: "Resume paused dispatches",
    usage: "owlgate resume [--json]",
    examples: ["owlgate resume"], strictFlags: true, maxPositionals: 1,
  },
  "check-push": {
    syntax: "check-push [remote]", group: "Review & Resolve", summary: "pre-push reminder for unreviewed refs (reads pushed refs from stdin)",
    usage: "owlgate check-push [<remote> [<url>]] [--stdin] [--repo-root <dir>] [--json]",
    examples: ["owlgate check-push --stdin"],
    flags: [flag("stdin", "Read pushed ref tuples from stdin (Git pre-push hook protocol)"), REPO_ROOT],
  },
  config: {
    syntax: "config [subcommand]", group: "Plan & Policy", summary: "Inspect or update layered policy (`show` | `set` | `unset` | `promote` | `path`)",
    usage: "owlgate config <show | set | unset | promote | path | rubric-init> [options] [--json]",
    examples: ["owlgate config show", "owlgate config set --scope repo review.max_rounds 4", "owlgate config unset --scope repo review.max_rounds"], defaultSubcommand: "show",
    flags: [REPO_ROOT],
    subcommands: [
      {
        name: "show", summary: "Show merged effective policy or a single global/repo overlay layer",
        usage: "owlgate config show [--scope <effective|global|repo>] [--repo-root <dir>] [--json]", examples: ["owlgate config show", "owlgate config show --scope repo"],
        flags: [option("scope", "<effective|global|repo>", "Layer to inspect (default: effective)")],
      },
      {
        name: "set", summary: "Set a policy key or apply a JSON object patch to repo or global policy",
        usage: "owlgate config set [--scope <global|repo>] [--expect-hash <sha256|absent>] (<key> <value> | --patch '<json>') [--repo-root <dir>] [--json]", examples: ["owlgate config set --scope repo review.max_rounds 4", "owlgate config set --scope global --patch '{\"cross_family\":{\"reviewer\":\"prefer_cross\"}}'"],
        flags: [option("scope", "<global|repo>", "Target policy layer (default: repo)"), option("patch", "<json>", "JSON object patch to merge into target overlay"), EXPECT_HASH, EXPECT_PATH],
      },
      {
        name: "unset", summary: "Remove override key(s) from repo or global policy to inherit lower layers",
        usage: "owlgate config unset --scope <repo|global> [--expect-hash <sha256|absent>] <key...> [--repo-root <dir>] [--json]", examples: ["owlgate config unset --scope repo review.max_rounds"],
        flags: [option("scope", "<repo|global>", "Target policy layer (required: repo or global)"), EXPECT_HASH, EXPECT_PATH],
      },
      {
        name: "promote", summary: "Move repo policy override key(s) up to global policy",
        usage: "owlgate config promote <key...> [--repo-root <dir>] [--expect-repo-hash <sha256>] [--expect-global-hash <sha256|absent>] [--json]", examples: ["owlgate config promote review.max_rounds"],
        flags: [EXPECT_HASH, EXPECT_PATH, option("expect-repo-hash", "<sha256|absent>", "Expected repo policy SHA-256 guard"), option("expect-global-hash", "<sha256|absent>", "Expected global policy SHA-256 guard"), option("expect-repo-path", "<path>", "Expected repo policy path guard")],
      },
      {
        name: "path", summary: "Print the resolved repo or global policy file path",
        usage: "owlgate config path [--scope <repo|global>] [--repo-root <dir>] [--json]", examples: ["owlgate config path", "owlgate config path --scope global"],
        flags: [option("scope", "<repo|global>", "Target policy layer (default: repo)")],
      },
      {
        name: "rubric-init", summary: "Create a starter repository rubric Markdown file under .owlgate/rubrics/",
        usage: "owlgate config rubric-init <slug> [--repo-root <dir>] [--json]", examples: ["owlgate config rubric-init api-compat"],
      },
    ],
  },
  guidance: {
    syntax: "guidance [subcommand]", group: "Setup", summary: "Set up the OwlGate skill and session reminders for agents (`install` | `uninstall` | `on` | `off` | `status`)",
    usage: "owlgate guidance <status | install | uninstall | on | off> [--agent <claude|antigravity|agy|codex|opencode|pi>] [--json]",
    examples: ["owlgate guidance status", "owlgate guidance install"], defaultSubcommand: "status",
    subcommands: [
      {
        name: "status", summary: "Inspect reminder hooks and skill state per agent",
        usage: "owlgate guidance status [--json]", examples: ["owlgate guidance status"],
      },
      {
        name: "install", summary: "Install the OwlGate skill and reminder hooks for detected agents or a specific agent",
        usage: "owlgate guidance install [--agent <claude|antigravity|agy|codex|opencode|pi>] [--json]", examples: ["owlgate guidance install", "owlgate guidance install --agent claude"],
        flags: [AGENT],
      },
      {
        name: "uninstall", summary: "Remove OwlGate reminder hooks and OwlGate-managed skill copies",
        usage: "owlgate guidance uninstall [--agent <claude|antigravity|agy|codex|opencode|pi>] [--json]", examples: ["owlgate guidance uninstall --agent codex"],
        flags: [AGENT],
      },
      {
        name: "on", summary: "Enable user-level workflow reminders",
        usage: "owlgate guidance on [--json]", examples: ["owlgate guidance on"],
      },
      {
        name: "off", summary: "Pause user-level workflow reminders without uninstalling hooks",
        usage: "owlgate guidance off [--json]", examples: ["owlgate guidance off"],
      },
    ],
  },
  badge: {
    syntax: "badge [subcommand]", group: "Delegation & Ops", summary: "Configure Orca worktree live status icon (`status` | `on` | `off` | `style <emoji|minimal|text>` | `set`)",
    usage: "owlgate badge <status | on | off | style <emoji|minimal|text> | set [--enabled <on|off>] [--style <emoji|minimal|text>]> [--json]",
    examples: ["owlgate badge status", "owlgate badge style minimal", "owlgate badge off"], defaultSubcommand: "status",
    subcommands: [
      {
        name: "status", aliases: ["show"], summary: "Show worktree status badge setting and active leases",
        usage: "owlgate badge status [--json]", examples: ["owlgate badge status"],
      },
      {
        name: "on", aliases: ["enable"], summary: "Enable live worktree status badges",
        usage: "owlgate badge on [--json]", examples: ["owlgate badge on"],
      },
      {
        name: "off", aliases: ["disable"], summary: "Disable live worktree status badges and restore active titles",
        usage: "owlgate badge off [--json]", examples: ["owlgate badge off"],
      },
      {
        name: "style", summary: "Switch badge prefix style (`emoji` | `minimal` | `text`)",
        usage: "owlgate badge style <emoji|minimal|text> [--json]", examples: ["owlgate badge style minimal"],
      },
      {
        name: "set", summary: "Update badge enabled state and/or style in one command",
        usage: "owlgate badge set [--enabled <on|off>] [--style <emoji|minimal|text>] [--json]", examples: ["owlgate badge set --enabled on --style minimal"],
        flags: [option("enabled", "<on|off>", "Enable or disable live worktree badges (on | off | true | false)"), option("style", "<emoji|minimal|text>", "Badge prefix style (emoji | minimal | text)")],
      },
    ],
  },
  quotas: {
    syntax: "quotas", group: "Delegation & Ops", summary: "Show live per-agent subscription quotas from Orca (`orca account list --json`)",
    usage: "owlgate quotas [--json]",
    examples: ["owlgate quotas", "owlgate quotas --json"],
  },
  remind: {
    syntax: "remind", group: "Delegation & Ops", stability: "experimental", summary: "Non-blocking agent hook entrypoint for just-in-time Oracle/Reviewer reminders",
    usage: "owlgate remind [--client <claude|codex|agy|opencode|pi>] [--event <session_start|turn_start>] [--json]",
    examples: ["owlgate remind --client claude --event session_start"], failOpenFlags: true,
    flags: [option("client", "<id>", "Calling agent hook client format (default: claude)"), option("event", "<session_start|turn_start>", "Agent lifecycle hook event (default: session_start)")],
  },
  upgrade: {
    syntax: "upgrade", group: "Setup", summary: "Check or upgrade a paired CLI",
    usage: "owlgate upgrade [--check | --apply] [--version <x.y.z>] [--source <auto|github|npm>] [--force] [--json]", maxPositionals: 1,
    examples: ["owlgate upgrade --check", "owlgate upgrade --version 4.1.0", APPLY_UPGRADE],
    flags: [flag("check", "Check only"), flag("apply", "Install latest stable .mjs from stdin. Only --json may accompany --apply"), option("version", "<x.y.z>", "Inspect this version", { missingValueCode: "INVALID_VERSION" }), option("source", "<auto|github|npm>", "Channel to inspect"), flag("force", "Show instructions even on target"), flag("sync-assets", "Removed. Prints instructions")],
  },
  version: {
    syntax: "version", group: "Setup", summary: "Print CLI version and protocolRange",
    usage: "owlgate version [--json]",
    examples: ["owlgate version", "owlgate --version"],
    flags: [flag("version", "Print CLI version and protocolRange")],
  },
};
