export type CliCommandGroup = "Setup" | "Plan & Policy" | "Review & Resolve" | "Delegation & Ops";
export type CliStability = "stable" | "experimental";
export type CliFlagKind = "boolean" | "string" | "int" | "iso";

export interface CliFlagSpec { readonly name: string; readonly kind: CliFlagKind; readonly placeholder?: string; readonly description: string; readonly intRange?: readonly [number, number]; readonly missingValueCode?: string; }
export interface CliSubcommandSpec { readonly name: string; readonly aliases?: readonly string[]; readonly summary: string; readonly usage: string; readonly flags?: readonly CliFlagSpec[]; readonly examples?: readonly string[]; }
export interface CliCommandSpec {
  readonly name: string; readonly syntax: string; readonly group: CliCommandGroup; readonly stability: CliStability;
  readonly summary: string; readonly usage: string; readonly subcommands?: readonly CliSubcommandSpec[];
  readonly defaultSubcommand?: string; readonly requireSubcommand?: boolean; readonly invalidSubcommandCode?: string;
  readonly flags?: readonly CliFlagSpec[]; readonly examples: readonly string[]; readonly maxPositionals?: number;
  readonly mutuallyExclusiveFlags?: readonly (readonly [string, string])[]; readonly strictFlags?: boolean; readonly failOpenFlags?: boolean;
}

const bFlag = (name: string, description: string): CliFlagSpec => ({ name, kind: "boolean", description });
const sFlag = (name: string, placeholder: string, description: string, missingValueCode?: string): CliFlagSpec =>
  ({ name, kind: "string", placeholder, description, ...(missingValueCode ? { missingValueCode } : {}) });
const sub = (name: string, summary: string, usage: string, examples: readonly string[], flags?: readonly CliFlagSpec[], aliases?: readonly string[]): CliSubcommandSpec =>
  ({ name, summary, usage, examples, ...(flags ? { flags } : {}), ...(aliases ? { aliases } : {}) });
const cmd = (
  name: string, syntax: string, group: CliCommandGroup, summary: string, usage: string,
  examples: readonly string[], extra: Partial<Omit<CliCommandSpec, "name" | "syntax" | "group" | "summary" | "usage" | "examples">> = {},
): CliCommandSpec => ({ name, syntax, group, stability: "stable", summary, usage, examples, ...extra });

const F_REPO_ROOT = sFlag("repo-root", "<dir>", "Repository root directory override");
const F_FROM = sFlag("from", "<handle>", "Caller Orca terminal or session handle override");
const F_TIMEOUT = sFlag("timeout", "<minutes>", "Worker timeout override in minutes (positive number)");
const F_FORCE = bFlag("force", "Force a fresh run even when an unchanged pass/approval is cached");
const F_EXPECT_HASH = sFlag("expect-hash", "<sha256|absent>", "Optimistic concurrency hash guard for target policy file");
const F_EXPECT_PATH = sFlag("expect-path", "<path>", "Expected target policy file path guard");

export const GLOBAL_CLI_FLAGS: readonly CliFlagSpec[] = [
  bFlag("json", "Emit machine-readable JSON envelope (`cli-output.schema.json`)"),
  bFlag("help", "Show command or subcommand help (`-h`, `--help`)"),
];
export const CLI_COMMAND_GROUPS: readonly CliCommandGroup[] = ["Setup", "Plan & Policy", "Review & Resolve", "Delegation & Ops"];

