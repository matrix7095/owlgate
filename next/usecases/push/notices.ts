/** What the owner should know about the policy or the verdict, in English and as data for a translated notification. */
export type GateNoticeItem =
  | { readonly kind: "invalid_layer"; readonly layer: "global" | "primary_repo"; readonly path: string; readonly error: string }
  | { readonly kind: "relaxed_layer"; readonly layer: "global" | "primary_repo"; readonly path: string; readonly relaxations: readonly string[] }
  | { readonly kind: "delegation_conflict"; readonly blocking: boolean; readonly error: string }
  | { readonly kind: "invalid_policy_allow"; readonly error: string; readonly includeTestHint?: boolean }
  | { readonly kind: "clean_sync_carry_forward"; readonly caseId: string; readonly sha7: string };
export interface Notice { readonly title: string; readonly body: string; readonly item: GateNoticeItem }
interface Notification { readonly notifyTitle?: string; readonly notifyBody?: string; readonly notifyItems?: readonly GateNoticeItem[] }

/** One notification for all of them. */
export function notify(notices: readonly Notice[], title?: string): Notification {
  const [first] = notices;
  if (!first) return {};
  return { notifyTitle: title ?? (notices.length === 1 ? first.title : "owlgate: Policy warnings (multi-layer)"), notifyBody: joinBodies(notices), notifyItems: notices.map((n) => n.item) };
}
export const joinBodies = (notices: readonly Pick<Notice, "body">[]): string => notices.map((n) => n.body).join("\n");
