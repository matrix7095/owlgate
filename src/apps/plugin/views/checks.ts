import { isPlainObject } from "../../../kernel/utils.js";
import type { PolicySummaryView } from "./policy.js";
import type { V1PanelSnapshot } from "./snapshot.js";

/** Tells whether something that was stored, maybe by another version, can still be shown. */
type Maybe = Partial<V1PanelSnapshot> | null | undefined;

export function isValidPolicySummary(v: unknown): v is PolicySummaryView {
  if (!isPlainObject(v)) return false;
  const { source, crossFamily, oracleCandidates, reviewerCandidates } = v;
  return typeof source === "string" && isPlainObject(crossFamily) && typeof crossFamily["reviewer"] === "string" && typeof crossFamily["oracle"] === "string" && Array.isArray(oracleCandidates) && Array.isArray(reviewerCandidates);
}
export const isValidPanelSnap = (snap: Maybe): snap is V1PanelSnapshot => Boolean(snap && isValidPolicySummary(snap.policy) && (snap.globalPolicy === undefined || isValidPolicySummary(snap.globalPolicy)));
export const isValidCachedSnap = (snap: Maybe): snap is V1PanelSnapshot =>
  isValidPanelSnap(snap) && typeof snap.hostId === "string" && typeof snap.refreshedAt === "string" && [snap.pipelines, snap.hosts, snap.repos].every(Array.isArray);