export const CLI_COMMAND_SPECS: Readonly<Record<string, CliCommandSpec>> = {
  init: cmd("init", "init", "Setup", "Install the pre-push reminder and report the Project Scope", "owlgate init [--repo-root <dir>] [--json]", ["owlgate init", "owlgate init --json"], { flags: [F_REPO_ROOT] }),
  doctor: cmd("doctor", "doctor", "Setup", "Check Orca version, available models, candidate chains, forge permissions, hooks and the Project Scope (read-only)", "owlgate doctor [--repo-root <dir>] [--json]", ["owlgate doctor", "owlgate doctor --json"], { flags: [F_REPO_ROOT] }),
  review: cmd("review", "review", "Review & Resolve", "Run Reviewer on current HEAD via Orca orchestration (or --skip --reason <text>)", "owlgate review [--base <ref>] [--pr <id>] [--sync-only | --force] [--timeout <minutes>] [--from <handle>] [--repo-root <dir>] [--skip --reason <text>] [--json]", ["owlgate review", "owlgate review --base origin/main", 'owlgate review --skip --reason "Emergency hotfix authorized by owner"'], {
    maxPositionals: 1,
    flags: [sFlag("base", "<ref>", "Explicit comparison base commit or branch"), sFlag("pr", "<number|url>", "Pull request number or URL to resolve base branch"), bFlag("sync-only", "Publish an exact PASS without starting a review"), F_FORCE, F_TIMEOUT, F_FROM, F_REPO_ROOT, bFlag("skip", "Record an authorized manual review skip (requires --reason)"), sFlag("reason", "<text>", "Mandatory justification when running with --skip")],
  }),
  oracle: cmd("oracle", "oracle <plan|decide|arbitrate>", "Plan & Policy", "Run Oracle plan review (`plan`), L1 decision (`decide`), or arbitration (`arbitrate`)", "owlgate oracle <plan <file> | decide <options-file> | arbitrate <case_id>> [--from <handle>] [--timeout <minutes>] [--repo-root <dir>] [--json]", ["owlgate oracle plan /tmp/plan.md", "owlgate oracle decide /tmp/options.yaml", "owlgate oracle arbitrate rev-1a2b3c4d"], {
    requireSubcommand: true, flags: [F_FROM, F_TIMEOUT, F_REPO_ROOT],
    subcommands: [
      sub("plan", "Run bounded assistive Oracle review on a design plan before coding", "owlgate oracle plan <file> [--note <rationale>] [--force] [--from <handle>] [--timeout <minutes>] [--repo-root <dir>] [--json]", ["owlgate oracle plan /tmp/plan.md", 'owlgate oracle plan /tmp/plan.md --note "Accepted sync read"'], [sFlag("note", "<rationale>", "Explain accepted trade-offs when re-running after REVISE"), F_FORCE]),
      sub("decide", "Delegate a reversible L1 architectural choice while presence is resting", "owlgate oracle decide <options-file> [--from <handle>] [--timeout <minutes>] [--repo-root <dir>] [--json]", ["owlgate oracle decide /tmp/options.yaml"]),
      sub("arbitrate", "Escalate open blocking Reviewer findings on a case to Oracle arbitration", "owlgate oracle arbitrate <case_id> [--from <handle>] [--timeout <minutes>] [--repo-root <dir>] [--json]", ["owlgate oracle arbitrate rev-1a2b3c4d"]),
    ],
  }),
  dispute: cmd("dispute", "dispute <case_id> <finding_id>", "Review & Resolve", "Dispute a Reviewer finding and escalate to Oracle arbitration", "owlgate dispute <case_id> <finding_id> --reason <text> [--arbitrate] [--from <handle>] [--repo-root <dir>] [--json]", ['owlgate dispute rev-1a2b3c4d F1 --reason "Validated at adapter boundary"', 'owlgate dispute rev-1a2b3c4d F1 --reason "Per ADR-0006" --arbitrate'], { maxPositionals: 3, flags: [sFlag("reason", "<text>", "Technical explanation for disputing the finding"), bFlag("arbitrate", "Immediately trigger Oracle arbitration after recording the dispute"), F_FROM, F_REPO_ROOT] }),
  policy: cmd("policy", "policy test", "Plan & Policy", "Dry-run policy against the current diff (`policy test [--explain]`)", "owlgate policy test [--event <push|pr_create|pr_merge|manual>] [--stage <review|plan|decide>] [--paths <p1,p2>] [--explain] [--repo-root <dir>] [--json]", ["owlgate policy test --explain", "owlgate policy test --json"], { requireSubcommand: true, subcommands: [sub("test", "Evaluate risk tier, matched rule, Reviewer/Oracle candidates, and rubrics without dispatching", "owlgate policy test [--event <push|pr_create|pr_merge|manual>] [--stage <review|plan|decide>] [--paths <p1,p2>] [--explain] [--repo-root <dir>] [--json]", ["owlgate policy test --explain", "owlgate policy test --event push --paths src/kernel/policy.ts --explain"], [sFlag("event", "<push|pr_create|pr_merge|manual>", "Lifecycle trigger event to simulate (default: manual)"), sFlag("stage", "<review|plan|decide>", "Rubric evaluation stage (default: review)"), sFlag("paths", "<p1,p2>", "Comma-separated file paths to simulate instead of Git diff"), bFlag("explain", "Render human-readable multi-line policy preview with quotas and rubrics"), F_REPO_ROOT])] }),
  why: cmd("why", "why [ref|case_id]", "Plan & Policy", "Explain which policy rule matched and why a model was chosen", "owlgate why [HEAD | <sha> | <case_id>] [--event <push|pr_create|pr_merge|manual>] [--repo-root <dir>] [--json]", ["owlgate why HEAD", "owlgate why rev-1a2b3c4d", "owlgate policy test --json | owlgate why"], { flags: [sFlag("event", "<push|pr_create|pr_merge|manual>", "Event to evaluate when previewing workspace policy"), F_REPO_ROOT] }),
  status: cmd("status", "status", "Delegation & Ops", "List branch review statuses and recent Oracle cases", "owlgate status [--all] [--short | --attention | --compact] [--limit <N|all>] [--include-policy] [--repo-root <dir>] [--json]", ["owlgate status --short", "owlgate status --all --attention", "owlgate status --json"], { flags: [sFlag("limit", "<N|all>", "History depth for --short or --attention (default 100, all reads the entire scope)"), bFlag("short", "Read-only worktree summary without transcript scans"), bFlag("attention", "Show only blocked, human, error or tampered worktrees (implies --short)"), bFlag("all", "Include cases across all repositories in the local ledger"), bFlag("include-policy", "Include effective/global policy and rubric catalog payloads"), bFlag("compact", "Omit top-level reviewers/oracles arrays and compact inactive pipelines"), F_REPO_ROOT] }),
  report: cmd("report", "report", "Delegation & Ops", "Generate morning/period or 30-day project quality summary (`--since <iso>` | `--days <n>`, `--project`, `--repo-root <dir>`, `--usage`)", "owlgate report [--since <iso> | --days <n>] [--project] [--repo-root <dir>] [--usage] [--json]", ["owlgate report", "owlgate report --days 7 --project", "owlgate report --since 2026-01-15T00:00:00Z --usage"], { strictFlags: true, maxPositionals: 1, mutuallyExclusiveFlags: [["since", "days"]], flags: [{ name: "since", kind: "iso", placeholder: "<iso>", description: "ISO-8601 cutoff timestamp (e.g. 2026-01-15T00:00:00Z)", missingValueCode: "INVALID_SINCE" }, { name: "days", kind: "int", placeholder: "<n>", description: "Lookback window in days (integer 1..3650)", intRange: [1, 3650], missingValueCode: "INVALID_DAYS" }, bFlag("project", "Scope report to the current Git project (defaults to 30 days)"), sFlag("repo-root", "<dir>", "Repository root directory override", "INVALID_REPO_ROOT"), bFlag("usage", "Estimate whole-session token usage from local agent transcripts")] }),
  presence: cmd("presence", "presence [subcommand]", "Delegation & Ops", "Inspect delegation status, grant/revoke TTL leases, or test custom script (`status` | `resting` | `online` | `test-script`)", "owlgate presence [status | resting [--for <dur> | --until <HH:MM>] [--repo | --global] [--max-decisions <n>] | online [--repo] | revoke [--repo] | test-script [--script <path>]] [--repo-root <dir>] [--json]", ["owlgate presence status", "owlgate presence resting --for 4h --repo", "owlgate presence online"], {
    defaultSubcommand: "status", invalidSubcommandCode: "INVALID_PRESENCE", maxPositionals: 2, flags: [F_REPO_ROOT],
    subcommands: [
      sub("status", "Show current presence state, active lease, and delegation route", "owlgate presence status [--repo-root <dir>] [--json]", ["owlgate presence status"], undefined, ["show"]),
      sub("resting", "Grant a TTL-bounded L1 Oracle delegation lease", "owlgate presence resting [--for <duration> | --until <HH:MM>] [--repo | --global] [--max-decisions <n>] [--repo-root <dir>] [--json]", ["owlgate presence resting --for 4h --repo", "owlgate presence resting --until 09:00 --global --max-decisions 3"], [sFlag("for", "<duration>", "Lease duration (e.g. 2h, 8h, 30m)"), sFlag("until", "<HH:MM>", "Wall-clock expiry time in configured timezone (e.g. 09:00)"), bFlag("repo", "Scope lease to the current repository only"), bFlag("global", "Scope lease globally across repositories (default)"), sFlag("max-decisions", "<n>", "Maximum delegated L1 decisions permitted under this lease")]),
      sub("online", "Return to online mode, revoking leases and overriding quiet window or resting script", "owlgate presence online [--repo] [--for <duration> | --until <HH:MM>] [--repo-root <dir>] [--json]", ["owlgate presence online", "owlgate presence online --repo", "owlgate presence online --for 2h"], [bFlag("repo", "Scope online return to the current repository only"), sFlag("for", "<duration>", "Bounded online override duration (e.g. 2h, 8h, 30m)"), sFlag("until", "<HH:MM>", "Wall-clock online override expiry time (e.g. 08:30)")]),
      sub("revoke", "Revoke active delegation leases without setting an online override", "owlgate presence revoke [--repo] [--repo-root <dir>] [--json]", ["owlgate presence revoke --repo"], [bFlag("repo", "Revoke leases for the current repository only")]),
      sub("test-script", "Execute custom delegation availability probe script bypassing cache", "owlgate presence test-script [--script <path>] [--timezone <tz>] [--quiet-window <HH:MM-HH:MM|none>] [--repo-root <dir>] [--json]", ["owlgate presence test-script"], [sFlag("script", "<path>", "Probe script path override"), sFlag("timezone", "<tz>", "IANA timezone override for script probe"), sFlag("quiet-window", "<HH:MM-HH:MM|none>", "Quiet window override for script probe (or none to clear)")]),
    ],
  }),
  "decide-review": cmd("decide-review", "decide-review <case_id>", "Delegation & Ops", "Accept or rollback an Oracle delegated L1 decision (`--accept` | `--rollback`)", "owlgate decide-review <case_id> (--accept | --rollback [--confirm-manual]) [--json]", ["owlgate decide-review dec-1a2b3c4d --accept", "owlgate decide-review dec-1a2b3c4d --rollback"], { maxPositionals: 2, flags: [bFlag("accept", "Mark the delegated L1 decision as accepted"), bFlag("rollback", "Revert attributed decision commits or display manual rollback steps"), bFlag("confirm-manual", "Confirm completion of manual rollback steps")] }),
  pause: cmd("pause", "pause", "Delegation & Ops", "Pause new Reviewer/Oracle dispatches", "owlgate pause [--json]", ["owlgate pause"], { strictFlags: true, maxPositionals: 1 }),
  resume: cmd("resume", "resume", "Delegation & Ops", "Resume paused dispatches", "owlgate resume [--json]", ["owlgate resume"], { strictFlags: true, maxPositionals: 1 }),
  "check-push": cmd("check-push", "check-push [remote]", "Review & Resolve", "pre-push reminder for unreviewed refs (reads pushed refs from stdin)", "owlgate check-push [<remote> [<url>]] [--stdin] [--repo-root <dir>] [--json]", ["owlgate check-push --stdin"], { flags: [bFlag("stdin", "Read pushed ref tuples from stdin (Git pre-push hook protocol)"), F_REPO_ROOT] }),
  config: cmd("config", "config [subcommand]", "Plan & Policy", "Inspect or update layered policy (`show` | `set` | `unset` | `promote` | `path`)", "owlgate config <show | set | unset | promote | path | rubric-init> [options] [--json]", ["owlgate config show", "owlgate config set --scope repo review.max_rounds 4", "owlgate config unset --scope repo review.max_rounds"], {
    defaultSubcommand: "show", flags: [F_REPO_ROOT],
    subcommands: [
      sub("show", "Show merged effective policy or a single global/repo overlay layer", "owlgate config show [--scope <effective|global|repo>] [--repo-root <dir>] [--json]", ["owlgate config show", "owlgate config show --scope repo"], [sFlag("scope", "<effective|global|repo>", "Layer to inspect (default: effective)")]),
      sub("set", "Set a policy key or apply a JSON object patch to repo or global policy", "owlgate config set [--scope <global|repo>] [--expect-hash <sha256|absent>] (<key> <value> | --patch '<json>') [--repo-root <dir>] [--json]", ["owlgate config set --scope repo review.max_rounds 4", 'owlgate config set --scope global --patch \'{"cross_family":{"reviewer":"prefer_cross"}}\''], [sFlag("scope", "<global|repo>", "Target policy layer (default: repo)"), sFlag("patch", "<json>", "JSON object patch to merge into target overlay"), F_EXPECT_HASH, F_EXPECT_PATH]),
      sub("unset", "Remove override key(s) from repo or global policy to inherit lower layers", "owlgate config unset --scope <repo|global> [--expect-hash <sha256|absent>] <key...> [--repo-root <dir>] [--json]", ["owlgate config unset --scope repo review.max_rounds"], [sFlag("scope", "<repo|global>", "Target policy layer (required: repo or global)"), F_EXPECT_HASH, F_EXPECT_PATH]),
      sub("promote", "Move repo policy override key(s) up to global policy", "owlgate config promote <key...> [--repo-root <dir>] [--expect-repo-hash <sha256>] [--expect-global-hash <sha256|absent>] [--json]", ["owlgate config promote review.max_rounds"], [F_EXPECT_HASH, F_EXPECT_PATH, sFlag("expect-repo-hash", "<sha256|absent>", "Expected repo policy SHA-256 guard"), sFlag("expect-global-hash", "<sha256|absent>", "Expected global policy SHA-256 guard"), sFlag("expect-repo-path", "<path>", "Expected repo policy path guard")]),
      sub("path", "Print the resolved repo or global policy file path", "owlgate config path [--scope <repo|global>] [--repo-root <dir>] [--json]", ["owlgate config path", "owlgate config path --scope global"], [sFlag("scope", "<repo|global>", "Target policy layer (default: repo)")]),
      sub("rubric-init", "Create a starter repository rubric Markdown file under .owlgate/rubrics/", "owlgate config rubric-init <slug> [--repo-root <dir>] [--json]", ["owlgate config rubric-init api-compat"]),
    ],
  }),
  guidance: cmd("guidance", "guidance [subcommand]", "Setup", "Set up the OwlGate skill and session reminders for agents (`install` | `uninstall` | `on` | `off` | `status`)", "owlgate guidance <status | install | uninstall | on | off> [--agent <claude|antigravity|agy|codex|opencode|pi>] [--json]", ["owlgate guidance status", "owlgate guidance install"], {
    defaultSubcommand: "status",
    subcommands: [
      sub("status", "Inspect reminder hooks and skill state per agent", "owlgate guidance status [--json]", ["owlgate guidance status"]),
      sub("install", "Install the OwlGate skill and reminder hooks for detected agents or a specific agent", "owlgate guidance install [--agent <claude|antigravity|agy|codex|opencode|pi>] [--json]", ["owlgate guidance install", "owlgate guidance install --agent claude"], [sFlag("agent", "<id>", "Target agent client (claude, antigravity/agy, codex, opencode, pi)")]),
      sub("uninstall", "Remove OwlGate reminder hooks and OwlGate-managed skill copies", "owlgate guidance uninstall [--agent <claude|antigravity|agy|codex|opencode|pi>] [--json]", ["owlgate guidance uninstall --agent codex"], [sFlag("agent", "<id>", "Target agent client (claude, antigravity/agy, codex, opencode, pi)")]),
      sub("on", "Enable user-level workflow reminders", "owlgate guidance on [--json]", ["owlgate guidance on"]),
      sub("off", "Pause user-level workflow reminders without uninstalling hooks", "owlgate guidance off [--json]", ["owlgate guidance off"]),
    ],
  }),
  badge: cmd("badge", "badge [subcommand]", "Delegation & Ops", "Configure Orca worktree live status icon (`status` | `on` | `off` | `style <emoji|minimal|text>` | `set`)", "owlgate badge <status | on | off | style <emoji|minimal|text> | set [--enabled <on|off>] [--style <emoji|minimal|text>]> [--json]", ["owlgate badge status", "owlgate badge style minimal", "owlgate badge off"], { defaultSubcommand: "status", subcommands: [sub("status", "Show worktree status badge setting and active leases", "owlgate badge status [--json]", ["owlgate badge status"], undefined, ["show"]), sub("on", "Enable live worktree status badges", "owlgate badge on [--json]", ["owlgate badge on"], undefined, ["enable"]), sub("off", "Disable live worktree status badges and restore active titles", "owlgate badge off [--json]", ["owlgate badge off"], undefined, ["disable"]), sub("style", "Switch badge prefix style (`emoji` | `minimal` | `text`)", "owlgate badge style <emoji|minimal|text> [--json]", ["owlgate badge style minimal"]), sub("set", "Update badge enabled state and/or style in one command", "owlgate badge set [--enabled <on|off>] [--style <emoji|minimal|text>] [--json]", ["owlgate badge set --enabled on --style minimal"], [sFlag("enabled", "<on|off>", "Enable or disable live worktree badges (on | off | true | false)"), sFlag("style", "<emoji|minimal|text>", "Badge prefix style (emoji | minimal | text)")])] }),
  quotas: cmd("quotas", "quotas", "Delegation & Ops", "Show live per-agent subscription quotas from Orca (`orca account list --json`)", "owlgate quotas [--json]", ["owlgate quotas", "owlgate quotas --json"]),
  remind: cmd("remind", "remind", "Delegation & Ops", "Non-blocking agent hook entrypoint for just-in-time Oracle/Reviewer reminders", "owlgate remind [--client <claude|codex|agy|opencode|pi>] [--event <session_start|turn_start>] [--json]", ["owlgate remind --client claude --event session_start"], { stability: "experimental", failOpenFlags: true, flags: [sFlag("client", "<id>", "Calling agent hook client format (default: claude)"), sFlag("event", "<session_start|turn_start>", "Agent lifecycle hook event (default: session_start)")] }),
  upgrade: cmd("upgrade", "upgrade", "Setup", "Check latest OwlGate CLI version and print manual upgrade instructions (`--check`, `--version`)", "owlgate upgrade [--check] [--version <x.y.z>] [--source <auto|github|npm>] [--force] [--json]", ["owlgate upgrade --check", "owlgate upgrade --version 4.1.0"], { flags: [bFlag("check", "Check for updates and print manual upgrade instructions"), sFlag("version", "<x.y.z>", "Target SemVer version to inspect instead of latest release"), sFlag("source", "<auto|github|npm>", "Install channel override (auto | github | npm)"), bFlag("force", "Show manual upgrade instructions even when already on target version"), bFlag("sync-assets", "Deprecated removed flag (prints manual upgrade instructions)")] }),
  version: cmd("version", "version", "Setup", "Print CLI version and protocolRange", "owlgate version [--json]", ["owlgate version", "owlgate --version"], { flags: [bFlag("version", "Print CLI version and protocolRange")] }),
};

