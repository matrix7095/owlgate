export {
  buildOpenCodeGuidancePluginSource,
  inspectOpenCodePluginSource,
  OWLGATE_OPENCODE_PLUGIN_FILENAME,
  OWLGATE_OPENCODE_PLUGIN_ID,
  OWLGATE_OPENCODE_PLUGIN_MARKER,
  OWLGATE_OPENCODE_PLUGIN_VERSION,
} from "./opencode-guidance-plugin.js";

export type GuidanceAgentId = "claude" | "antigravity" | "codex" | "opencode";
export type GuidanceClient = "claude" | "codex" | "agy" | "opencode";
export type GuidanceEvent = "session_start" | "turn_start";

export type GuidanceAgentState =
  | "active"
  | "paused_by_switch"
  | "not_installed"
  | "partial"
  | "needs_trust"
  | "disabled_by_user"
  | "unsupported";

export interface GuidanceConfigPathStatus {
  readonly path: string;
  readonly installed: boolean;
  readonly trusted?: boolean;
  readonly disabled?: boolean;
}

export interface GuidanceAgentStatus {
  readonly id: string;
  readonly name: string;
  readonly supported: boolean;
  readonly state: GuidanceAgentState;
  readonly reason: string;
  readonly actionHint: string | null;
  readonly configPaths: readonly GuidanceConfigPathStatus[];
}

export interface GuidanceStatusPayload {
  readonly enabled: boolean;
  readonly agents: readonly GuidanceAgentStatus[];
}

export interface GuidanceHookLauncher {
  readonly interp: string;
  readonly entry: string;
  readonly electron: boolean;
  readonly path: string;
}

export interface CodexHookSlot {
  readonly eventKey: "SessionStart" | "UserPromptSubmit";
  readonly trustEvent: "session_start" | "user_prompt_submit";
  readonly groupIdx: number;
  readonly hookIdx: number;
  readonly identity: string;
}

export interface CodexHookTrustEntry {
  readonly enabled?: boolean;
  readonly trustedHash?: string;
}

export interface CodexTrustReceipt {
  readonly state: "skipped" | "unchanged" | "granted" | "unconfirmed";
  readonly reason?: string;
  readonly configPath?: string;
  readonly confirmed: readonly string[];
  readonly disabled: readonly string[];
  readonly unresolved: readonly string[];
  readonly persistedOnly: readonly string[];
}

export type CodexSlotsTrust = "trusted" | "untrusted" | "disabled";

export const SUPPORTED_GUIDANCE_AGENTS: readonly GuidanceAgentId[] = ["claude", "antigravity", "codex", "opencode"];
export const OWLGATE_GUIDANCE_HOOK_KEY = "owlgate-guidance";
export const OWLGATE_GUIDANCE_TIMEOUT_SEC = 5;
export const CODEX_INERT_CMD_POSIX = ": # owlgate-guidance-removed";
export const CODEX_INERT_CMD_WIN32 = "rem owlgate-guidance-removed";

