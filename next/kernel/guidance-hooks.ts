import type { GuidanceClient, GuidanceEvent, GuidanceHookLauncher } from "./guidance-types.js";
import { isPlainObject } from "./utils.js";

export const OWLGATE_GUIDANCE_HOOK_KEY = "owlgate-guidance";
export const OWLGATE_GUIDANCE_TIMEOUT_SEC = 5;
const OWLGATE_REMIND_MARKER_RE = /owlgate(?:(?:\.bundle)?\.mjs')? remind --client /;
const OWLGATE_REMOVED_MARKER = "owlgate-guidance-removed";
const POSIX_SAFE_QUOTED_PATH_RE = /^\/[^'\\\u0000-\u001f\u007f]*$/;
export const HOOK_EVENT_SPECS = [
  { eventKey: "SessionStart", trustEvent: "session_start", event: "session_start" },
  { eventKey: "UserPromptSubmit", trustEvent: "user_prompt_submit", event: "turn_start" },
] as const;

export const isPosixSafeLauncherPath = (p: string): boolean => POSIX_SAFE_QUOTED_PATH_RE.test(p);

export function buildGuidanceHookCommand(client: GuidanceClient, event: GuidanceEvent, platform: string, launcher?: GuidanceHookLauncher): string {
  if (launcher && platform !== "win32") {
    if (!isPosixSafeLauncherPath(launcher.interp) || !isPosixSafeLauncherPath(launcher.entry) || !launcher.path.split(":").every(isPosixSafeLauncherPath)) {
      throw new Error("launcher paths must be absolute and free of quotes, backslashes and control characters");
    }
    const run = `${launcher.electron ? "ELECTRON_RUN_AS_NODE=1 " : ""}PATH='${launcher.path}' '${launcher.interp}' '${launcher.entry}' remind --client ${client} --event ${event}`;
    return `[ "\${OWLGATE_ACTIVE:-}" = "1" ] && printf '{}\\n' || { [ -x '${launcher.interp}' ] && [ -f '${launcher.entry}' ] && ${run} || printf '{}\\n'; }`;
  }
  const baseCmd = `owlgate remind --client ${client} --event ${event}`;
  if (platform === "win32") return client === "agy" ? `if "%OWLGATE_ACTIVE%"=="1" (echo {}) else (where owlgate >nul 2>nul && ${baseCmd} || echo {})` : baseCmd;
  return `[ "\${OWLGATE_ACTIVE:-}" = "1" ] && printf '{}\\n' || { command -v owlgate >/dev/null 2>&1 && ${baseCmd} || printf '{}\\n'; }`;
}

export const isActiveOwlgateHookCommand = (cmd: unknown): boolean => typeof cmd === "string" && OWLGATE_REMIND_MARKER_RE.test(cmd);
export const isRemovedOwlgateHookCommand = (cmd: unknown): boolean => typeof cmd === "string" && cmd.includes(OWLGATE_REMOVED_MARKER);
export const isAnyOwlgateHookCommand = (cmd: unknown): boolean => isActiveOwlgateHookCommand(cmd) || isRemovedOwlgateHookCommand(cmd);

export const clonePlainObject = (v: Record<string, unknown>): Record<string, unknown> => { const p: unknown = JSON.parse(JSON.stringify(v)); return isPlainObject(p) ? p : {}; };
export const isOwlgateHandler = (h: unknown, pred: (cmd: unknown) => boolean): h is Record<string, unknown> => isPlainObject(h) && pred(h["command"]);
export const groupHas = (g: unknown, pred: (cmd: unknown) => boolean): boolean => isPlainObject(g) && Array.isArray(g["hooks"]) && g["hooks"].some((h) => isOwlgateHandler(h, pred));
export const makeCommandHandler = (client: GuidanceClient, event: GuidanceEvent, platform: string, extra?: { readonly launcher?: GuidanceHookLauncher | undefined; readonly statusMessage?: string }): Record<string, unknown> => ({
  type: "command", command: buildGuidanceHookCommand(client, event, platform, extra?.launcher), timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC,
  ...(extra?.statusMessage ? { statusMessage: extra.statusMessage } : {}),
});

/** Rewrites the hook groups of each event. An event without groups left is removed. */
export function editHookGroups(raw: unknown, edit: (groups: readonly unknown[]) => { readonly groups: readonly unknown[]; readonly changed: boolean }): { readonly next: Record<string, unknown>; readonly changed: boolean } {
  const next = isPlainObject(raw) ? clonePlainObject(raw) : {}, hooks = next["hooks"];
  let changed = false;
  if (!isPlainObject(hooks)) return { next, changed };
  for (const { eventKey } of HOOK_EVENT_SPECS) {
    const groups = hooks[eventKey];
    if (!Array.isArray(groups)) continue;
    const edited = edit(groups);
    changed ||= edited.changed;
    if (edited.groups.length === 0) delete hooks[eventKey]; else hooks[eventKey] = edited.groups;
  }
  return { next, changed };
}

export function inspectAntigravityHooks(raw: unknown): { readonly installed: boolean } {
  const entry = isPlainObject(raw) ? raw[OWLGATE_GUIDANCE_HOOK_KEY] : null;
  if (!isPlainObject(entry) || entry["enabled"] === false) return { installed: false };
  const has = (v: unknown) => Array.isArray(v) && v.some((h) => isOwlgateHandler(h, isActiveOwlgateHookCommand));
  return { installed: has(entry["SessionStart"]) && has(entry["PreInvocation"]) };
}

export function mergeAntigravityHooks(raw: unknown, platform: string): Record<string, unknown> {
  const next = isPlainObject(raw) ? clonePlainObject(raw) : {};
  next[OWLGATE_GUIDANCE_HOOK_KEY] = { SessionStart: [makeCommandHandler("agy", "session_start", platform)], PreInvocation: [makeCommandHandler("agy", "turn_start", platform)] };
  return next;
}

export function removeAntigravityHooks(raw: unknown): { readonly next: Record<string, unknown>; readonly changed: boolean } {
  if (!isPlainObject(raw)) return { next: {}, changed: false };
  const next = clonePlainObject(raw);
  if (!(OWLGATE_GUIDANCE_HOOK_KEY in next)) return { next, changed: false };
  delete next[OWLGATE_GUIDANCE_HOOK_KEY];
  return { next, changed: true };
}

export function inspectClaudeSettingsHooks(raw: unknown): { readonly installed: boolean } {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { installed: false };
  const hooksObj = raw["hooks"];
  return { installed: HOOK_EVENT_SPECS.every((s) => { const g = hooksObj[s.eventKey]; return Array.isArray(g) && g.some((item) => groupHas(item, isActiveOwlgateHookCommand)); }) };
}

export function mergeClaudeSettingsHooks(raw: unknown, platform: string): Record<string, unknown> {
  const next = isPlainObject(raw) ? clonePlainObject(raw) : {}, hooksObj = isPlainObject(next["hooks"]) ? { ...next["hooks"] } : {};
  for (const spec of HOOK_EVENT_SPECS) {
    const rawGroups = hooksObj[spec.eventKey], existing: unknown[] = Array.isArray(rawGroups) ? [...rawGroups] : [];
    const newHandler = makeCommandHandler("claude", spec.event, platform);
    const idx = existing.findIndex((g) => groupHas(g, isAnyOwlgateHookCommand)), matched = idx >= 0 ? existing[idx] : undefined;
    if (isPlainObject(matched)) {
      const rawHooks = matched["hooks"], updated: unknown[] = [];
      let replaced = false;
      for (const h of Array.isArray(rawHooks) ? rawHooks : []) {
        if (isOwlgateHandler(h, isAnyOwlgateHookCommand)) { if (!replaced) { updated.push(newHandler); replaced = true; } }
        else updated.push(h);
      }
      if (!replaced) updated.push(newHandler);
      existing[idx] = { ...matched, hooks: updated };
    } else existing.push({ hooks: [newHandler] });
    hooksObj[spec.eventKey] = existing;
  }
  next["hooks"] = hooksObj;
  return next;
}

export function removeClaudeSettingsHooks(raw: unknown): { readonly next: Record<string, unknown>; readonly changed: boolean } {
  return editHookGroups(raw, (groups) => {
    let changed = false;
    const kept = groups.flatMap((group) => {
      const all: unknown = isPlainObject(group) ? group["hooks"] : undefined;
      if (!isPlainObject(group) || !Array.isArray(all) || !groupHas(group, isAnyOwlgateHookCommand)) return [group];
      changed = true;
      const hooks = all.filter((h) => !isOwlgateHandler(h, isAnyOwlgateHookCommand));
      return hooks.length > 0 ? [{ ...group, hooks }] : [];
    });
    return { groups: kept, changed };
  });
}
