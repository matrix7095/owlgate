import { clonePlainObject, editHookGroups, groupHas, HOOK_EVENT_SPECS, isActiveOwlgateHookCommand, isAnyOwlgateHookCommand, isOwlgateHandler, isRemovedOwlgateHookCommand, makeCommandHandler } from "./guidance-hooks.js";
import type { CodexHookSlot, GuidanceHookLauncher } from "./guidance-types.js";
import { isPlainObject } from "./utils.js";

export const CODEX_INERT_CMD_POSIX = ": # owlgate-guidance-removed";
export const CODEX_INERT_CMD_WIN32 = "rem owlgate-guidance-removed";

function sortKeysDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (!isPlainObject(v)) return v;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v).sort()) out[k] = sortKeysDeep(v[k]);
  return out;
}

export function codexHookIdentity(trustEvent: CodexHookSlot["trustEvent"], group: Record<string, unknown>, handler: Record<string, unknown>): string {
  return JSON.stringify(sortKeysDeep({
    event_name: trustEvent,
    hooks: [{
      type: typeof handler["type"] === "string" ? handler["type"] : "command", command: handler["command"],
      timeout: Math.max(1, typeof handler["timeout"] === "number" ? handler["timeout"] : 600), async: handler["async"] === true,
      ...(typeof handler["statusMessage"] === "string" ? { statusMessage: handler["statusMessage"] } : {}),
    }],
    ...(trustEvent === "session_start" && typeof group["matcher"] === "string" ? { matcher: group["matcher"] } : {}),
  }));
}

export function inspectCodexHooks(raw: unknown): { readonly installed: boolean; readonly slots: readonly CodexHookSlot[] } {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { installed: false, slots: [] };
  const hooksObj = raw["hooks"], slots: CodexHookSlot[] = [];
  let matchedEvents = 0;
  for (const spec of HOOK_EVENT_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    let found = false;
    groups.forEach((g, groupIdx) => {
      const groupHooks = isPlainObject(g) ? g["hooks"] : null;
      if (!isPlainObject(g) || !Array.isArray(groupHooks)) return;
      groupHooks.forEach((h, hookIdx) => {
        if (isOwlgateHandler(h, isActiveOwlgateHookCommand)) {
          slots.push({ eventKey: spec.eventKey, trustEvent: spec.trustEvent, groupIdx, hookIdx, identity: codexHookIdentity(spec.trustEvent, g, h) });
          found = true;
        }
      });
    });
    if (found) matchedEvents += 1;
  }
  return { installed: matchedEvents === HOOK_EVENT_SPECS.length, slots };
}

export function mergeCodexHooksWithSlots(raw: unknown, platform: string, launcher?: GuidanceHookLauncher): { readonly next: Record<string, unknown>; readonly slots: readonly CodexHookSlot[] } {
  const slots: CodexHookSlot[] = [], next = isPlainObject(raw) ? clonePlainObject(raw) : {}, hooksObj = isPlainObject(next["hooks"]) ? { ...next["hooks"] } : {};
  for (const spec of HOOK_EVENT_SPECS) {
    const rawGroups = hooksObj[spec.eventKey], existing: unknown[] = Array.isArray(rawGroups) ? [...rawGroups] : [];
    const newHandler = makeCommandHandler("codex", spec.event, platform, { launcher, statusMessage: "OwlGate guidance" });
    const idx = existing.findIndex((g) => groupHas(g, isAnyOwlgateHookCommand)), matched = idx >= 0 ? existing[idx] : undefined;
    let groupIdx: number, hookIdx: number, targetGroup: Record<string, unknown>;
    if (isPlainObject(matched)) {
      const rawHooks = matched["hooks"], orig: unknown[] = Array.isArray(rawHooks) ? [...rawHooks] : [];
      const activeIdx = orig.findIndex((h) => isOwlgateHandler(h, isActiveOwlgateHookCommand));
      const targetIdx = activeIdx >= 0 ? activeIdx : orig.findIndex((h) => isOwlgateHandler(h, isRemovedOwlgateHookCommand));
      if (targetIdx >= 0) { orig[targetIdx] = newHandler; hookIdx = targetIdx; } else { orig.push(newHandler); hookIdx = orig.length - 1; }
      targetGroup = { ...matched, hooks: orig }; existing[idx] = targetGroup; groupIdx = idx;
    } else { targetGroup = { hooks: [newHandler] }; existing.push(targetGroup); groupIdx = existing.length - 1; hookIdx = 0; }
    hooksObj[spec.eventKey] = existing;
    slots.push({ eventKey: spec.eventKey, trustEvent: spec.trustEvent, groupIdx, hookIdx, identity: codexHookIdentity(spec.trustEvent, targetGroup, newHandler) });
  }
  next["hooks"] = hooksObj;
  return { next, slots };
}

const isInert = (h: unknown): boolean => isOwlgateHandler(h, isRemovedOwlgateHookCommand);
const hooksOf = (group: unknown): readonly unknown[] => (isPlainObject(group) && Array.isArray(group["hooks"]) ? group["hooks"] : []);

/** Puts an inert command in the place of ours. Codex trusts a hook by its position, so only hooks at the end can go. */
function retireGroup(group: unknown, inert: Record<string, unknown>): unknown {
  const before = hooksOf(group), after = before.map((h) => (isOwlgateHandler(h, isActiveOwlgateHookCommand) ? { ...inert } : h));
  if (after.some((h) => !isOwlgateHandler(h, isAnyOwlgateHookCommand))) while (isInert(after.at(-1))) after.pop();
  return isPlainObject(group) && (after.length < before.length || after.some((h, i) => h !== before[i])) ? { ...group, hooks: after } : group;
}

export function removeCodexHooks(raw: unknown, platform: string): { readonly next: Record<string, unknown>; readonly changed: boolean; readonly preservedInertSlots: number } {
  const inert = { type: "command", command: platform === "win32" ? CODEX_INERT_CMD_WIN32 : CODEX_INERT_CMD_POSIX, timeout: 1, statusMessage: "OwlGate guidance (removed)" };
  let preservedInertSlots = 0;
  const { next, changed } = editHookGroups(raw, (before) => {
    const groups = before.map((g) => retireGroup(g, inert)), retired = groups.some((g, i) => g !== before[i]);
    while (hooksOf(groups.at(-1)).length > 0 && hooksOf(groups.at(-1)).every(isInert)) groups.pop();
    preservedInertSlots += groups.flatMap(hooksOf).filter(isInert).length;
    return { groups, changed: retired || groups.length < before.length };
  });
  return { next, changed, preservedInertSlots };
}