const OWLGATE_REMIND_MARKER_RE = /owlgate(?:(?:\.bundle)?\.mjs')? remind --client /;
const OWLGATE_REMOVED_MARKER = "owlgate-guidance-removed";
const POSIX_SAFE_QUOTED_PATH_RE = /^\/[^'\\\u0000-\u001f\u007f]*$/;

const HOOK_EVENT_SPECS: readonly {
  readonly eventKey: "SessionStart" | "UserPromptSubmit";
  readonly trustEvent: "session_start" | "user_prompt_submit";
  readonly event: GuidanceEvent;
}[] = [
  { eventKey: "SessionStart", trustEvent: "session_start", event: "session_start" },
  { eventKey: "UserPromptSubmit", trustEvent: "user_prompt_submit", event: "turn_start" },
];

export const isSupportedGuidanceAgent = (id: string): id is GuidanceAgentId =>
  id === "claude" || id === "antigravity" || id === "codex" || id === "opencode";

export function normalizeGuidanceAgentId(raw: string): string {
  const lower = raw.trim().toLowerCase();
  return lower === "agy" || lower === "antigravity" ? "antigravity" : lower;
}

export const agentIdToRemindClient = (agentId: GuidanceAgentId): GuidanceClient =>
  agentId === "antigravity" ? "agy" : agentId;

export const isPosixSafeLauncherPath = (p: string): boolean => POSIX_SAFE_QUOTED_PATH_RE.test(p);

export function buildGuidanceHookCommand(
  client: GuidanceClient,
  event: GuidanceEvent,
  platform: string,
  launcher?: GuidanceHookLauncher,
): string {
  if (launcher && platform !== "win32") {
    if (
      !isPosixSafeLauncherPath(launcher.interp) ||
      !isPosixSafeLauncherPath(launcher.entry) ||
      !launcher.path.split(":").every(isPosixSafeLauncherPath)
    ) {
      throw new Error("launcher paths must be absolute and free of quotes, backslashes and control characters");
    }
    const env = `${launcher.electron ? "ELECTRON_RUN_AS_NODE=1 " : ""}PATH='${launcher.path}' `;
    const run = `${env}'${launcher.interp}' '${launcher.entry}' remind --client ${client} --event ${event}`;
    return `[ "\${OWLGATE_ACTIVE:-}" = "1" ] && printf '{}\\n' || { [ -x '${launcher.interp}' ] && [ -f '${launcher.entry}' ] && ${run} || printf '{}\\n'; }`;
  }
  const baseCmd = `owlgate remind --client ${client} --event ${event}`;
  if (platform === "win32") {
    return client === "agy"
      ? `if "%OWLGATE_ACTIVE%"=="1" (echo {}) else (where owlgate >nul 2>nul && ${baseCmd} || echo {})`
      : baseCmd;
  }
  return `[ "\${OWLGATE_ACTIVE:-}" = "1" ] && printf '{}\\n' || { command -v owlgate >/dev/null 2>&1 && ${baseCmd} || printf '{}\\n'; }`;
}

export const isActiveOwlgateHookCommand = (cmd: unknown): boolean =>
  typeof cmd === "string" && OWLGATE_REMIND_MARKER_RE.test(cmd);

export const isRemovedOwlgateHookCommand = (cmd: unknown): boolean =>
  typeof cmd === "string" && cmd.includes(OWLGATE_REMOVED_MARKER);

export const isAnyOwlgateHookCommand = (cmd: unknown): boolean =>
  isActiveOwlgateHookCommand(cmd) || isRemovedOwlgateHookCommand(cmd);

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

const cloneJson = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const isOwlgateHandler = (h: unknown, pred: (cmd: unknown) => boolean): h is Record<string, unknown> =>
  isPlainObject(h) && pred(h["command"]);

function groupContainsPredicate(group: unknown, pred: (cmd: unknown) => boolean): boolean {
  return isPlainObject(group) && Array.isArray(group["hooks"]) && group["hooks"].some((h) => isOwlgateHandler(h, pred));
}

function makeCommandHandler(
  client: GuidanceClient,
  event: GuidanceEvent,
  platform: string,
  extra?: { readonly launcher?: GuidanceHookLauncher | undefined; readonly statusMessage?: string },
): Record<string, unknown> {
  return {
    type: "command",
    command: buildGuidanceHookCommand(client, event, platform, extra?.launcher),
    timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC,
    ...(extra?.statusMessage ? { statusMessage: extra.statusMessage } : {}),
  };
}

export function inspectAntigravityHooks(raw: unknown): { readonly installed: boolean } {
  if (!isPlainObject(raw)) return { installed: false };
  const entry = raw[OWLGATE_GUIDANCE_HOOK_KEY];
  if (!isPlainObject(entry) || entry["enabled"] === false) return { installed: false };
  const hasActive = (v: unknown) => Array.isArray(v) && v.some((h) => isOwlgateHandler(h, isActiveOwlgateHookCommand));
  return { installed: hasActive(entry["SessionStart"]) && hasActive(entry["PreInvocation"]) };
}

export function mergeAntigravityHooks(raw: unknown, platform: string): Record<string, unknown> {
  const next = isPlainObject(raw) ? cloneJson(raw) : {};
  next[OWLGATE_GUIDANCE_HOOK_KEY] = {
    SessionStart: [makeCommandHandler("agy", "session_start", platform)],
    PreInvocation: [makeCommandHandler("agy", "turn_start", platform)],
  };
  return next;
}

export function removeAntigravityHooks(
  raw: unknown,
): { readonly next: Record<string, unknown>; readonly changed: boolean } {
  if (!isPlainObject(raw)) return { next: {}, changed: false };
  const next = cloneJson(raw);
  if (!(OWLGATE_GUIDANCE_HOOK_KEY in next)) return { next, changed: false };
  delete next[OWLGATE_GUIDANCE_HOOK_KEY];
  return { next, changed: true };
}

export function inspectClaudeSettingsHooks(raw: unknown): { readonly installed: boolean } {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { installed: false };
  const hooksObj = raw["hooks"];
  return {
    installed: HOOK_EVENT_SPECS.every((spec) => {
      const groups = hooksObj[spec.eventKey];
      return Array.isArray(groups) && groups.some((g) => groupContainsPredicate(g, isActiveOwlgateHookCommand));
    }),
  };
}

export function mergeClaudeSettingsHooks(raw: unknown, platform: string): Record<string, unknown> {
  const next = isPlainObject(raw) ? cloneJson(raw) : {};
  const hooksObj = isPlainObject(next["hooks"]) ? { ...next["hooks"] } : {};
  for (const spec of HOOK_EVENT_SPECS) {
    const existing = Array.isArray(hooksObj[spec.eventKey]) ? [...(hooksObj[spec.eventKey] as unknown[])] : [];
    const newHandler = makeCommandHandler("claude", spec.event, platform);
    const idx = existing.findIndex((g) => groupContainsPredicate(g, isAnyOwlgateHookCommand));
    if (idx >= 0) {
      const group = existing[idx] as Record<string, unknown>;
      const origHooks = Array.isArray(group["hooks"]) ? (group["hooks"] as unknown[]) : [];
      let replaced = false;
      const updatedHooks: unknown[] = [];
      for (const h of origHooks) {
        if (isOwlgateHandler(h, isAnyOwlgateHookCommand)) {
          if (!replaced) {
            updatedHooks.push(newHandler);
            replaced = true;
          }
        } else {
          updatedHooks.push(h);
        }
      }
      if (!replaced) updatedHooks.push(newHandler);
      existing[idx] = { ...group, hooks: updatedHooks };
    } else {
      existing.push({ hooks: [newHandler] });
    }
    hooksObj[spec.eventKey] = existing;
  }
  next["hooks"] = hooksObj;
  return next;
}

export function removeClaudeSettingsHooks(
  raw: unknown,
): { readonly next: Record<string, unknown>; readonly changed: boolean } {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) {
    return { next: isPlainObject(raw) ? cloneJson(raw) : {}, changed: false };
  }
  const next = cloneJson(raw);
  const hooksObj = next["hooks"] as Record<string, unknown>;
  let changed = false;
  for (const spec of HOOK_EVENT_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    const filtered: unknown[] = [];
    for (const group of groups) {
      if (!isPlainObject(group) || !Array.isArray(group["hooks"])) {
        filtered.push(group);
        continue;
      }
      const origHooks = group["hooks"] as unknown[];
      const keptHooks = origHooks.filter((h) => !isOwlgateHandler(h, isAnyOwlgateHookCommand));
      if (keptHooks.length !== origHooks.length) {
        changed = true;
        if (keptHooks.length > 0) filtered.push({ ...group, hooks: keptHooks });
      } else {
        filtered.push(group);
      }
    }
    if (filtered.length === 0) delete hooksObj[spec.eventKey];
    else hooksObj[spec.eventKey] = filtered;
  }
  return { next, changed };
}

function sortKeysDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (isPlainObject(v)) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) out[k] = sortKeysDeep(v[k]);
    return out;
  }
  return v;
}

