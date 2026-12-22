export { buildOpenCodeGuidancePluginSource, inspectOpenCodePluginSource, OWLGATE_OPENCODE_PLUGIN_FILENAME, OWLGATE_OPENCODE_PLUGIN_MARKER } from "./opencode-guidance-plugin.js";
export { buildPiGuidanceExtensionSource, inspectPiExtensionSource, OWLGATE_PI_EXTENSION_FILENAME, OWLGATE_PI_EXTENSION_MARKER } from "./pi-guidance-extension.js";

export type GuidanceAgentId = "claude" | "antigravity" | "codex" | "opencode" | "pi";
import { assertNever } from "./assert-never.js";
import { isPlainObject } from "./utils.js";
export type GuidanceClient = "claude" | "codex" | "agy" | "opencode" | "pi";
export type GuidanceEvent = "session_start" | "turn_start";
export type GuidanceAgentState = "active" | "paused_by_switch" | "not_installed" | "partial" | "needs_trust" | "disabled_by_user" | "unsupported";
export type GuidanceReasonCode = GuidanceAgentState;
export type GuidanceActionHintCode = "install" | "partial" | "disabled_by_user" | "needs_trust" | "paused_by_switch";
export type CodexSlotsTrust = "trusted" | "untrusted" | "disabled";
export interface GuidanceConfigPathStatus { readonly path: string; readonly installed: boolean; readonly trusted?: boolean; readonly disabled?: boolean; }
export type AgentSkillState = "ready" | "external" | "outdated" | "missing";
export interface AgentSkillStatus { readonly state: AgentSkillState; readonly path: string; }
export interface GuidanceAgentStatus {
  readonly id: string; readonly name: string; readonly supported: boolean; readonly state: GuidanceAgentState;
  readonly reason: string; readonly actionHint: string | null;
  readonly reasonCode?: GuidanceReasonCode;
  readonly reasonParams?: Readonly<Record<string, string | number>>;
  readonly actionHintCode?: GuidanceActionHintCode | null;
  readonly actionHintParams?: Readonly<Record<string, string | number>>;
  readonly configPaths: readonly GuidanceConfigPathStatus[];
  readonly skill?: AgentSkillStatus;
}
export interface GuidanceStatusPayload { readonly enabled: boolean; readonly agents: readonly GuidanceAgentStatus[]; }
export interface GuidanceHookLauncher { readonly interp: string; readonly entry: string; readonly electron: boolean; readonly path: string; }
export interface CodexHookSlot {
  readonly eventKey: "SessionStart" | "UserPromptSubmit"; readonly trustEvent: "session_start" | "user_prompt_submit";
  readonly groupIdx: number; readonly hookIdx: number; readonly identity: string;
}
export interface CodexHookTrustEntry { readonly enabled?: boolean; readonly trustedHash?: string; }
export interface CodexTrustReceipt {
  readonly state: "skipped" | "unchanged" | "granted" | "unconfirmed"; readonly reason?: string; readonly configPath?: string;
  readonly confirmed: readonly string[]; readonly disabled: readonly string[]; readonly unresolved: readonly string[]; readonly persistedOnly: readonly string[];
}

export const SUPPORTED_GUIDANCE_AGENTS: readonly GuidanceAgentId[] = ["claude", "antigravity", "codex", "opencode", "pi"];
export const OWLGATE_GUIDANCE_HOOK_KEY = "owlgate-guidance";
export const OWLGATE_GUIDANCE_TIMEOUT_SEC = 5;
export const CODEX_INERT_CMD_POSIX = ": # owlgate-guidance-removed";
export const CODEX_INERT_CMD_WIN32 = "rem owlgate-guidance-removed";

