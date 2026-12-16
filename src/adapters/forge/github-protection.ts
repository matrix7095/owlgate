import { isPlainObject } from "../../kernel/utils.js";
import type { RequiredStatusInspection } from "../../ports/forge.js";
import { cancelUnreadBody, DEFAULT_FORGE_PROBE_TIMEOUT_MS, type FetchLike } from "./http.js";

export async function inspectGitHubProtection(
  fetchFn: FetchLike, url: string, headers: Readonly<Record<string, string>> | null, context: string,
): Promise<RequiredStatusInspection> {
  const signal = AbortSignal.timeout(DEFAULT_FORGE_PROBE_TIMEOUT_MS);
  const get = async (path: string): Promise<unknown> => {
    if (!headers || signal.aborted) return null;
    try {
      const response = await fetchFn(url + path, { method: "GET", headers, signal, redirect: "error" });
      if (!response.ok) { await cancelUnreadBody(response); return null; }
      return await response.json();
    } catch { return null; }
  };
  const metadata = await get("");
  const branch = isPlainObject(metadata) && typeof metadata["default_branch"] === "string" ? metadata["default_branch"].trim() : "";
  if (!branch) return { branch: null, state: "unknown", source: "unknown", appIds: [], complete: false };

  const ref = encodeURIComponent(branch);
  const ids = new Set<number>();
  let required = false, unknownSource = false;
  function inspectChecks(checks: unknown, key: "app_id" | "integration_id"): boolean {
    if (!Array.isArray(checks)) return false;
    let valid = true;
    for (const item of checks) {
      if (!isPlainObject(item) || typeof item["context"] !== "string") { valid = false; continue; }
      if (item["context"] !== context) continue;
      required = true;
      const id = item[key];
      if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) ids.add(id);
      else if (id != null && id !== -1) unknownSource = true;
    }
    return valid;
  }

  async function rulesets(): Promise<boolean> {
    let complete = true;
    for (let page = 1; page <= 10; page++) {
      const rules = await get(`/rules/branches/${ref}?per_page=100&page=${page}`);
      if (!Array.isArray(rules)) return false;
      for (const rule of rules) {
        if (!isPlainObject(rule) || typeof rule["type"] !== "string") { complete = false; continue; }
        if (rule["type"] !== "required_status_checks") continue;
        const params = rule["parameters"];
        if (!isPlainObject(params) || !inspectChecks(params["required_status_checks"], "integration_id")) complete = false;
      }
      if (rules.length < 100) return complete;
    }
    return false;
  }

  async function classic(): Promise<boolean> {
    const data = await get(`/branches/${ref}`);
    if (!isPlainObject(data) || data["name"] !== branch || !isPlainObject(data["protection"])) return false;
    const status = data["protection"]["required_status_checks"];
    if (!isPlainObject(status)) return false;
    const contexts = status["contexts"], checks = status["checks"];
    const validChecks = inspectChecks(checks, "app_id");
    if (Array.isArray(contexts) && contexts.includes(context)) {
      required = true;
      if (!Array.isArray(checks) || !checks.some(c => isPlainObject(c) && c["context"] === context)) unknownSource = true;
    }
    return validChecks && Array.isArray(contexts) && contexts.every(c => typeof c === "string");
  }

  const complete = (await Promise.all([rulesets(), classic()])).every(Boolean);
  return {
    branch, complete, appIds: [...ids].sort((a, b) => a - b),
    state: required ? "required" : complete ? "not_required" : "unknown",
    source: ids.size ? "pinned" : !required || !complete || unknownSource ? "unknown" : "any",
  };
}
