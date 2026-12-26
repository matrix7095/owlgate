import { booleanOf, compact, stringOf, textOf } from "../../kernel/compact.js";
import { inferModelFamily } from "../../kernel/model-family.js";
import { isPlainObject } from "../../kernel/utils.js";
import type { OrcaAgentInfo, OrcaInboxMessage, OrcaModelInfo, OrcaModelListOutcome, OrcaTerminalInfo, OrcaWorkerReadResult, OrcaWorktreeAgent, OrcaWorktreeDisplayInfo } from "../../ports/orca.js";

/** Readers for the JSON that the Orca CLI prints. A field of a wrong type counts as absent. */

type Fields = Record<string, unknown>;
const fieldsOf = (v: unknown): Fields => (isPlainObject(v) ? v : {});
const rowsOf = (v: unknown): readonly Fields[] => (Array.isArray(v) ? v.filter(isPlainObject) : []);

export interface OrcaReply { readonly ok: boolean; readonly result: Fields | null; readonly errorMessage: string | undefined }

/** Throws when the text is not JSON. */
export function parseReply(raw: string): OrcaReply {
  const { ok, result, error } = fieldsOf(JSON.parse(raw.trim()));
  return { ok: ok === true, result: isPlainObject(result) ? result : null, errorMessage: textOf(error) ?? textOf(fieldsOf(error)["message"]) };
}

export const parseInstalledAgents = (jsonRaw: string): readonly OrcaAgentInfo[] => {
  const { ok, result } = parseReply(jsonRaw);
  return (ok ? rowsOf(result?.["agents"]) : []).filter((a): a is Fields & OrcaAgentInfo => typeof a["id"] === "string" && typeof a["name"] === "string");
};

const EFFORTS = ["low", "medium", "high", "xhigh"] as const;

export function parseModel(agent: string, raw: Fields): OrcaModelInfo | null {
  const model = raw["id"] ?? raw["resolvedModel"], efforts = raw["efforts"];
  if (typeof model !== "string" || !model || model === "default" || model.split("/").includes("group")) return null;
  const offered = Array.isArray(efforts) ? efforts.map((e) => EFFORTS.find((known) => known === fieldsOf(e)["value"])).filter((e) => e !== undefined) : undefined;
  return compact({ agent, model, family: inferModelFamily(model), efforts: offered && [...new Set(offered)] });
}

export function parseAgentModelsOutcome(agentId: string, jsonRaw: string, fallbackError?: string): OrcaModelListOutcome {
  const failed = (errorMessage: string): OrcaModelListOutcome => ({ ok: false, models: [], errorMessage });
  try {
    const { ok, result, errorMessage } = parseReply(jsonRaw), models = result?.["models"];
    if (!ok || !Array.isArray(models)) return failed(errorMessage ?? (fallbackError?.trim() || "orca agent models failed"));
    return { ok: true, models: rowsOf(models).flatMap((m) => parseModel(agentId, m) ?? []) };
  } catch (err) { return failed(fallbackError?.trim() || (err as Error).message); }
}
export const parseAgentModels = (agentId: string, jsonRaw: string): readonly OrcaModelInfo[] => parseAgentModelsOutcome(agentId, jsonRaw).models;

export function parseWorktreeAgents(jsonRaw: string): readonly OrcaWorktreeAgent[] {
  try {
    const { ok, result } = parseReply(jsonRaw);
    return (ok ? rowsOf(result?.["agents"]) : []).flatMap((a) => textOf(a["agent"]) ? [compact({
      agent: a["agent"] as string, model: a["model"] === null ? null : stringOf(a["model"]), state: stringOf(a["state"]), paneKey: stringOf(a["paneKey"]),
      title: stringOf(a["title"]), orcaSessionId: stringOf(a["orcaSessionId"]), sessionId: stringOf(a["sessionId"]),
    })] : []);
  } catch { return []; }
}

