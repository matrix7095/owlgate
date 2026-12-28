import { compact } from "../../../../kernel/compact.js";
import { parseCodexTrustReceipt } from "../../../../kernel/codex-trust.js";
import { type GuidanceAgentStatus, type GuidanceStatusPayload } from "../../../../kernel/guidance-types.js";
import type { OrcaAgentQuotaSnapshot } from "../../../../ports/orca.js";
import { m } from "../../i18n/index.js";
import { PLUGIN_VERSION } from "../../plugin-version.js";
import type { GuidanceAction, GuidanceChanged, HostClient, Quotas } from "../client.js";
import type { RemoteCliResult } from "../types.js";
import type { PairedAccess } from "./access.js";
import { type Data, listOf, objectOf, oneOf, paramsOf, textsOf } from "./fields.js";

/** What another host says about its agents: the reminders that are set up for them, and how much of their quota is used. */
const STATES = ["active", "paused_by_switch", "not_installed", "partial", "needs_trust", "disabled_by_user", "unsupported"] as const, HINTS = ["install", "partial", "disabled_by_user", "needs_trust", "paused_by_switch"] as const;
const stringOr = <T>(v: unknown, other: T): string | T => (typeof v === "string" ? v : other);
const isOutdated = ({ output }: RemoteCliResult): boolean => output?.error?.code === "UNKNOWN_COMMAND";

function readStatus({ enabled, agents }: Data): GuidanceStatusPayload | undefined {
  return typeof enabled === "boolean" && Array.isArray(agents) ? { enabled, agents: listOf(agents, readAgent) } : undefined;
}
function readAgent(row: Data): GuidanceAgentStatus | null {
  const id = stringOr(row["id"], ""), name = stringOr(row["name"], id), state = oneOf(row["state"], STATES), skill = objectOf(row["skill"]), skillState = oneOf(skill["state"], ["ready", "external", "outdated", "missing"]), { actionHintCode } = row;
  if (!id || !name || !state) return null;
  return {
    id, name, supported: row["supported"] === true, state, reason: stringOr(row["reason"], ""), actionHint: stringOr(row["actionHint"], null), configPaths: listOf(row["configPaths"], readConfigPath),
    ...compact({
      reasonCode: oneOf(row["reasonCode"], STATES), reasonParams: paramsOf(row["reasonParams"]), actionHintCode: actionHintCode === null ? null : oneOf(actionHintCode, HINTS), actionHintParams: paramsOf(row["actionHintParams"]),
      skill: skillState && typeof skill["path"] === "string" ? { state: skillState, path: skill["path"] } : undefined,
    }),
  };
}
const readConfigPath = ({ path, installed, trusted, disabled }: Data) =>
  (typeof path === "string" && path ? { path, installed: installed === true, ...(typeof trusted === "boolean" ? { trusted } : {}), ...(disabled === true ? { disabled } : {}) } : null);

function explain(host: PairedAccess, res: RemoteCliResult, fallback: string): string {
  const error = res.output?.error?.message ?? res.error ?? "";
  return isOutdated(res) || error.includes('Unknown command "guidance"') ? m.worker_remote_guidance_outdated({ envName: host.name }, host.locale) : error || fallback;
}

export async function readGuidance(host: PairedAccess): ReturnType<HostClient["readGuidance"]> {
  const res = await host.run(["guidance", "status"]), data = res.output?.data, failure = m.guidance_load_failed({}, host.locale);
  if (!res.ok || !data) return { ok: false, error: explain(host, res, failure) };
  const status = readStatus(data);
  return status ? { ok: true, status } : { ok: false, error: failure };
}

export async function changeGuidance(host: PairedAccess, action: GuidanceAction, agent?: string): Promise<GuidanceChanged> {
  const res = await host.run(["guidance", action, ...(agent ? ["--agent", agent] : [])]), { data, warnings } = res.output ?? {};
  if (!res.ok || !data) return { ok: false, error: explain(host, res, m.worker_guidance_remote_failed({}, host.locale)) };
  const told = (Array.isArray(warnings) ? warnings : []).filter((w) => typeof w === "string");
  return { ok: true, ...compact({ status: readStatus(data), warnings: told.length > 0 ? told : undefined, codexTrust: parseCodexTrustReceipt(data["codexTrust"]) ?? undefined }) };
}

export async function readQuotas(host: PairedAccess): Promise<Quotas> {
  const res = await host.run(["quotas"]), data = res.output?.data;
  if (isOutdated(res)) return { ok: false, agents: [], error: `Remote host ${host.name} CLI is outdated; upgrade remote owlgate CLI to v${PLUGIN_VERSION}.` };
  const installed = (res.ok ? data : res.output?.error?.details)?.["installedAgents"];
  const installedAgents = Array.isArray(installed) ? [...new Set(textsOf(installed).map((name) => name.trim().toLowerCase()).filter(Boolean))] : undefined;
  const { agents, fetchedAt } = data ?? {};
  if (!res.ok || !Array.isArray(agents)) return { ok: false, agents: [], ...compact({ installedAgents }), error: res.error ?? `Failed to load quotas from remote ${host.name}` };
  return { ok: true, agents: agents as OrcaAgentQuotaSnapshot[], ...compact({ installedAgents, fetchedAt: typeof fetchedAt === "string" && fetchedAt ? fetchedAt : undefined }) };
}