export function codexHookIdentity(
  trustEvent: CodexHookSlot["trustEvent"],
  group: Record<string, unknown>,
  handler: Record<string, unknown>,
): string {
  const rawTimeout = typeof handler["timeout"] === "number" ? handler["timeout"] : 600;
  const h: Record<string, unknown> = {
    type: typeof handler["type"] === "string" ? handler["type"] : "command",
    command: handler["command"],
    timeout: Math.max(1, rawTimeout),
    async: handler["async"] === true,
    ...(typeof handler["statusMessage"] === "string" ? { statusMessage: handler["statusMessage"] } : {}),
  };
  const identity: Record<string, unknown> = {
    event_name: trustEvent,
    hooks: [h],
    ...(trustEvent === "session_start" && typeof group["matcher"] === "string" ? { matcher: group["matcher"] } : {}),
  };
  return JSON.stringify(sortKeysDeep(identity));
}

export function inspectCodexHooks(
  raw: unknown,
): { readonly installed: boolean; readonly slots: readonly CodexHookSlot[] } {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { installed: false, slots: [] };
  const hooksObj = raw["hooks"];
  const slots: CodexHookSlot[] = [];
  let matchedEvents = 0;
  for (const spec of HOOK_EVENT_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    let foundEvent = false;
    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const group = groups[gIdx];
      if (!isPlainObject(group) || !Array.isArray(group["hooks"])) continue;
      const handlers = group["hooks"] as unknown[];
      for (let hIdx = 0; hIdx < handlers.length; hIdx++) {
        const h = handlers[hIdx];
        if (isOwlgateHandler(h, isActiveOwlgateHookCommand)) {
          slots.push({
            eventKey: spec.eventKey,
            trustEvent: spec.trustEvent,
            groupIdx: gIdx,
            hookIdx: hIdx,
            identity: codexHookIdentity(spec.trustEvent, group, h),
          });
          foundEvent = true;
        }
      }
    }
    if (foundEvent) matchedEvents += 1;
  }
  return { installed: matchedEvents === HOOK_EVENT_SPECS.length, slots };
}