function parsePayload(raw: unknown): Fields {
  if (typeof raw !== "string") return fieldsOf(raw);
  try { return fieldsOf(JSON.parse(raw)); } catch { return {}; }
}

export const parseOrcaInboxMessages = (raw: unknown): readonly OrcaInboxMessage[] => rowsOf(raw).flatMap((m) => {
  const id = stringOf(m["id"]), type = stringOf(m["type"]), payload = parsePayload(m["payload"]), { options, taskId, dispatchId } = payload;
  return id && type ? [compact({
    id, type, body: stringOf(m["body"]) ?? "", fromHandle: stringOf(m["from_handle"]) || undefined, subject: stringOf(m["subject"]) || undefined,
    options: Array.isArray(options) ? options.filter((o) => typeof o === "string") : undefined, taskId: textOf(taskId), dispatchId: textOf(dispatchId),
    deliveredAt: m["delivered_at"] === null ? null : stringOf(m["delivered_at"]),
  })] : [];
});

export function parseWorkerRead(dispatchId: string, result: Fields): OrcaWorkerReadResult {
  const reported = fieldsOf(result["dispatch"])["id"];
  if (reported !== undefined && reported !== dispatchId) return { ok: false, dispatchId, attention: [] };
  const projection = fieldsOf(result["projection"]), stage = fieldsOf(projection["stage"]), status = fieldsOf(result["status"]);
  const nullable = (v: unknown) => (v === null ? null : stringOf(v));
  return compact({
    ok: true, dispatchId, workerState: textOf(stage["worker"]) ?? textOf(status["worker"]), dispatchState: textOf(stage["dispatch"]), activity: textOf(stage["activity"]),
    outcome: nullable(projection["outcome"]), liveness: textOf(status["liveness"]), terminalState: textOf(status["terminal"]),
    attention: [result["attention"], fieldsOf(projection["attention"])["categories"]].filter(Array.isArray).flat().filter((x) => typeof x === "string"),
    sourceIdentity: nullable(result["sourceIdentity"]), autoReleaseAt: nullable(result["autoReleaseAt"]),
  });
}

/** True only when Orca reports success and nothing about the worker is still open. */
export function confirmedWorkerSuccess(result: Fields | null, dispatchId: string): boolean {
  const projection = fieldsOf(result?.["projection"]), stage = fieldsOf(projection["stage"]), attention = fieldsOf(projection["attention"]), { categories } = attention;
  return fieldsOf(result?.["dispatch"])["id"] === dispatchId && stage["dispatch"] === "completed" && (stage["worker"] === "succeeded" || stage["worker"] === "completed")
    && projection["outcome"] === "succeeded" && attention["requiresAction"] === false && Array.isArray(categories) && categories.every((c) => c === "root_completion");
}

export function parseTerminal(handle: string, result: Fields): OrcaTerminalInfo {
  const t = isPlainObject(result["terminal"]) ? result["terminal"] : result, tabId = textOf(t["tabId"]), leafId = textOf(t["leafId"]);
  return compact({
    handle: textOf(t["handle"]) ?? handle, tabId, leafId, paneKey: tabId && leafId ? `${tabId}:${leafId}` : undefined, worktreeId: textOf(t["worktreeId"]), worktreePath: textOf(t["worktreePath"]),
    status: t["orphaned"] === true || t["connected"] === false ? "closed" : stringOf(t["status"]) ?? "running",
  });
}

export function parseWorktreeInfo(result: Fields): OrcaWorktreeDisplayInfo | null {
  const raw = isPlainObject(result["worktree"]) ? result["worktree"] : result, id = textOf(raw["id"]), path = textOf(raw["path"]) ?? "", mode = raw["displayNameMode"];
  if (!id && !path) return null;
  return compact({
    id: id ?? `path:${path}`, path, displayName: stringOf(raw["displayName"]) ?? "", displayNameMode: mode === "auto" || mode === "automatic" ? "auto" : "fixed", isUnread: booleanOf(raw["isUnread"]),
  });
}
