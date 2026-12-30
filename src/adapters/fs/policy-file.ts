import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { validateOwlGatePolicyOverlay, type ContractValidationIssue, type OwlGatePolicyOverlay } from "../../contracts/index.js";
import { findForbiddenRepoDelegationKeys, isValidIanaTimezone } from "../../kernel/delegation.js";
import type { PolicyLayerSource } from "../../kernel/policy-layers.js";

/** Reads one policy file and says what is wrong with it. */

export interface PolicyFieldIssue { readonly path: string; readonly keyword: string; readonly message: string; }
export interface PolicyLoadError {
  readonly ok: false; readonly source: PolicyLayerSource; readonly path: string; readonly error: string; readonly issues: readonly PolicyFieldIssue[];
  readonly inheritedFromPrimary?: boolean;
}
export type OverlayParseResult = { readonly ok: true; readonly overlay: OwlGatePolicyOverlay; readonly sha256: string } | { readonly ok: false; readonly err: PolicyLoadError };
type YamlRead = { readonly ok: true; readonly parsed: unknown; readonly sha256: string } | { readonly ok: false; readonly err: PolicyLoadError };

export const failLoad = (source: PolicyLayerSource, path: string, error: string, issues: readonly PolicyFieldIssue[]): PolicyLoadError =>
  ({ ok: false, source, path, error, issues: issues.map(({ path: field, keyword, message }) => ({ path: field, keyword, message })) });
export const formatIssues = (issues: readonly ContractValidationIssue[]): string => issues.map((i) => `${i.path}: ${i.message}`).join("; ");
export const sha256Of = (content: string | Buffer): string => createHash("sha256").update(content).digest("hex");
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function parsePolicyYaml(raw: string | Buffer, filePath: string, source: PolicyLayerSource): YamlRead {
  try { return { ok: true, parsed: parseYaml(raw.toString("utf8")), sha256: sha256Of(raw) }; } catch (err) {
    const message = messageOf(err);
    return { ok: false, err: failLoad(source, filePath, `Invalid YAML syntax in ${filePath}: ${message}`, [{ path: "/", keyword: "yaml", message }]) };
  }
}

export function readPolicyYaml(filePath: string, source: PolicyLayerSource): YamlRead {
  let content: Buffer;
  try { content = readFileSync(filePath); } catch (err) {
    const message = messageOf(err);
    return { ok: false, err: failLoad(source, filePath, `Failed to read policy file ${filePath}: ${message}`, [{ path: "/", keyword: "io", message }]) };
  }
  return parsePolicyYaml(content, filePath, source);
}

interface ScopeProblem { readonly kind: "plan_rule" | "delegation" | "timezone"; readonly names: string; readonly issues: readonly PolicyFieldIssue[] }

/** What the schema cannot say: some fields belong to one scope only, and a timezone has to exist. */
export function findScopeProblem(overlay: OwlGatePolicyOverlay, scope: "global" | "repo"): ScopeProblem | null {
  if (scope === "global" && overlay.oracle?.require_plan_for) {
    return { kind: "plan_rule", names: "", issues: [{ path: "/oracle/require_plan_for", keyword: "scope", message: "oracle.require_plan_for is a repository-only rule" }] };
  }
  const forbidden = scope === "repo" ? findForbiddenRepoDelegationKeys(overlay) : [], timezone = overlay.delegation?.quiet_window?.timezone;
  if (forbidden.length > 0) {
    return { kind: "delegation", names: forbidden.join(", "), issues: forbidden.map((k) => ({ path: `/${k.replaceAll(".", "/")}`, keyword: "scope", message: `${k} is global-only and cannot be configured in repo policy` })) };
  }
  if (timezone === undefined || isValidIanaTimezone(timezone)) return null;
  return { kind: "timezone", names: timezone, issues: [{ path: "/delegation/quiet_window/timezone", keyword: "timezone", message: `invalid IANA timezone "${timezone}"` }] };
}

function describeScopeProblem({ kind, names, issues }: ScopeProblem, filePath: string): string {
  if (kind === "delegation") return `Invalid repo policy ${filePath}: personal delegation keys (${names}) must be configured in global policy only.`;
  return kind === "timezone" ? `Invalid policy config in ${filePath}: invalid IANA timezone "${names}".` : issues[0]!.message;
}

export function checkOverlay(read: YamlRead, filePath: string, source: "global" | "repo"): OverlayParseResult {
  if (!read.ok) return read;
  const checked = validateOwlGatePolicyOverlay(read.parsed);
  if (!checked.ok) return { ok: false, err: failLoad(source, filePath, `Invalid policy config in ${filePath}: ${formatIssues(checked.issues)}`, checked.issues) };
  const problem = findScopeProblem(checked.value, source);
  return problem ? { ok: false, err: failLoad(source, filePath, describeScopeProblem(problem, filePath), problem.issues) } : { ok: true, overlay: checked.value, sha256: read.sha256 };
}

export const parseOverlayRaw = (raw: string, filePath: string, source: "global" | "repo"): OverlayParseResult => checkOverlay(parsePolicyYaml(raw, filePath, source), filePath, source);
export const parsePolicyOverlayFile = (filePath: string, source: "global" | "repo"): OverlayParseResult => checkOverlay(readPolicyYaml(filePath, source), filePath, source);