const OWLGATE_REMIND_MARKER_RE = /owlgate(?:(?:\.bundle)?\.mjs')? remind --client /;
const OWLGATE_REMOVED_MARKER = "owlgate-guidance-removed";
const POSIX_SAFE_QUOTED_PATH_RE = /^\/[^'\\\u0000-\u001f\u007f]*$/;
const HOOK_EVENT_SPECS = [
  { eventKey: "SessionStart", trustEvent: "session_start", event: "session_start" },
  { eventKey: "UserPromptSubmit", trustEvent: "user_prompt_submit", event: "turn_start" },
] as const;

export const isSupportedGuidanceAgent = (id: string): id is GuidanceAgentId => id === "claude" || id === "antigravity" || id === "codex" || id === "opencode" || id === "pi";
export const normalizeGuidanceAgentId = (raw: string): string => { const l = raw.trim().toLowerCase(); return l === "agy" || l === "antigravity" ? "antigravity" : l; };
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

const isString = (x: unknown): x is string => typeof x === "string";
const clonePlainObject = (v: Record<string, unknown>): Record<string, unknown> => { const p: unknown = JSON.parse(JSON.stringify(v)); return isPlainObject(p) ? p : {}; };
const isOwlgateHandler = (h: unknown, pred: (cmd: unknown) => boolean): h is Record<string, unknown> => isPlainObject(h) && pred(h["command"]);
const groupHas = (g: unknown, pred: (cmd: unknown) => boolean): boolean => isPlainObject(g) && Array.isArray(g["hooks"]) && g["hooks"].some((h) => isOwlgateHandler(h, pred));
const makeCommandHandler = (client: GuidanceClient, event: GuidanceEvent, platform: string, extra?: { readonly launcher?: GuidanceHookLauncher | undefined; readonly statusMessage?: string }): Record<string, unknown> => ({
  type: "command", command: buildGuidanceHookCommand(client, event, platform, extra?.launcher), timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC,
  ...(extra?.statusMessage ? { statusMessage: extra.statusMessage } : {}),
});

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
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { next: isPlainObject(raw) ? clonePlainObject(raw) : {}, changed: false };
  const next = clonePlainObject(raw), hooksObj = next["hooks"];
  if (!isPlainObject(hooksObj)) return { next, changed: false };
  let changed = false;
  for (const spec of HOOK_EVENT_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    const filtered: unknown[] = [];
    for (const group of groups) {
      const rawHooks = isPlainObject(group) ? group["hooks"] : null;
      if (!isPlainObject(group) || !Array.isArray(rawHooks)) { filtered.push(group); continue; }
      const kept = rawHooks.filter((h) => !isOwlgateHandler(h, isAnyOwlgateHookCommand));
      if (kept.length !== rawHooks.length) { changed = true; if (kept.length > 0) filtered.push({ ...group, hooks: kept }); }
      else filtered.push(group);
    }
    if (filtered.length === 0) delete hooksObj[spec.eventKey]; else hooksObj[spec.eventKey] = filtered;
  }
  return { next, changed };
}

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

export function removeCodexHooks(raw: unknown, platform: string): { readonly next: Record<string, unknown>; readonly changed: boolean; readonly preservedInertSlots: number } {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { next: isPlainObject(raw) ? clonePlainObject(raw) : {}, changed: false, preservedInertSlots: 0 };
  const next = clonePlainObject(raw), hooksObj = next["hooks"];
  if (!isPlainObject(hooksObj)) return { next, changed: false, preservedInertSlots: 0 };
  let changed = false, preservedInertSlots = 0;
  const inertHandler = { type: "command", command: platform === "win32" ? CODEX_INERT_CMD_WIN32 : CODEX_INERT_CMD_POSIX, timeout: 1, statusMessage: "OwlGate guidance (removed)" };
  for (const spec of HOOK_EVENT_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    const arr = [...groups];
    for (let i = 0; i < arr.length; i++) {
      const group = arr[i], rawHooks = isPlainObject(group) ? group["hooks"] : null;
      if (!isPlainObject(group) || !Array.isArray(rawHooks)) continue;
      let mutated = false;
      const updated = rawHooks.map((h) => (isOwlgateHandler(h, isActiveOwlgateHookCommand) ? ((changed = mutated = true), { ...inertHandler }) : h));
      if (updated.some((h) => !isOwlgateHandler(h, isAnyOwlgateHookCommand))) {
        while (updated.length > 0 && isOwlgateHandler(updated[updated.length - 1], isRemovedOwlgateHookCommand)) { updated.pop(); changed = mutated = true; }
      }
      if (mutated) arr[i] = { ...group, hooks: updated };
    }
    const isInertOnly = (g: unknown) => isPlainObject(g) && Array.isArray(g["hooks"]) && g["hooks"].length > 0 && g["hooks"].every((h) => isOwlgateHandler(h, isRemovedOwlgateHookCommand));
    while (arr.length > 0 && isInertOnly(arr[arr.length - 1])) { arr.pop(); changed = true; }
    for (const g of arr) { const gh = isPlainObject(g) ? g["hooks"] : null; if (Array.isArray(gh)) for (const h of gh) if (isOwlgateHandler(h, isRemovedOwlgateHookCommand)) preservedInertSlots += 1; }
    if (arr.length === 0) delete hooksObj[spec.eventKey]; else hooksObj[spec.eventKey] = arr;
  }
  return { next, changed, preservedInertSlots };
}

const HOOKS_STATE_ENTRY_RE = /^\[\s*(?:hooks|"hooks"|'hooks')\s*\.\s*(?:state|"state"|'state')\s*\.\s*(?:"((?:[^"\\]|\\.)+)"|'([^']+)')\s*\](?:\s*#.*)?$/;
const HOOKS_STATE_TABLE_RE = /^\[\s*(?:hooks|"hooks"|'hooks')\s*\.\s*(?:state|"state"|'state')\s*\](?:\s*#.*)?$/;
const INLINE_TRUST_RE = /^(?:"((?:[^"\\]|\\.)+)"|'([^']+)')\s*=\s*\{(.*)\}(?:\s*#.*)?$/;
const INLINE_ENABLED_RE = /(?:^|,)\s*(?:enabled|"enabled"|'enabled')\s*=\s*(true|false)(?=\s*(?:,|$))/;
const INLINE_HASH_RE = /(?:^|,)\s*(?:trusted_hash|"trusted_hash"|'trusted_hash')\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')(?=\s*(?:,|$))/;
const pickTomlStr = (m: RegExpMatchArray, i = 1): string | undefined => (m[i] !== undefined ? m[i]!.replace(/\\([\\"])/g, "$1") : m[i + 1]);

export function parseCodexHookTrustState(tomlText: string): ReadonlyMap<string, CodexHookTrustEntry> {
  const out = new Map<string, CodexHookTrustEntry>();
  let currentKey: string | null = null, inTable = false, enabled: boolean | undefined, trustedHash: string | undefined;
  const flush = () => { if (currentKey !== null) out.set(currentKey, { ...(enabled !== undefined ? { enabled } : {}), ...(trustedHash !== undefined ? { trustedHash } : {}) }); };
  for (const rawLine of tomlText.split(/\r?\n/)) {
    const t = rawLine.trim();
    if (!t || t.startsWith("#")) continue;
    if (t.startsWith("[")) {
      flush(); currentKey = null; inTable = false; enabled = undefined; trustedHash = undefined;
      const em = t.match(HOOKS_STATE_ENTRY_RE);
      if (em) currentKey = pickTomlStr(em) ?? null; else if (HOOKS_STATE_TABLE_RE.test(t)) inTable = true;
      continue;
    }
    if (inTable) {
      const im = t.match(INLINE_TRUST_RE), key = im ? pickTomlStr(im) : undefined;
      if (im && key) {
        const body = im[3] ?? "", en = body.match(INLINE_ENABLED_RE), th = body.match(INLINE_HASH_RE), h = th ? pickTomlStr(th) : undefined;
        out.set(key, { ...(en ? { enabled: en[1] === "true" } : {}), ...(h !== undefined ? { trustedHash: h } : {}) });
      }
      continue;
    }
    if (currentKey !== null) {
      const en = t.match(/^(?:enabled|"enabled"|'enabled')\s*=\s*(true|false)(?:\s*#.*)?$/);
      if (en) enabled = en[1] === "true";
      else { const th = t.match(/^(?:trusted_hash|"trusted_hash"|'trusted_hash')\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')(?:\s*#.*)?$/); if (th) trustedHash = pickTomlStr(th); }
    }
  }
  flush();
  return out;
}

export function formatCodexTrustReceipt(r: CodexTrustReceipt): string[] {
  const lines: string[] = [], allDisabled = r.disabled.length > 0 && r.confirmed.length === 0 && r.unresolved.length === 0 && r.persistedOnly.length === 0;
  switch (r.state) {
    case "granted": lines.push(`Codex hooks auto-trusted${r.configPath ? `: ${r.configPath}` : ""}`); break;
    case "unchanged": if (!allDisabled) lines.push("Codex hooks already trusted"); break;
    case "skipped": lines.push(`Codex auto-trust skipped (${r.reason ?? "unknown reason"}); run /hooks in Codex to confirm trust`); break;
    case "unconfirmed": lines.push(`Codex auto-trust unconfirmed (${r.reason ?? "re-check failed"}); run /hooks in Codex to inspect`, ...r.persistedOnly.map((k) => `  written but unconfirmed: ${k}`), ...r.unresolved.map((k) => `  unconfirmed: ${k}`)); break;
    default: assertNever(r.state, "unexpected CodexTrustReceipt.state");
  }
  for (const k of r.disabled) lines.push(`Codex hook explicitly disabled (not auto-enabled): ${k}`);
  return lines;
}

export function parseCodexTrustReceipt(raw: unknown): CodexTrustReceipt | null {
  if (!isPlainObject(raw)) return null;
  const state = raw["state"];
  if (state !== "skipped" && state !== "unchanged" && state !== "granted" && state !== "unconfirmed") return null;
  const strs = (v: unknown): string[] | null => (Array.isArray(v) && v.every(isString) ? v : null);
  const confirmed = strs(raw["confirmed"]), disabled = strs(raw["disabled"]), unresolved = strs(raw["unresolved"]), persistedOnly = strs(raw["persistedOnly"]);
  if (!confirmed || !disabled || !unresolved || !persistedOnly) return null;
  return { state, ...(typeof raw["reason"] === "string" ? { reason: raw["reason"] } : {}), ...(typeof raw["configPath"] === "string" ? { configPath: raw["configPath"] } : {}), confirmed, disabled, unresolved, persistedOnly };
}

export function codexSlotsTrust(hooksJsonPath: string, slots: readonly CodexHookSlot[], state: ReadonlyMap<string, CodexHookTrustEntry>, hashOf: (identity: string) => string): CodexSlotsTrust {
  if (slots.length === 0) return "untrusted";
  let allTrusted = true;
  for (const s of slots) {
    const entry = state.get(`${hooksJsonPath}:${s.trustEvent}:${s.groupIdx}:${s.hookIdx}`);
    if (entry?.enabled === false) return "disabled";
    if (entry?.trustedHash !== hashOf(s.identity)) allTrusted = false;
  }
  return allTrusted ? "trusted" : "untrusted";
}

export function summarizeAgentGuidanceStatus(input: { readonly id: string; readonly name: string; readonly guidanceEnabled: boolean; readonly configPaths: readonly GuidanceConfigPathStatus[] }): GuidanceAgentStatus {
  const id = normalizeGuidanceAgentId(input.id), paths = input.configPaths;
  const mk = (
    state: GuidanceAgentState,
    reason: string,
    actionHint: string | null,
    opts: {
      readonly supported?: boolean;
      readonly reasonParams?: Readonly<Record<string, string | number>>;
      readonly actionHintCode?: GuidanceActionHintCode | null;
      readonly actionHintParams?: Readonly<Record<string, string | number>>;
    } = {},
  ): GuidanceAgentStatus => {
    const supported = opts.supported ?? true;
    return {
      id,
      name: input.name,
      supported,
      state,
      reason,
      reasonCode: state,
      ...(opts.reasonParams ? { reasonParams: opts.reasonParams } : {}),
      actionHint,
      actionHintCode: opts.actionHintCode ?? null,
      ...(opts.actionHintParams ? { actionHintParams: opts.actionHintParams } : {}),
      configPaths: supported ? paths : [],
    };
  };
  if (!isSupportedGuidanceAgent(id)) return mk("unsupported", "Auto-guidance is not supported for this agent yet (use the global owlgate skill and push guard)", null, { supported: false, actionHintCode: null });
  const installed = paths.filter((p) => p.installed).length;
  if (paths.length === 0 || installed === 0) return mk("not_installed", "OwlGate guidance hook is not installed", `Run owlgate guidance install --agent ${id}`, { actionHintCode: "install", actionHintParams: { id } });
  if (installed < paths.length) return mk("partial", `Hook installed in ${installed}/${paths.length} config files; some copies are missing`, `Run owlgate guidance install --agent ${id}`, { reasonParams: { installed, total: paths.length }, actionHintCode: "partial", actionHintParams: { id } });
  if (id === "codex" && paths.some((p) => p.disabled === true)) return mk("disabled_by_user", "OwlGate hook is explicitly disabled in Codex (enabled = false)", "Run /hooks in Codex to enable the OwlGate hook", { actionHintCode: "disabled_by_user" });
  if (id === "codex" && paths.some((p) => p.trusted === false)) return mk("needs_trust", "Codex hook written; awaiting first-time trust confirmation", "Run /hooks in Codex to trust the OwlGate hook", { actionHintCode: "needs_trust" });
  if (!input.guidanceEnabled) return mk("paused_by_switch", "Hook installed, but global guidance switch is off", "Run owlgate guidance on", { actionHintCode: "paused_by_switch" });
  return mk("active", "Active (reminds on session start, after compaction, and on turn start as needed)", null, { actionHintCode: null });
}

export const isOwlgateSpecPrompt = (text: string | null | undefined): boolean =>
  Boolean(text && (((text.includes("owlgate/cases/") || text.includes("owlgate\\cases\\")) && text.includes("conclusion_path")) || text.includes("# OwlGate Oracle") || text.includes("# OwlGate Reviewer")));

const PLAN_THRESHOLD_NOTE = "This is the default threshold: one set in the repository's instructions, or else in the user's, replaces it. Plan confirmation and required plan evidence still apply.";

export const buildSessionStartPrimerText = (): string => [
  "[OwlGate Workflow Reminder]",
  `- Before editing non-doc source code (except trivial 1-2 line fixes), write a concise plan outside the repo and run \`owlgate oracle plan <plan-file.md>\` for \`APPROVE\`; skip directly if the user explicitly says so. ${PLAN_THRESHOLD_NOTE}`,
  "- Before pushing or opening a PR, run `owlgate review` for `PASS`; do not run `--skip` without explicit user authorization.",
].join("\n");

export const buildMissingPlanReminderText = (branch: string | null): string =>
  `[OwlGate Reminder] ${branch ? `Branch \`${branch}\`` : "Current branch"} has no approved \`owlgate oracle plan\` record yet. For non-trivial changes (>1-2 lines), write a concise plan and run \`owlgate oracle plan <plan-file.md>\` for \`APPROVE\` before coding. ${PLAN_THRESHOLD_NOTE}`;

export const buildUnreviewedCommitsReminderText = (branch: string | null, headSha7: string): string =>
  `[OwlGate Reminder] ${branch ? `Branch \`${branch}\` ` : ""}HEAD \`${headSha7}\` has no passing \`owlgate review\` record; run \`owlgate review\` before pushing or opening a PR.`;

export function formatHookRemindOutput(client: GuidanceClient, event: GuidanceEvent, text: string | null): string {
  if (!text?.trim()) return "{}\n";
  switch (client) {
    case "opencode": case "pi": return `${JSON.stringify({ text })}\n`;
    case "agy": return `${JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }], ...(event === "session_start" ? {} : { terminationBehavior: "" }) })}\n`;
    case "claude": case "codex": {
      const hookEventName = event === "session_start" ? "SessionStart" : event === "turn_start" ? "UserPromptSubmit" : assertNever(event, "unexpected GuidanceEvent");
      return `${JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: text } })}\n`;
    }
    default: return assertNever(client, "unexpected GuidanceClient");
  }
}
