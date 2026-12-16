import type { GlobMatcher } from "./risk.js";
import { isPlainObject } from "./utils.js";

export interface PlanReceipt {
  readonly caseId: string;
  readonly planHash: string;
  readonly planHead: string;
  readonly policySha: string;
  readonly baseSha: string;
  readonly headSha: string;
}

export function needsPlan(paths: readonly string[], patterns: readonly string[], glob: GlobMatcher): boolean {
  return paths.some(path => patterns.some(pattern => glob.match(pattern, path)));
}

export function selectDeliveryPlan(
  changes: readonly { readonly sha: string; readonly trailer: string; readonly paths: readonly string[] }[],
  patterns: readonly string[], glob: GlobMatcher,
) {
  const guarded = changes.filter(change => needsPlan(change.paths, patterns, glob));
  const id = guarded[0]?.trailer;
  if (!id || !/^plan-[0-9a-f]{8}$/.test(id) || guarded.some(c => c.trailer !== id)) return null;
  return { caseId: id, commits: guarded.map(c => c.sha) };
}

export function samePlanReceipt(raw: unknown, expected: PlanReceipt): boolean {
  return isPlainObject(raw) && Object.entries(expected).every(([key, value]) => raw[key] === value);
}