const COMMAND_CONCEPT_ALIASES: Readonly<Record<string, string>> = { delegation: "presence", lease: "presence", leases: "presence" };

function buildFlagTables() {
  const alwaysBool = new Set<string>(GLOBAL_CLI_FLAGS.map((f) => f.name)), valueFlags = new Set<string>(), perCmdBool = new Map<string, ReadonlySet<string>>();
  for (const [name, spec] of Object.entries(CLI_COMMAND_SPECS)) {
    const cmdBools = new Set<string>(GLOBAL_CLI_FLAGS.map((f) => f.name));
    for (const f of [...(spec.flags ?? []), ...(spec.subcommands?.flatMap((s) => s.flags ?? []) ?? [])]) {
      if (f.kind === "boolean") { cmdBools.add(f.name); if (f.name !== "version") alwaysBool.add(f.name); }
      else if (f.name !== "version") valueFlags.add(f.name);
    }
    perCmdBool.set(name, cmdBools);
  }
  return { alwaysBool, valueFlags, perCmdBool };
}

const { alwaysBool: ALWAYS_BOOLEAN_FLAGS, valueFlags: KNOWN_VALUE_FLAGS, perCmdBool: COMMAND_BOOLEAN_FLAGS } = buildFlagTables();
const DEFAULT_BOOLEAN_FLAGS: ReadonlySet<string> = new Set([...ALWAYS_BOOLEAN_FLAGS, "version"]);
export const sanitizeCliInline = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
export const parseBooleanLiteralToken = (raw: string | undefined): "true" | "false" | undefined =>
  raw === undefined ? undefined : raw.toLowerCase() === "true" ? "true" : raw.toLowerCase() === "false" ? "false" : undefined;

