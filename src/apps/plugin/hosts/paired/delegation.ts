import { parseDurationMs } from "../../../../kernel/delegation.js";
import { m } from "../../i18n/index.js";
import { formatDecisionReviewOutcome, hasDecisionOutcome } from "../../decision-outcome.js";
import { PLUGIN_VERSION } from "../../plugin-version.js";
import type { V1DelegationTestScriptResponse } from "../../views/replies.js";
import type { DecisionAction, DecisionOutcome, Done, HostClient, LeaseTerms, ScriptTest } from "../client.js";
import type { PairedAccess } from "./access.js";
import { objectOf } from "./fields.js";
import { readLease } from "./lease.js";
import { readProbe } from "./legacy-status.js";

/** The switches of another host: the pause, the badge, and who decides while the owner is away. */
async function runSwitch(host: PairedAccess, args: readonly string[], failure: string): Promise<Done> {
  const res = await host.run(args);
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? failure };
}
export const setPaused = (host: PairedAccess, paused: boolean): Promise<Done> => runSwitch(host, [paused ? "pause" : "resume"], "Failed to toggle pause state");

export async function setBadge(host: PairedAccess, { enabled, style }: Parameters<HostClient["setBadge"]>[0]): Promise<Done> {
  const res = await host.run(["badge", "set", ...(enabled !== undefined ? ["--enabled", enabled ? "on" : "off"] : []), ...(style !== undefined ? ["--style", style] : [])]);
  if (res.ok) return { ok: true };
  const { code, message } = res.output?.error ?? {}, error = message ?? res.error ?? "";
  if (code === "UNKNOWN_COMMAND" || error.includes('Unknown command "badge"')) return { ok: false, error: `Remote ${host.name} CLI is outdated; upgrade CLI below to use worktree status badges.` };
  return { ok: false, error: error || m.notice_badge_failed({}, host.locale) };
}

/** An older CLI rejects the new verb even if the host version changed after the status check. */
export async function grantLease(host: PairedAccess, { scopeType, repoRoot, forDuration, untilClock }: LeaseTerms): ReturnType<HostClient["grantLease"]> {
  const isRepo = scopeType === "repo", root = repoRoot?.trim();
  if (isRepo && !root) return { ok: false, error: `Remote ${host.name} is missing target repo path; refusing repo-scoped lease` };
  const end = untilClock ? ["--until", untilClock] : forDuration ? ["--for", forDuration] : [];
  const res = await host.run(["presence", "delegate", ...(isRepo && root ? ["--repo", "--repo-root", root] : ["--global"]), ...end]);
  if (!res.ok) return { ok: false, error: res.error ?? `Failed to grant delegation lease on remote ${host.name}` };
  const lease = readLease(res.output?.data?.["lease"]);
  if (lease?.scopeType !== scopeType || lease.requiresRenewal) return { ok: false, error: `Remote host ${host.name} CLI did not return a valid bounded delegation lease receipt; upgrade remote owlgate CLI to v${PLUGIN_VERSION}.` };
  if (forDuration && Date.parse(lease.expiresAt) - Date.parse(lease.grantedAt) !== parseDurationMs(forDuration)) {
    return { ok: false, error: `Remote host ${host.name} reported a different grant duration. Check the remote grant and end it if necessary.` };
  }
  return { ok: true, lease };
}
export const revokeLease = (host: PairedAccess, repoRoot: string | null): Promise<Done> =>
  runSwitch(host, ["presence", "online", ...(repoRoot ? ["--repo", "--repo-root", repoRoot] : [])], `Failed to revoke delegation lease on remote ${host.name}`);

export async function testScript(host: PairedAccess, { script, timezone, quietWindow }: ScriptTest): Promise<V1DelegationTestScriptResponse> {
  const flag = (name: string, value: string | null | undefined) => {
    const text = value?.trim();
    if (!text) return [];
    return text.startsWith("-") ? [`${name}=${text}`] : [name, text];
  };
  const start = quietWindow?.start?.trim(), end = quietWindow?.end?.trim();
  const res = await host.run(["presence", "test-script", "--global", ...flag("--script", script), ...flag("--timezone", timezone), ...flag("--quiet-window", quietWindow === null ? "none" : start && end ? `${start}-${end}` : null)]);
  const { data, error } = res.output ?? {};
  // Some older CLIs silently ignore --global and return a repository-specific result.
  if ((data && data["scope"] !== "global") || error?.code === "INVALID_ARGUMENT") {
    return { ok: false, error: m.notice_cli_outdated_title({ host: host.name }, host.locale) };
  }
  // A script that fails is an answer too, so the data counts and not the exit code.
  if (data) return { ...readProbe(data), ...(typeof data["script"] === "string" ? { script: data["script"] } : {}) };
  return { ok: false, error: error?.message ?? res.error ?? `Script test failed on remote ${host.name}` };
}

export async function reviewDecision(host: PairedAccess, caseId: string, action: DecisionAction): Promise<DecisionOutcome> {
  const res = await host.run(["decide-review", caseId, `--${action}`]), data = res.output?.data ? objectOf(res.output.data) : null;
  const outcome = hasDecisionOutcome(res.ok, action, data) ? formatDecisionReviewOutcome(caseId, action, data, host.locale) : null;
  return outcome ?? { ok: false, error: res.error ?? m.delegation_review_failed({}, host.locale) };
}
