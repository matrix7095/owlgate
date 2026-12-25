import { isPlainObject } from "../../kernel/utils.js";
import type { RequiredStatusInspection } from "../../ports/forge.js";
import { cancelUnreadBody, DEFAULT_FORGE_PROBE_TIMEOUT_MS, type FetchLike } from "./http.js";

/** Reads whether GitHub requires OwlGate's status before a merge. It never changes a setting. */

/** `isComplete` is false when a part of the answer was missing or had an unknown form. An unknown app is a `null` id. */
interface Requirement { readonly isRequired: boolean; readonly isComplete: boolean; readonly apps: readonly (number | null)[] }
type Get = (path: string) => Promise<unknown>;

const RULES_PER_PAGE = 100, MAX_RULE_PAGES = 10;
const NOTHING: Requirement = { isRequired: false, isComplete: true, apps: [] }, UNREADABLE: Requirement = { ...NOTHING, isComplete: false };
const combine = (parts: readonly Requirement[]): Requirement => ({
  isRequired: parts.some((p) => p.isRequired), isComplete: parts.every((p) => p.isComplete), apps: parts.flatMap((p) => p.apps),
});

/** No app, or -1, means that every app can set the status. */
function appsFrom(id: unknown): readonly (number | null)[] {
  if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) return [id];
  return id == null || id === -1 ? [] : [null];
}

function readChecks(checks: unknown, idKey: "app_id" | "integration_id", context: string): Requirement {
  if (!Array.isArray(checks)) return UNREADABLE;
  return combine(checks.map((check) => {
    if (!isPlainObject(check) || typeof check["context"] !== "string") return UNREADABLE;
    return check["context"] === context ? { isRequired: true, isComplete: true, apps: appsFrom(check[idKey]) } : NOTHING;
  }));
}

function readRule(rule: unknown, context: string): Requirement {
  if (!isPlainObject(rule) || typeof rule["type"] !== "string") return UNREADABLE;
  if (rule["type"] !== "required_status_checks") return NOTHING;
  return isPlainObject(rule["parameters"]) ? readChecks(rule["parameters"]["required_status_checks"], "integration_id", context) : UNREADABLE;
}

async function readRulesets(get: Get, ref: string, context: string): Promise<Requirement> {
  const found: Requirement[] = [];
  for (let page = 1; page <= MAX_RULE_PAGES; page++) {
    const rules = await get(`/rules/branches/${ref}?per_page=${RULES_PER_PAGE}&page=${page}`);
    if (!Array.isArray(rules)) break;
    found.push(...rules.map((rule) => readRule(rule, context)));
    if (rules.length < RULES_PER_PAGE) return combine(found);
  }
  return combine([...found, UNREADABLE]);
}

/** The older protection lists the names, and in newer answers also the apps. */
async function readClassicProtection(get: Get, branch: string, context: string): Promise<Requirement> {
  const data = await get(`/branches/${encodeURIComponent(branch)}`), protection = isPlainObject(data) && data["name"] === branch ? data["protection"] : null;
  const status = isPlainObject(protection) ? protection["required_status_checks"] : null;
  if (!isPlainObject(status)) return UNREADABLE;
  const checks = readChecks(status["checks"], "app_id", context), names = status["contexts"];
  if (!Array.isArray(names)) return combine([checks, UNREADABLE]);
  const byName: Requirement = names.includes(context) ? { isRequired: true, isComplete: true, apps: checks.isRequired ? [] : [null] } : NOTHING;
  return combine([checks, byName, names.every((name) => typeof name === "string") ? NOTHING : UNREADABLE]);
}

export async function inspectGitHubProtection(
  fetchFn: FetchLike, url: string, headers: Readonly<Record<string, string>> | null, context: string,
): Promise<RequiredStatusInspection> {
  const signal = AbortSignal.timeout(DEFAULT_FORGE_PROBE_TIMEOUT_MS);
  const get: Get = async (path) => {
    if (!headers || signal.aborted) return null;
    try {
      const response = await fetchFn(url + path, { method: "GET", headers, signal, redirect: "error" });
      if (response.ok) return await response.json();
      await cancelUnreadBody(response);
    } catch {}
    return null;
  };
  const repo = await get(""), branch = isPlainObject(repo) && typeof repo["default_branch"] === "string" ? repo["default_branch"].trim() : "";
  if (!branch) return { branch: null, state: "unknown", source: "unknown", appIds: [], complete: false };
  const { isRequired, isComplete, apps } = combine(await Promise.all([readRulesets(get, encodeURIComponent(branch), context), readClassicProtection(get, branch, context)]));
  const appIds = [...new Set(apps.filter((id) => id !== null))].sort((a, b) => a - b), isAnyApp = isRequired && isComplete && !apps.includes(null);
  return {
    branch, complete: isComplete, appIds, state: isRequired ? "required" : isComplete ? "not_required" : "unknown",
    source: appIds.length > 0 ? "pinned" : isAnyApp ? "any" : "unknown",
  };
}