export function detectCliCommand(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    if (t === "-h" || t === "--help" || t === "--json") continue;
    if (!t.startsWith("--")) return t;
    if (t.includes("=")) continue;
    const k = t.slice(2);
    if (k === "version" || ALWAYS_BOOLEAN_FLAGS.has(k)) { if (k !== "json" && k !== "help" && parseBooleanLiteralToken(argv[i + 1]) !== undefined) i += 1; continue; }
    if (KNOWN_VALUE_FLAGS.has(k) && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) i += 1;
  }
  return undefined;
}
export const getCommandBooleanFlags = (commandName: string | undefined): ReadonlySet<string> =>
  !commandName ? DEFAULT_BOOLEAN_FLAGS : (COMMAND_BOOLEAN_FLAGS.get(commandName) ?? ALWAYS_BOOLEAN_FLAGS);
export function getCommandKnownFlags(commandName: string, subcommandName?: string): readonly string[] {
  const spec = CLI_COMMAND_SPECS[commandName];
  if (!spec) return GLOBAL_CLI_FLAGS.map((f) => f.name);
  const matchedSub = subcommandName ? spec.subcommands?.find((s) => s.name === subcommandName || s.aliases?.includes(subcommandName)) : undefined;
  const list = subcommandName && matchedSub ? [...GLOBAL_CLI_FLAGS, ...(spec.flags ?? []), ...(matchedSub.flags ?? [])] : [...GLOBAL_CLI_FLAGS, ...(spec.flags ?? []), ...(spec.subcommands?.flatMap((s) => s.flags ?? []) ?? [])];
  return [...new Set(list.map((f) => f.name))];
}
export function damerauLevenshtein(a: string, b: string): number {
  const la = a.length, lb = b.length;
  if (!la || !lb) return la || lb;
  const dp: number[][] = Array.from({ length: la + 1 }, () => Array<number>(lb + 1).fill(0));
  for (let i = 0; i <= la; i++) dp[i]![0] = i;
  for (let j = 0; j <= lb; j++) dp[0]![j] = j;
  for (let i = 1; i <= la; i++) for (let j = 1; j <= lb; j++) {
    let best = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, dp[i - 2]![j - 2]! + 1);
    dp[i]![j] = best;
  }
  return dp[la]![lb]!;
}
export function findNearMiss(input: string, candidates: readonly string[]): string | undefined {
  const norm = input.trim().toLowerCase();
  if (!norm) return undefined;
  let best: string | undefined, bestDist = Number.POSITIVE_INFINITY;
  for (const cand of candidates) {
    const cNorm = cand.toLowerCase(), maxDist = Math.max(norm.length, cNorm.length) >= 5 ? 2 : 1;
    if (Math.abs(norm.length - cNorm.length) > maxDist) continue;
    const d = damerauLevenshtein(norm, cNorm);
    if (d > 0 && d <= maxDist && d < bestDist) { best = cand; bestDist = d; }
  }
  return best;
}
export const suggestCommand = (raw: string): string | undefined => {
  const norm = raw.trim().toLowerCase();
  return !norm ? undefined : Object.hasOwn(COMMAND_CONCEPT_ALIASES, norm) ? COMMAND_CONCEPT_ALIASES[norm] : findNearMiss(norm, [...Object.keys(CLI_COMMAND_SPECS), "help"]);
};