export const mergeCodexHooks = (
  raw: unknown,
  platform: string,
  launcher?: GuidanceHookLauncher,
): Record<string, unknown> => mergeCodexHooksWithSlots(raw, platform, launcher).next;

export function mergeCodexHooksWithSlots(
  raw: unknown,
  platform: string,
  launcher?: GuidanceHookLauncher,
): { readonly next: Record<string, unknown>; readonly slots: readonly CodexHookSlot[] } {
  const slots: CodexHookSlot[] = [];
  const next = isPlainObject(raw) ? cloneJson(raw) : {};
  const hooksObj = isPlainObject(next["hooks"]) ? { ...next["hooks"] } : {};
  for (const spec of HOOK_EVENT_SPECS) {
    const existing = Array.isArray(hooksObj[spec.eventKey]) ? [...(hooksObj[spec.eventKey] as unknown[])] : [];
    const newHandler = makeCommandHandler("codex", spec.event, platform, {
      launcher,
      statusMessage: "OwlGate guidance",
    });
    let groupIdx: number;
    let hookIdx: number;
    const idx = existing.findIndex((g) => groupContainsPredicate(g, isAnyOwlgateHookCommand));
    if (idx >= 0) {
      const group = existing[idx] as Record<string, unknown>;
      const origHooks = Array.isArray(group["hooks"]) ? [...(group["hooks"] as unknown[])] : [];
      const activeIdx = origHooks.findIndex((h) => isOwlgateHandler(h, isActiveOwlgateHookCommand));
      const targetIdx =
        activeIdx >= 0 ? activeIdx : origHooks.findIndex((h) => isOwlgateHandler(h, isRemovedOwlgateHookCommand));
      if (targetIdx >= 0) {
        origHooks[targetIdx] = newHandler;
        hookIdx = targetIdx;
      } else {
        origHooks.push(newHandler);
        hookIdx = origHooks.length - 1;
      }
      existing[idx] = { ...group, hooks: origHooks };
      groupIdx = idx;
    } else {
      existing.push({ hooks: [newHandler] });
      groupIdx = existing.length - 1;
      hookIdx = 0;
    }
    hooksObj[spec.eventKey] = existing;
    slots.push({
      eventKey: spec.eventKey,
      trustEvent: spec.trustEvent,
      groupIdx,
      hookIdx,
      identity: codexHookIdentity(spec.trustEvent, existing[groupIdx] as Record<string, unknown>, newHandler),
    });
  }
  next["hooks"] = hooksObj;
  return { next, slots };
}

