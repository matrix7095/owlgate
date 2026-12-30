import type { OwlGatePolicy } from "../../../contracts/index.js";
import { loadGlobalPolicy, loadPolicy } from "../../../adapters/fs/policy.js";
import { isUnbornHead } from "../../../adapters/git/index.js";
import { globalProbeOptions, runDelegationScriptProbe } from "../../../adapters/probe/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { DEFAULT_DELEGATION_TIMEZONE, parseQuietWindowRange, resolveDelegationConfig } from "../../../kernel/delegation.js";
import { grantBoundedDelegationLease, returnOnlineDelegation, revokeBoundedDelegationLeases } from "../../../usecases/delegation/lease.js";
import { delegationScope, type DelegationScope } from "../../../usecases/delegation/scope.js";
import { readForwardedDelegation, syncAndResolveDelegation, type DelegationStatusView } from "../../../usecases/delegation/state.js";
import { describeRepo, repoSlugOf, tryResolveRepoRoot } from "../../../usecases/repo.js";
import { readLedger } from "../../../usecases/status/ledger.js";
import { boolFlag, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { errorOutput, okOutput, type CommandResult } from "../output.js";

/** `owlgate presence`: whether the owner is away, and for how long Oracle decides for them. */
interface Presence extends DelegationScope {
  readonly flags: ParsedArgs["flags"]; readonly env: { readonly env?: NodeJS.ProcessEnv };
  readonly policy: OwlGatePolicy | null; readonly globalPolicy: OwlGatePolicy | null; readonly policyError: string | null; readonly globalPolicyError: string | null;
}
type Handler = (p: Presence, store: SqliteV1Store) => Promise<CommandResult> | CommandResult;

const refused = (code: string, message: string, next = "owlgate presence --help"): CommandResult => errorOutput("presence", code, message, 2, next);
const shown = (data: Record<string, unknown>, plainText: string): CommandResult => ({ ...okOutput("presence", data), plainText });

const HANDLERS: Readonly<Record<string, Handler>> = { status: showStatus, show: showStatus, online: goOnline, revoke, delegate };

export async function handleV1Presence(args: ParsedArgs, ctx: CliRuntimeContext): Promise<CommandResult> {
  const sub = args.positionals[1]?.trim().toLowerCase() || "status", handler = Object.hasOwn(HANDLERS, sub) ? HANDLERS[sub] : undefined;
  if (sub === "test-script" && boolFlag(args.flags, "global")) {
    if (args.flags.has("repo-root")) return refused("INVALID_ARGUMENT", "Cannot combine --global and --repo-root.", "owlgate presence test-script --help");
    const env = ctx.env ? { env: ctx.env } : {}, own = loadGlobalPolicy(env);
    return testScript({ flags: args.flags, env, slug: null, policy: own.ok ? own.policy : null });
  }
  const presence = readPresence(args, ctx, handler === showStatus);
  if ("exitCode" in presence) return presence;
  if (sub === "test-script") return testScript(presence);
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
  try {
    return handler ? await handler(presence, store)
      : refused("INVALID_PRESENCE", "Usage: owlgate presence [status|online|revoke|delegate [--for 8h|--until HH:MM] [--repo|--global]|test-script]", "owlgate presence status");
  } finally { store.close(); }
}

function readPresence({ flags }: ParsedArgs, ctx: CliRuntimeContext, status: boolean): Presence | CommandResult {
  const cwd = stringFlag(flags, "repo-root") ?? ctx.cwd, env = ctx.env ? { env: ctx.env } : {}, root = tryResolveRepoRoot(cwd);
  const own = loadPolicy(cwd, { ...env, repoPolicyOverride: null }), here = root.ok ? loadPolicy(root.repoRoot, env) : own;
  const [policy, policyError] = here.ok ? [here.policy, null] : [null, here.error];
  const [globalPolicy, globalPolicyError] = own.ok ? [own.policy, null] : [null, own.error];
  if (status && root.ok && isUnbornHead(root.repoRoot)) {
    // A known slug without a verified key blocks even global leases and availability scripts.
    const slug = repoSlugOf(root.repoRoot);
    const state = readLedger(ctx, store => readForwardedDelegation(store, policy, null, slug));
    const reason = "The current branch has no commits, so OwlGate cannot verify delegation for this repository.";
    return formatStatus({ ...state, reason: state.route === "paused" ? `${reason} ${state.reason}` : reason });
  }
  const place = root.ok ? describeRepo(root.repoRoot) : null;
  return { flags, env, ...delegationScope(place?.repoRoot, place?.repo ?? null), policy, globalPolicy, policyError, globalPolicyError };
}

async function testScript({ flags, env, slug: repo, policy }: Pick<Presence, "flags" | "env" | "slug" | "policy">): Promise<CommandResult> {
  const cfg = resolveDelegationConfig(policy), script = stringFlag(flags, "script")?.trim() || cfg.script;
  if (!script) return refused("NO_SCRIPT_CONFIGURED", "No delegation.script configured (pass `--script <path>` or set `delegation.script` in global policy).", "owlgate config show");
  const timezone = stringFlag(flags, "timezone")?.trim() || cfg.quiet_window?.timezone || DEFAULT_DELEGATION_TIMEZONE, help = "owlgate presence test-script --help";
  let quietWindow = cfg.quiet_window;
  if (flags.has("quiet-window")) {
    const raw = stringFlag(flags, "quiet-window")?.trim() ?? "", isOff = /^(none|off)$/i.test(raw), range = isOff ? null : parseQuietWindowRange(raw);
    if (!raw) return refused("INVALID_QUIET_WINDOW", "Expected a quiet window value (HH:MM-HH:MM or none) after --quiet-window.", help);
    if (!isOff && !range) return refused("INVALID_QUIET_WINDOW", `Invalid --quiet-window "${raw}" (expected HH:MM-HH:MM with distinct start/end, or none).`, help);
    quietWindow = range && { ...range, timezone };
  }
  const isGlobal = boolFlag(flags, "global"), options = isGlobal ? globalProbeOptions(env.env) : { repo, bypassCache: true, ...env };
  const probe = await runDelegationScriptProbe({ script, timezone, quietWindow, ...options }), took = `${probe.durationMs ?? 0}ms`;
  const text = probe.ok ? `OK (${took}): state=${probe.state}${probe.reason ? ` (${probe.reason})` : ""}\n` : `FAIL (${took}): ${probe.error ?? "unknown error"}\n`;
  return { ...shown({ script, ...probe, ...(isGlobal ? { scope: "global" } : {}) }, text), exitCode: probe.ok ? 0 : 1 };
}

async function showStatus({ policy, repo, slug, env }: Presence, store: SqliteV1Store): Promise<CommandResult> {
  return formatStatus(await syncAndResolveDelegation({ store, policy, repo, slug, ...env }));
}

function formatStatus(state: DelegationStatusView): CommandResult {
  const { activeLease: lease } = state;
  const note = lease ? ` | lease=${lease.leaseId} (expires ${lease.expiresAt})` : "";
  return shown({ ...state }, `presence=${state.presence} | route=${state.route}${note}\n${state.reason}\n`);
}

const readTime = (flags: ParsedArgs["flags"]) => {
  const forDuration = stringFlag(flags, "for"), untilClock = stringFlag(flags, "until");
  return { ...(forDuration ? { forDuration } : {}), ...(untilClock ? { untilClock } : {}) };
};

async function goOnline({ flags, policy, globalPolicy, repo, slug, env }: Presence, store: SqliteV1Store): Promise<CommandResult> {
  const repoOnly = boolFlag(flags, "repo"), result = await returnOnlineDelegation({ store, policy: repoOnly ? policy : globalPolicy, repo, slug, repoOnly, ...readTime(flags), ...env });
  if (!result.ok) return refused("INVALID_LEASE_ARGS", result.error);
  const { state, revoked, overrideExpiresAt } = result, note = overrideExpiresAt ? `; online override until ${overrideExpiresAt}` : "";
  return shown({ ...state, revoked, ...(overrideExpiresAt ? { overrideExpiresAt } : {}) }, `presence=${state.presence} | route=${state.route} (revoked ${revoked} lease(s)${note})\n`);
}

async function revoke({ flags, policy, repo, slug, env }: Presence, store: SqliteV1Store): Promise<CommandResult> {
  const repoOnly = boolFlag(flags, "repo");
  if (repoOnly && !repo) return refused("INVALID_LEASE_ARGS", "Repo scope requires an active repository.");
  const { revoked } = revokeBoundedDelegationLeases(store, repoOnly ? repo : null), state = await syncAndResolveDelegation({ store, policy, repo, slug, ...env });
  const isStillAway = state.presence === "resting" && (state.route === "quiet_window" || state.route === "script_resting");
  return shown({ ...state, revoked }, `presence=${state.presence} | route=${state.route} (revoked ${revoked} lease(s)${isStillAway ? "; run `owlgate presence online` to override" : ""})\n`);
}

function delegate({ flags, repo, ...p }: Presence, store: SqliteV1Store): CommandResult {
  const isRepo = boolFlag(flags, "repo"), broken = isRepo ? p.policyError : p.globalPolicyError;
  if (broken !== null) return refused("POLICY_CONFIG_ERROR", broken, "owlgate config show");
  const granted = grantBoundedDelegationLease({ store, policy: isRepo ? p.policy : p.globalPolicy, scopeType: isRepo ? "repo" : "global", repo, ...readTime(flags) });
  if (!granted.ok) return refused("INVALID_LEASE_ARGS", granted.error);
  const { lease } = granted;
  return shown({ presence: "resting", lease }, `presence=resting | lease=${lease.leaseId} (${lease.scopeType}, expires=${lease.expiresAt})\n`);
}