export interface CliValidationError { readonly ok: false; readonly command: string; readonly code: string; readonly message: string; readonly exitCode: number; readonly nextCommand: string; }
export type CliInvocationValidation = { readonly ok: true; readonly warnings: readonly string[] } | CliValidationError;
interface RawFlagToken { readonly name: string; readonly rawValue: string | true; }

function collectRawFlagTokens(argv: readonly string[], boolFlags: ReadonlySet<string>): readonly RawFlagToken[] {
  const out: RawFlagToken[] = [];
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    if (t === "--json") { out.push({ name: "json", rawValue: true }); continue; }
    if (!t.startsWith("--")) continue;
    const eq = t.indexOf("=");
    if (eq !== -1) {
      const k = t.slice(2, eq), v = t.slice(eq + 1);
      out.push({ name: k, rawValue: k !== "json" && k !== "help" && boolFlags.has(k) ? (parseBooleanLiteralToken(v) ?? v) : v });
      continue;
    }
    const k = t.slice(2), next = argv[i + 1];
    if (boolFlags.has(k)) {
      const lit = k !== "json" && k !== "help" ? parseBooleanLiteralToken(next) : undefined;
      if (lit !== undefined) { out.push({ name: k, rawValue: lit }); i += 1; }
      else out.push({ name: k, rawValue: true });
    } else if (next !== undefined && !next.startsWith("--")) { out.push({ name: k, rawValue: next }); i += 1; }
    else out.push({ name: k, rawValue: true });
  }
  return out;
}