export function removeCodexHooks(
  raw: unknown,
  platform: string,
): { readonly next: Record<string, unknown>; readonly changed: boolean; readonly preservedInertSlots: number } {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) {
    return { next: isPlainObject(raw) ? cloneJson(raw) : {}, changed: false, preservedInertSlots: 0 };
  }
  const next = cloneJson(raw);
  const hooksObj = next["hooks"] as Record<string, unknown>;
  let changed = false;
  let preservedInertSlots = 0;
  const inertHandler = {
    type: "command",
    command: platform === "win32" ? CODEX_INERT_CMD_WIN32 : CODEX_INERT_CMD_POSIX,
    timeout: 1,
    statusMessage: "OwlGate guidance (removed)",
  };

  for (const spec of HOOK_EVENT_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    const arr = [...groups];

    for (let i = 0; i < arr.length; i++) {
      const group = arr[i];
      if (!isPlainObject(group) || !Array.isArray(group["hooks"])) continue;
      let groupMutated = false;
      const updatedHooks = (group["hooks"] as unknown[]).map((h) => {
        if (isOwlgateHandler(h, isActiveOwlgateHookCommand)) {
          changed = true;
          groupMutated = true;
          return { ...inertHandler };
        }
        return h;
      });
      if (updatedHooks.some((h) => !isOwlgateHandler(h, isAnyOwlgateHookCommand))) {
        while (
          updatedHooks.length > 0 &&
          isOwlgateHandler(updatedHooks[updatedHooks.length - 1], isRemovedOwlgateHookCommand)
        ) {
          updatedHooks.pop();
          changed = true;
          groupMutated = true;
        }
      }
      if (groupMutated) arr[i] = { ...group, hooks: updatedHooks };
    }

    const isInertOnlyGroup = (g: unknown): boolean =>
      isPlainObject(g) &&
      Array.isArray(g["hooks"]) &&
      g["hooks"].length > 0 &&
      g["hooks"].every((h) => isOwlgateHandler(h, isRemovedOwlgateHookCommand));
    while (arr.length > 0 && isInertOnlyGroup(arr[arr.length - 1])) {
      arr.pop();
      changed = true;
    }

    for (const g of arr) {
      if (!isPlainObject(g) || !Array.isArray(g["hooks"])) continue;
      for (const h of g["hooks"] as unknown[]) {
        if (isOwlgateHandler(h, isRemovedOwlgateHookCommand)) preservedInertSlots += 1;
      }
    }
    if (arr.length === 0) delete hooksObj[spec.eventKey];
    else hooksObj[spec.eventKey] = arr;
  }

  return { next, changed, preservedInertSlots };
}

const HOOKS_STATE_ENTRY_HEADER_RE =
  /^\[\s*(?:hooks|"hooks"|'hooks')\s*\.\s*(?:state|"state"|'state')\s*\.\s*(?:"((?:[^"\\]|\\.)+)"|'([^']+)')\s*\](?:\s*#.*)?$/;
const HOOKS_STATE_TABLE_HEADER_RE =
  /^\[\s*(?:hooks|"hooks"|'hooks')\s*\.\s*(?:state|"state"|'state')\s*\](?:\s*#.*)?$/;
const INLINE_TRUST_ENTRY_RE = /^(?:"((?:[^"\\]|\\.)+)"|'([^']+)')\s*=\s*\{(.*)\}(?:\s*#.*)?$/;
const INLINE_ENABLED_RE = /(?:^|,)\s*(?:enabled|"enabled"|'enabled')\s*=\s*(true|false)(?=\s*(?:,|$))/;
const INLINE_TRUSTED_HASH_RE =
  /(?:^|,)\s*(?:trusted_hash|"trusted_hash"|'trusted_hash')\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')(?=\s*(?:,|$))/;

