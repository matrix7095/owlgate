import { plugin, read, set } from "orca";
import { m } from "../../i18n/index.js";
import type { V1ActionResult } from "../../views/replies.js";
import { noticeAtom, type RubricsView, rubricsViewAtom } from "../state/atoms.js";
import { scopedCacheKey } from "../state/caches.js";
import { curHost, curLocale, messageOf } from "../state/reads.js";
import { applySnapshot } from "./apply-snapshot.js";
import { readEditedPolicy } from "./draft.js";

/** What is open in the list of rubrics. Each scope has its own. */
const CLOSED: RubricsView = { group: "reviewer", expandedId: null, usageOpen: false, helpOpen: false, newOpen: false, newSlug: "" };
function currentKey(): string {
  const { hostId, scopeKey } = readEditedPolicy();
  return scopedCacheKey(hostId, scopeKey);
}
export function readRubricsView(): RubricsView {
  const stored = read(rubricsViewAtom);
  return stored?.key === currentKey() ? stored.view : CLOSED;
}
export const patchRubricsView = (patch: Partial<RubricsView>): void => set(rubricsViewAtom, { key: currentKey(), view: { ...readRubricsView(), ...patch } });

export const openRubricFile = (repoRoot: string, file: string): void => { void plugin.request("v1.openFile", { hostId: curHost(), worktreePath: repoRoot, file, locale: curLocale() }); };
export async function createRubric(repoRoot: string): Promise<void> {
  const hostId = curHost(), key = currentKey(), locale = curLocale(), slug = readRubricsView().newSlug.trim(), failed = m.common_operation_failed({}, { locale }), isWaiting = () => currentKey() === key && readRubricsView().newSlug.trim() === slug;
  if (!slug) return;
  const reply = await plugin.request<(V1ActionResult & { readonly id?: string }) | null>("v1.rubrics.createTemplate", { hostId, repoRoot, slug, locale }).catch((err: unknown) => ({ ok: false, id: undefined, snapshot: undefined, error: messageOf(err, failed) }));
  if (!isWaiting()) return;
  if (!reply?.ok) {
    set(noticeAtom, { tone: "danger", text: reply?.error ?? failed });
    return;
  }
  patchRubricsView({ newSlug: "", newOpen: false });
  if (reply.snapshot) applySnapshot(reply.snapshot);
  set(noticeAtom, { tone: "success", text: m.rubrics_created_notice({ id: reply.id ?? slug }, { locale }) });
}