export function validateCliInvocation(commandName: string, argv: readonly string[], positionals: readonly string[]): CliInvocationValidation {
  const spec = Object.hasOwn(CLI_COMMAND_SPECS, commandName) ? CLI_COMMAND_SPECS[commandName] : undefined;
  if (!spec) return { ok: true, warnings: [] };
  const err = (code: string, message: string, nextCommand: string): CliValidationError =>
    ({ ok: false, command: commandName, code, message, exitCode: 2, nextCommand });

  let subSpec: CliSubcommandSpec | undefined;
  if (spec.subcommands) {
    const rawSub = positionals[1], effectiveSub = rawSub !== undefined ? rawSub.trim().toLowerCase() : spec.defaultSubcommand;
    subSpec = effectiveSub ? spec.subcommands.find((s) => s.name === effectiveSub || s.aliases?.includes(effectiveSub)) : undefined;
    if (!subSpec) {
      const validNames = spec.subcommands.map((s) => s.name), near = effectiveSub ? findNearMiss(effectiveSub, validNames) : undefined;
      const label = sanitizeCliInline(rawSub ?? effectiveSub ?? "");
      const msg = !label ? `Unsupported ${commandName} subcommand "". Expected: ${validNames.join(" | ")}. Usage: ${spec.usage}`
        : `Unknown ${commandName} subcommand "${label}".${near ? ` Did you mean "${near}"?` : ""} Expected: ${validNames.join(" | ")}. Usage: ${spec.usage}`;
      return err(spec.invalidSubcommandCode ?? "INVALID_SUBCOMMAND", msg, near ? `owlgate ${commandName} ${near} --help` : `owlgate ${commandName} --help`);
    }
  }

  const activeFlags = new Map<string, CliFlagSpec>();
  for (const f of [...GLOBAL_CLI_FLAGS, ...(spec.flags ?? []), ...(subSpec?.flags ?? [])]) activeFlags.set(f.name, f);
  const allCmdFlags = new Set<string>(getCommandKnownFlags(commandName)), rawTokens = collectRawFlagTokens(argv, getCommandBooleanFlags(commandName));
  const helpCmd = subSpec ? `owlgate ${commandName} ${subSpec.name} --help` : `owlgate ${commandName} --help`, usage = subSpec?.usage ?? spec.usage;
  const warnings: string[] = [], addWarn = (w: string) => { if (!warnings.includes(w)) warnings.push(w); };

  for (const tok of rawTokens) {
    if (tok.name === "json" || tok.name === "help" || activeFlags.has(tok.name)) continue;
    const clean = sanitizeCliInline(tok.name);
    if (spec.failOpenFlags) { addWarn(`Ignored unknown flag "--${clean}".`); continue; }
    const near = allCmdFlags.has(tok.name) ? undefined : findNearMiss(tok.name, [...activeFlags.keys()]);
    if (near) return err("INVALID_ARGUMENT", `Unknown flag "--${clean}". Did you mean "--${near}"? Usage: ${usage}`, helpCmd);
    if (spec.strictFlags) return err("INVALID_ARGUMENT", `Unexpected argument "--${clean}". Usage: ${usage}`, helpCmd);
    addWarn(allCmdFlags.has(tok.name) ? `Ignored flag "--${clean}" (not used by \`owlgate ${commandName}${subSpec ? ` ${subSpec.name}` : ""}\`).` : `Ignored unknown flag "--${clean}".`);
  }

  if (spec.maxPositionals !== undefined && positionals.length > spec.maxPositionals) {
    return err("INVALID_ARGUMENT", `Unexpected argument "${sanitizeCliInline(positionals[spec.maxPositionals]!)}". Usage: ${usage}`, helpCmd);
  }

  const byName = new Map<string, RawFlagToken[]>();
  for (const tok of rawTokens) { const list = byName.get(tok.name) ?? []; list.push(tok); byName.set(tok.name, list); }
  for (const [a, b] of spec.mutuallyExclusiveFlags ?? []) {
    if (byName.has(a) && byName.has(b)) return err("INVALID_ARGUMENT", `Cannot combine --${a} and --${b}. Usage: ${usage}`, helpCmd);
  }

  for (const [name, occ] of byName) {
    if (name === "json" || name === "help") {
      const valued = occ.find((o) => typeof o.rawValue === "string");
      if (valued && typeof valued.rawValue === "string") {
        return err("INVALID_ARGUMENT", `Unexpected value for global flag "--${name}=${sanitizeCliInline(valued.rawValue)}". Usage: ${usage}`, helpCmd);
      }
      continue;
    }
    const fSpec = activeFlags.get(name);
    if (!fSpec) continue;
    if (fSpec.kind === "boolean") {
      if (spec.strictFlags && occ.length > 1) return err("INVALID_ARGUMENT", `Expected at most one --${name} flag. Usage: ${usage}`, helpCmd);
      const bad = occ.find((o) => typeof o.rawValue === "string" && (spec.strictFlags || (o.rawValue !== "true" && o.rawValue !== "false")));
      if (bad && typeof bad.rawValue === "string") return err("INVALID_ARGUMENT", `Unexpected value for boolean flag "--${name}=${sanitizeCliInline(bad.rawValue)}". Usage: ${usage}`, helpCmd);
      continue;
    }
    if (!fSpec.missingValueCode) continue;
    const first = occ[0]!;
    if (occ.length > 1 || typeof first.rawValue !== "string" || !first.rawValue.trim()) return err(fSpec.missingValueCode, `Expected one --${name} value. Usage: ${usage}`, helpCmd);
    const val = first.rawValue.trim();
    if (fSpec.kind === "iso" && Number.isNaN(Date.parse(val))) return err(fSpec.missingValueCode, `Invalid --${name} ISO timestamp: "${sanitizeCliInline(first.rawValue)}". Expected ISO-8601 format, e.g. 2026-01-15 or 2026-01-15T00:00:00Z.`, helpCmd);
    if (fSpec.kind === "int" && fSpec.intRange && (!/^[1-9]\d*$/.test(val) || Number(val) < fSpec.intRange[0] || Number(val) > fSpec.intRange[1])) {
      return err(fSpec.missingValueCode, `Expected one integer --${name} between ${fSpec.intRange[0]} and ${fSpec.intRange[1]}. Usage: ${usage}`, helpCmd);
    }
  }
  return { ok: true, warnings };
}