function unescapeTomlBasicString(raw: string): string {
  return raw.replace(/\\([\\"])/g, "$1");
}

export function parseCodexHookTrustState(tomlText: string): ReadonlyMap<string, CodexHookTrustEntry> {
  const out = new Map<string, CodexHookTrustEntry>();
  let currentKey: string | null = null;
  let inHooksStateTable = false;
  let enabled: boolean | undefined;
  let trustedHash: string | undefined;

  const flush = () => {
    if (currentKey !== null) {
      out.set(currentKey, {
        ...(enabled !== undefined ? { enabled } : {}),
        ...(trustedHash !== undefined ? { trustedHash } : {}),
      });
    }
  };

  for (const rawLine of tomlText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed.startsWith("[")) {
      flush();
      currentKey = null;
      inHooksStateTable = false;
      enabled = undefined;
      trustedHash = undefined;
      const entryMatch = trimmed.match(HOOKS_STATE_ENTRY_HEADER_RE);
      if (entryMatch) {
        currentKey = entryMatch[1] !== undefined ? unescapeTomlBasicString(entryMatch[1]) : (entryMatch[2] ?? null);
      } else if (HOOKS_STATE_TABLE_HEADER_RE.test(trimmed)) {
        inHooksStateTable = true;
      }
      continue;
    }
    if (inHooksStateTable) {
      const inlineMatch = trimmed.match(INLINE_TRUST_ENTRY_RE);
      if (inlineMatch) {
        const key = inlineMatch[1] !== undefined ? unescapeTomlBasicString(inlineMatch[1]) : inlineMatch[2];
        const body = inlineMatch[3] ?? "";
        if (key) {
          const en = body.match(INLINE_ENABLED_RE);
          const th = body.match(INLINE_TRUSTED_HASH_RE);
          const parsedHash = th ? (th[1] !== undefined ? unescapeTomlBasicString(th[1]) : th[2]) : undefined;
          out.set(key, {
            ...(en ? { enabled: en[1] === "true" } : {}),
            ...(parsedHash !== undefined ? { trustedHash: parsedHash } : {}),
          });
        }
      }
      continue;
    }
    if (currentKey !== null) {
      const en = trimmed.match(/^(?:enabled|"enabled"|'enabled')\s*=\s*(true|false)(?:\s*#.*)?$/);
      if (en) enabled = en[1] === "true";
      else {
        const th = trimmed.match(
          /^(?:trusted_hash|"trusted_hash"|'trusted_hash')\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')(?:\s*#.*)?$/,
        );
        if (th) trustedHash = th[1] !== undefined ? unescapeTomlBasicString(th[1]) : th[2];
      }
    }
  }
  flush();
  return out;
}

export function formatCodexTrustReceipt(r: CodexTrustReceipt): string[] {
  const lines: string[] = [];
  const allDisabled =
    r.disabled.length > 0 && r.confirmed.length === 0 && r.unresolved.length === 0 && r.persistedOnly.length === 0;
  if (r.state === "granted") lines.push(`Codex 钩子已自动信任${r.configPath ? `：${r.configPath}` : ""}`);
  else if (r.state === "unchanged" && !allDisabled) lines.push("Codex 钩子已处于信任状态");
  else if (r.state === "skipped") lines.push(`Codex 自动信任未执行（${r.reason ?? "未知原因"}），请在 Codex 中运行 /hooks 确认信任`);
  else if (r.state === "unconfirmed") {
    lines.push(`Codex 自动信任未能确认（${r.reason ?? "复查未通过"}），请在 Codex 中运行 /hooks 检查`);
    for (const k of r.persistedOnly) lines.push(`  已写入但未确认：${k}`);
    for (const k of r.unresolved) lines.push(`  未确认：${k}`);
  }
  for (const k of r.disabled) lines.push(`Codex 钩子被显式禁用，未自动启用：${k}`);
  return lines;
}

export function guidanceActionMessage(
  label: string,
  receipt: CodexTrustReceipt | null,
  warnings: readonly string[],
): string {
  const detail = receipt ? formatCodexTrustReceipt(receipt).join("；") : (warnings[0] ?? "");
  return detail ? `${label}（${detail}）` : label;
}

export function parseCodexTrustReceipt(raw: unknown): CodexTrustReceipt | null {
  if (!isPlainObject(raw)) return null;
  const state = raw["state"];
  if (state !== "skipped" && state !== "unchanged" && state !== "granted" && state !== "unconfirmed") return null;
  const strs = (v: unknown): string[] | null =>
    Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;
  const confirmed = strs(raw["confirmed"]);
  const disabled = strs(raw["disabled"]);
  const unresolved = strs(raw["unresolved"]);
  const persistedOnly = strs(raw["persistedOnly"]);
  if (!confirmed || !disabled || !unresolved || !persistedOnly) return null;
  return {
    state,
    ...(typeof raw["reason"] === "string" ? { reason: raw["reason"] } : {}),
    ...(typeof raw["configPath"] === "string" ? { configPath: raw["configPath"] } : {}),
    confirmed,
    disabled,
    unresolved,
    persistedOnly,
  };
}

export function codexSlotsTrust(
  hooksJsonPath: string,
  slots: readonly CodexHookSlot[],
  state: ReadonlyMap<string, CodexHookTrustEntry>,
  hashOf: (identity: string) => string,
): CodexSlotsTrust {
  if (slots.length === 0) return "untrusted";
  let allTrusted = true;
  for (const slot of slots) {
    const entry = state.get(`${hooksJsonPath}:${slot.trustEvent}:${slot.groupIdx}:${slot.hookIdx}`);
    if (entry?.enabled === false) return "disabled";
    if (entry?.trustedHash !== hashOf(slot.identity)) allTrusted = false;
  }
  return allTrusted ? "trusted" : "untrusted";
}

export function summarizeAgentGuidanceStatus(input: {
  readonly id: string;
  readonly name: string;
  readonly guidanceEnabled: boolean;
  readonly configPaths: readonly GuidanceConfigPathStatus[];
}): GuidanceAgentStatus {
  const id = normalizeGuidanceAgentId(input.id);
  const paths = input.configPaths;
  const mk = (
    state: GuidanceAgentState,
    reason: string,
    actionHint: string | null,
    supported = true,
  ): GuidanceAgentStatus => ({
    id,
    name: input.name,
    supported,
    state,
    reason,
    actionHint,
    configPaths: supported ? paths : [],
  });

  if (!isSupportedGuidanceAgent(id)) {
    return mk("unsupported", "该 Agent 暂不支持自动提醒（可配合全局 owlgate Skill 与推送防线使用）", null, false);
  }
  const installedCount = paths.filter((p) => p.installed).length;
  if (paths.length === 0 || installedCount === 0) {
    return mk("not_installed", "尚未挂载 OwlGate 自动提醒钩子", `运行 owlgate guidance install --agent ${id}`);
  }
  if (installedCount < paths.length) {
    return mk(
      "partial",
      `已有 ${installedCount}/${paths.length} 个配置文件挂载钩子，部分配置副本缺失`,
      `点击「补齐」或运行 owlgate guidance install --agent ${id}`,
    );
  }
  if (id === "codex" && paths.some((p) => p.disabled === true)) {
    return mk(
      "disabled_by_user",
      "Codex 中 OwlGate 钩子被显式禁用（enabled = false），未自动启用",
      "如需启用，请在 Codex 中运行 /hooks 启用 OwlGate 钩子",
    );
  }
  if (id === "codex" && paths.some((p) => p.trusted === false)) {
    return mk("needs_trust", "已写入 Codex 钩子，等待用户首次确认信任", "请在 Codex 中运行 /hooks 确认信任 OwlGate 钩子");
  }
  if (!input.guidanceEnabled) {
    return mk("paused_by_switch", "钩子已安装，但全局提醒开关已关闭", "打开「启用自动提醒」开关或运行 owlgate guidance on");
  }
  return mk("active", "已生效（会话启动、压缩后与每轮开始按需提醒）", null);
}

export function isOwlgateSpecPrompt(text: string | null | undefined): boolean {
  if (!text) return false;
  return (
    ((text.includes("owlgate/cases/") || text.includes("owlgate\\cases\\")) && text.includes("conclusion_path")) ||
    text.includes("# OwlGate Oracle") ||
    text.includes("# OwlGate Reviewer")
  );
}

export function buildSessionStartPrimerText(): string {
  return [
    "[OwlGate 工作流提醒]",
    "- 修改非文档源码前（明显 1–2 行小修除外），先将简明方案写入仓库外临时文件并运行 `owlgate oracle plan <plan-file.md>` 获 `APPROVE`；用户明确说跳过时直接开工。",
    "- 提交推送或创建 PR 前，运行 `owlgate review` 获 `PASS`；未经用户明确授权不得擅自执行 `--skip`。",
  ].join("\n");
}

export function buildMissingPlanReminderText(branch: string | null): string {
  const label = branch ? `分支 \`${branch}\`` : "当前分支";
  return `[OwlGate 提醒] ${label}尚无已批准的 \`owlgate oracle plan\` 记录。若本次不是 1–2 行极小修改，建议先写简明方案并运行 \`owlgate oracle plan <plan-file.md>\` 获 \`APPROVE\` 后再继续编码。`;
}

export function buildUnreviewedCommitsReminderText(branch: string | null, headSha7: string): string {
  const label = branch ? `分支 \`${branch}\` 的 ` : "";
  return `[OwlGate 提醒] ${label}HEAD \`${headSha7}\` 尚无 \`owlgate review\` 通过记录，推送或创建 PR 前请先运行 \`owlgate review\`。`;
}

export function formatHookRemindOutput(client: GuidanceClient, event: GuidanceEvent, text: string | null): string {
  if (!text || !text.trim()) return "{}\n";
  if (client === "opencode") {
    return `${JSON.stringify({ text })}\n`;
  }
  if (client === "agy") {
    return `${JSON.stringify({
      injectSteps: [{ systemMessage: { systemMessage: text } }],
      ...(event === "session_start" ? {} : { terminationBehavior: "" }),
    })}\n`;
  }
  return `${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: event === "session_start" ? "SessionStart" : "UserPromptSubmit",
      additionalContext: text,
    },
  })}\n`;
}