const formatFlagRow = (f: CliFlagSpec): string =>
  `  ${(f.name === "help" ? "-h, --help" : `--${f.name}${f.placeholder ? ` ${f.placeholder}` : ""}`).padEnd(32)} ${f.description}`;

export function resolveHelpTargets(argv: readonly string[]): { readonly command?: string; readonly subcommand?: string } {
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    if (t === "-h" || t === "--help" || t === "--json") continue;
    if (!t.startsWith("--")) { pos.push(t); continue; }
    if (!t.includes("=") && !ALWAYS_BOOLEAN_FLAGS.has(t.slice(2)) && KNOWN_VALUE_FLAGS.has(t.slice(2)) && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("-")) i += 1;
  }
  const filtered = pos[0] === "help" ? pos.slice(1) : pos, targetCmd = filtered.find((t) => Object.hasOwn(CLI_COMMAND_SPECS, t));
  if (!targetCmd) return {};
  const rawSub = filtered[filtered.indexOf(targetCmd) + 1]?.trim().toLowerCase();
  const matchedSub = rawSub ? CLI_COMMAND_SPECS[targetCmd]?.subcommands?.find((s) => s.name === rawSub || s.aliases?.includes(rawSub))?.name : undefined;
  return { command: targetCmd, ...(matchedSub ? { subcommand: matchedSub } : {}) };
}

export function renderCliHelpText(version: string, commandName?: string, subcommandName?: string): string {
  if (!commandName || !Object.hasOwn(CLI_COMMAND_SPECS, commandName)) {
    const lines = [`OwlGate CLI v${version} — Oracle + Reviewer policy gate for Orca`, "", "Usage:", "  owlgate <command> [subcommand] [flags]", "", "Start here:", "  owlgate status --attention --all   Find worktrees that need action", "  owlgate why <case_id>             Inspect one recorded decision", "  owlgate review                    Review the current commit"];
    for (const group of CLI_COMMAND_GROUPS) {
      const items = Object.values(CLI_COMMAND_SPECS).filter((s) => s.group === group);
      if (items.length) lines.push("", `${group}:`, ...items.map((i) => `  ${i.syntax.padEnd(32)} ${i.summary}${i.stability === "experimental" ? " [experimental]" : ""}`));
    }
    return `${[...lines, "", "Global flags:", ...GLOBAL_CLI_FLAGS.map(formatFlagRow), "", "Run `owlgate <command> --help` or `owlgate <command> <subcommand> --help` for flags and examples."].join("\n")}\n`;
  }
  const spec = CLI_COMMAND_SPECS[commandName]!, normSub = subcommandName?.trim().toLowerCase();
  const matchedSub = normSub ? spec.subcommands?.find((s) => s.name === normSub || s.aliases?.includes(normSub)) : undefined;
  if (matchedSub) {
    const flags = [...(matchedSub.flags ?? []), ...(spec.flags ?? []), ...GLOBAL_CLI_FLAGS], exs = matchedSub.examples ?? spec.examples;
    return `${[`owlgate ${spec.name} ${matchedSub.name} — ${matchedSub.summary}`, "", "Usage:", `  ${matchedSub.usage}`, "", "Flags:", ...flags.map(formatFlagRow), ...(exs.length ? ["", "Examples:", ...exs.map((e) => `  ${e}`)] : [])].join("\n")}\n`;
  }
  const flags = [...(spec.flags ?? []), ...GLOBAL_CLI_FLAGS];
  return `${[`owlgate ${spec.name} — ${spec.summary}${spec.stability === "experimental" ? " [experimental]" : ""}`, "", "Usage:", `  ${spec.usage}`, ...(spec.subcommands?.length ? ["", "Subcommands:", ...spec.subcommands.map((s) => `  ${s.name.padEnd(20)} ${s.summary}${s.aliases?.length ? ` (alias: ${s.aliases.join(", ")})` : ""}`)] : []), "", "Flags:", ...flags.map(formatFlagRow), ...(spec.examples.length ? ["", "Examples:", ...spec.examples.map((e) => `  ${e}`)] : [])].join("\n")}\n`;
}
