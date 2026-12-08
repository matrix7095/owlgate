export type GuidanceAgentId = "claude" | "antigravity" | "codex";
export type GuidanceClient = "claude" | "codex" | "agy";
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
  /** Codex only: the user explicitly set `enabled = false` for an OwlGate hook slot. */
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

export const SUPPORTED_GUIDANCE_AGENTS: readonly GuidanceAgentId[] = [
  "claude",
  "antigravity",
  "codex",
];

export const OWLGATE_GUIDANCE_HOOK_KEY = "owlgate-guidance";
export const OWLGATE_GUIDANCE_TIMEOUT_SEC = 5;
export const CODEX_INERT_CMD_POSIX = ": # owlgate-guidance-removed";
export const CODEX_INERT_CMD_WIN32 = "rem owlgate-guidance-removed";

// Matches the bare `owlgate remind` form and the pinned `'<interp>' '<.../owlgate[.bundle].mjs>' remind` form.
const OWLGATE_REMIND_MARKER_RE = /owlgate(?:(?:\.bundle)?\.mjs')? remind --client /;
const OWLGATE_REMOVED_MARKER = "owlgate-guidance-removed";

export function isSupportedGuidanceAgent(id: string): id is GuidanceAgentId {
  return id === "claude" || id === "antigravity" || id === "codex";
}

export function normalizeGuidanceAgentId(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === "agy" || lower === "antigravity") return "antigravity";
  return lower;
}

export function agentIdToRemindClient(agentId: GuidanceAgentId): GuidanceClient {
  return agentId === "antigravity" ? "agy" : agentId;
}

/** Absolute interpreter + OwlGate entry a Codex hook is pinned to (POSIX only). */
export interface GuidanceHookLauncher {
  readonly interp: string;
  readonly entry: string;
  readonly electron: boolean;
  /** PATH the reminder runs with (it shells out to git), so project PATH entries cannot inject tools. */
  readonly path: string;
}

const POSIX_SAFE_QUOTED_PATH_RE = /^\/[^'\\\u0000-\u001f\u007f]*$/;

export function isPosixSafeLauncherPath(p: string): boolean {
  return POSIX_SAFE_QUOTED_PATH_RE.test(p);
}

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
      !launcher.path.split(":").every((d) => isPosixSafeLauncherPath(d))
    ) {
      throw new Error("launcher paths must be absolute and free of quotes, backslashes and control characters");
    }
    const env = `${launcher.electron ? "ELECTRON_RUN_AS_NODE=1 " : ""}PATH='${launcher.path}' `;
    const run = `${env}'${launcher.interp}' '${launcher.entry}' remind --client ${client} --event ${event}`;
    return `[ "\${OWLGATE_ACTIVE:-}" = "1" ] && printf '{}\\n' || { [ -x '${launcher.interp}' ] && [ -f '${launcher.entry}' ] && ${run} || printf '{}\\n'; }`;
  }
  const baseCmd = `owlgate remind --client ${client} --event ${event}`;
  if (platform === "win32") {
    if (client === "agy") {
      return `if "%OWLGATE_ACTIVE%"=="1" (echo {}) else (where owlgate >nul 2>nul && ${baseCmd} || echo {})`;
    }
    return baseCmd;
  }
  return `[ "\${OWLGATE_ACTIVE:-}" = "1" ] && printf '{}\\n' || { command -v owlgate >/dev/null 2>&1 && ${baseCmd} || printf '{}\\n'; }`;
}

export function isActiveOwlgateHookCommand(cmd: unknown): boolean {
  return typeof cmd === "string" && OWLGATE_REMIND_MARKER_RE.test(cmd);
}

export function isRemovedOwlgateHookCommand(cmd: unknown): boolean {
  return typeof cmd === "string" && cmd.includes(OWLGATE_REMOVED_MARKER);
}

export function isAnyOwlgateHookCommand(cmd: unknown): boolean {
  return isActiveOwlgateHookCommand(cmd) || isRemovedOwlgateHookCommand(cmd);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function cloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function groupContainsPredicate(group: unknown, pred: (cmd: unknown) => boolean): boolean {
  if (!isPlainObject(group)) return false;
  const hooks = group["hooks"];
  if (!Array.isArray(hooks)) return false;
  return hooks.some((h) => isPlainObject(h) && pred(h["command"]));
}

// ---------------------------------------------------------------------------
// Antigravity (~/.gemini/config/hooks.json)
// ---------------------------------------------------------------------------

export function inspectAntigravityHooks(raw: unknown): { readonly installed: boolean } {
  if (!isPlainObject(raw)) return { installed: false };
  const entry = raw[OWLGATE_GUIDANCE_HOOK_KEY];
  if (!isPlainObject(entry) || entry["enabled"] === false) return { installed: false };
  const ss = entry["SessionStart"];
  const pi = entry["PreInvocation"];
  const hasSs =
    Array.isArray(ss) && ss.some((h) => isPlainObject(h) && isActiveOwlgateHookCommand(h["command"]));
  const hasPi =
    Array.isArray(pi) && pi.some((h) => isPlainObject(h) && isActiveOwlgateHookCommand(h["command"]));
  return { installed: hasSs && hasPi };
}

export function mergeAntigravityHooks(
  raw: unknown,
  platform: string,
): Record<string, unknown> {
  const next = isPlainObject(raw) ? cloneJson(raw) : {};
  next[OWLGATE_GUIDANCE_HOOK_KEY] = {
    SessionStart: [
      {
        type: "command",
        command: buildGuidanceHookCommand("agy", "session_start", platform),
        timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC,
      },
    ],
    PreInvocation: [
      {
        type: "command",
        command: buildGuidanceHookCommand("agy", "turn_start", platform),
        timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC,
      },
    ],
  };
  return next;
}

export function removeAntigravityHooks(
  raw: unknown,
): { readonly next: Record<string, unknown>; readonly changed: boolean } {
  if (!isPlainObject(raw)) return { next: {}, changed: false };
  if (!(OWLGATE_GUIDANCE_HOOK_KEY in raw)) return { next: cloneJson(raw), changed: false };
  const next = cloneJson(raw);
  delete next[OWLGATE_GUIDANCE_HOOK_KEY];
  return { next, changed: true };
}

// ---------------------------------------------------------------------------
// Claude Code (~/.claude/settings.json & Orca claude-profiles/*/home/settings.json)
// ---------------------------------------------------------------------------

const CLAUDE_HOOK_SPECS: readonly { readonly eventKey: "SessionStart" | "UserPromptSubmit"; readonly event: GuidanceEvent }[] = [
  { eventKey: "SessionStart", event: "session_start" },
  { eventKey: "UserPromptSubmit", event: "turn_start" },
];

export function inspectClaudeSettingsHooks(raw: unknown): { readonly installed: boolean } {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) return { installed: false };
  const hooksObj = raw["hooks"];
  for (const spec of CLAUDE_HOOK_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups) || !groups.some((g) => groupContainsPredicate(g, isActiveOwlgateHookCommand))) {
      return { installed: false };
    }
  }
  return { installed: true };
}

export function mergeClaudeSettingsHooks(
  raw: unknown,
  platform: string,
): Record<string, unknown> {
  const next = isPlainObject(raw) ? cloneJson(raw) : {};
  const hooksObj = isPlainObject(next["hooks"]) ? { ...next["hooks"] } : {};
  for (const spec of CLAUDE_HOOK_SPECS) {
    const existing = Array.isArray(hooksObj[spec.eventKey]) ? [...(hooksObj[spec.eventKey] as unknown[])] : [];
    const newHandler = {
      type: "command",
      command: buildGuidanceHookCommand("claude", spec.event, platform),
      timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC,
    };
    const idx = existing.findIndex((g) => groupContainsPredicate(g, isAnyOwlgateHookCommand));
    if (idx >= 0) {
      const group = existing[idx] as Record<string, unknown>;
      const origHooks = Array.isArray(group["hooks"]) ? (group["hooks"] as unknown[]) : [];
      let replaced = false;
      const updatedHooks: unknown[] = [];
      for (const h of origHooks) {
        if (isPlainObject(h) && isAnyOwlgateHookCommand(h["command"])) {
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
  for (const spec of CLAUDE_HOOK_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    const filtered: unknown[] = [];
    for (const group of groups) {
      if (!isPlainObject(group) || !Array.isArray(group["hooks"])) {
        filtered.push(group);
        continue;
      }
      const origHooks = group["hooks"] as unknown[];
      const keptHooks = origHooks.filter((h) => !(isPlainObject(h) && isAnyOwlgateHookCommand(h["command"])));
      if (keptHooks.length !== origHooks.length) {
        changed = true;
        if (keptHooks.length > 0) {
          filtered.push({ ...group, hooks: keptHooks });
        }
      } else {
        filtered.push(group);
      }
    }
    if (filtered.length === 0) {
      delete hooksObj[spec.eventKey];
    } else {
      hooksObj[spec.eventKey] = filtered;
    }
  }
  return { next, changed };
}

// ---------------------------------------------------------------------------
// Codex ($CODEX_HOME/hooks.json & read-only config.toml trust scanner)
// ---------------------------------------------------------------------------

export interface CodexHookSlot {
  readonly eventKey: "SessionStart" | "UserPromptSubmit";
  readonly trustEvent: "session_start" | "user_prompt_submit";
  readonly groupIdx: number;
  readonly hookIdx: number;
  /** Canonical JSON of the identity Codex hashes for `trusted_hash` (hash it with SHA-256). */
  readonly identity: string;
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

/**
 * Identity Codex hashes into `trusted_hash` (verified against codex-cli 0.174.0 and Orca's entries):
 * `sha256` of sorted-key JSON `{event_name, hooks:[{type, command, timeout, async, statusMessage?}], matcher?}`.
 * Matcher counts for session_start only; timeout defaults to 600 and is at least 1.
 */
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
  };
  if (typeof handler["statusMessage"] === "string") h["statusMessage"] = handler["statusMessage"];
  const identity: Record<string, unknown> = { event_name: trustEvent, hooks: [h] };
  if (trustEvent === "session_start" && typeof group["matcher"] === "string") {
    identity["matcher"] = group["matcher"];
  }
  return JSON.stringify(sortKeysDeep(identity));
}

const CODEX_HOOK_SPECS: readonly {
  readonly eventKey: "SessionStart" | "UserPromptSubmit";
  readonly trustEvent: "session_start" | "user_prompt_submit";
  readonly event: GuidanceEvent;
}[] = [
  { eventKey: "SessionStart", trustEvent: "session_start", event: "session_start" },
  { eventKey: "UserPromptSubmit", trustEvent: "user_prompt_submit", event: "turn_start" },
];

export function inspectCodexHooks(raw: unknown): {
  readonly installed: boolean;
  readonly slots: readonly CodexHookSlot[];
} {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) {
    return { installed: false, slots: [] };
  }
  const hooksObj = raw["hooks"];
  const slots: CodexHookSlot[] = [];
  let matchedEvents = 0;
  for (const spec of CODEX_HOOK_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    let foundEvent = false;
    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const group = groups[gIdx];
      if (!isPlainObject(group) || !Array.isArray(group["hooks"])) continue;
      const handlers = group["hooks"] as unknown[];
      for (let hIdx = 0; hIdx < handlers.length; hIdx++) {
        const h = handlers[hIdx];
        if (isPlainObject(h) && isActiveOwlgateHookCommand(h["command"])) {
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
  return { installed: matchedEvents === CODEX_HOOK_SPECS.length, slots };
}

/**
 * Append-only for new groups; updates only OwlGate-owned handler(s) in place while preserving
 * group metadata, sibling handlers, and exact Codex positional trust-key indices.
 */
export function mergeCodexHooks(
  raw: unknown,
  platform: string,
  launcher?: GuidanceHookLauncher,
): Record<string, unknown> {
  return mergeCodexHooksWithSlots(raw, platform, launcher).next;
}

/** Like {@link mergeCodexHooks}, also returning the exact slots this call wrote (one per event). */
export function mergeCodexHooksWithSlots(
  raw: unknown,
  platform: string,
  launcher?: GuidanceHookLauncher,
): { readonly next: Record<string, unknown>; readonly slots: readonly CodexHookSlot[] } {
  const slots: CodexHookSlot[] = [];
  const next = isPlainObject(raw) ? cloneJson(raw) : {};
  const hooksObj = isPlainObject(next["hooks"]) ? { ...next["hooks"] } : {};
  for (const spec of CODEX_HOOK_SPECS) {
    const existing = Array.isArray(hooksObj[spec.eventKey]) ? [...(hooksObj[spec.eventKey] as unknown[])] : [];
    const newHandler = {
      type: "command",
      command: buildGuidanceHookCommand("codex", spec.event, platform, launcher),
      timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC,
      statusMessage: "OwlGate guidance",
    };
    let groupIdx: number;
    let hookIdx: number;
    const idx = existing.findIndex((g) => groupContainsPredicate(g, isAnyOwlgateHookCommand));
    if (idx >= 0) {
      const group = existing[idx] as Record<string, unknown>;
      const origHooks = Array.isArray(group["hooks"]) ? [...(group["hooks"] as unknown[])] : [];
      const activeIdx = origHooks.findIndex((h) => isPlainObject(h) && isActiveOwlgateHookCommand(h["command"]));
      const targetIdx =
        activeIdx >= 0
          ? activeIdx
          : origHooks.findIndex((h) => isPlainObject(h) && isRemovedOwlgateHookCommand(h["command"]));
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

/**
 * Updates or removes only OwlGate-owned handlers. Sibling handlers and group metadata are always
 * preserved at their exact indices; trailing OwlGate-only handlers/groups are popped cleanly, while
 * non-trailing OwlGate slots become inert no-ops so later handlers/groups keep their trust keys.
 */
export function removeCodexHooks(
  raw: unknown,
  platform: string,
): {
  readonly next: Record<string, unknown>;
  readonly changed: boolean;
  readonly preservedInertSlots: number;
} {
  if (!isPlainObject(raw) || !isPlainObject(raw["hooks"])) {
    return { next: isPlainObject(raw) ? cloneJson(raw) : {}, changed: false, preservedInertSlots: 0 };
  }
  const next = cloneJson(raw);
  const hooksObj = next["hooks"] as Record<string, unknown>;
  let changed = false;
  let preservedInertSlots = 0;
  const inertCmd = platform === "win32" ? CODEX_INERT_CMD_WIN32 : CODEX_INERT_CMD_POSIX;
  const inertHandler = {
    type: "command",
    command: inertCmd,
    timeout: 1,
    statusMessage: "OwlGate guidance (removed)",
  };

  for (const spec of CODEX_HOOK_SPECS) {
    const groups = hooksObj[spec.eventKey];
    if (!Array.isArray(groups)) continue;
    const arr = [...groups];

    for (let i = 0; i < arr.length; i++) {
      const group = arr[i];
      if (!isPlainObject(group) || !Array.isArray(group["hooks"])) continue;
      const origHooks = group["hooks"] as unknown[];
      let groupMutated = false;
      const updatedHooks = origHooks.map((h) => {
        if (isPlainObject(h) && isActiveOwlgateHookCommand(h["command"])) {
          changed = true;
          groupMutated = true;
          return { ...inertHandler };
        }
        return h;
      });

      const hasSibling = updatedHooks.some((h) => !(isPlainObject(h) && isAnyOwlgateHookCommand(h["command"])));
      if (hasSibling) {
        // Pop only trailing inert OwlGate handlers inside a shared group so sibling indices never shift.
        while (
          updatedHooks.length > 0 &&
          isPlainObject(updatedHooks[updatedHooks.length - 1]) &&
          isRemovedOwlgateHookCommand((updatedHooks[updatedHooks.length - 1] as Record<string, unknown>)["command"])
        ) {
          updatedHooks.pop();
          changed = true;
          groupMutated = true;
        }
      }

      if (groupMutated) {
        arr[i] = { ...group, hooks: updatedHooks };
      }
    }

    // Pop trailing groups that contain ONLY removed OwlGate handlers (never pop groups with siblings).
    const isInertOnlyGroup = (g: unknown): boolean => {
      if (!isPlainObject(g) || !Array.isArray(g["hooks"])) return false;
      const hs = g["hooks"] as unknown[];
      return hs.length > 0 && hs.every((h) => isPlainObject(h) && isRemovedOwlgateHookCommand(h["command"]));
    };
    while (arr.length > 0 && isInertOnlyGroup(arr[arr.length - 1])) {
      arr.pop();
      changed = true;
    }

    for (const g of arr) {
      if (!isPlainObject(g) || !Array.isArray(g["hooks"])) continue;
      for (const h of g["hooks"] as unknown[]) {
        if (isPlainObject(h) && isRemovedOwlgateHookCommand(h["command"])) {
          preservedInertSlots += 1;
        }
      }
    }

    if (arr.length === 0) {
      delete hooksObj[spec.eventKey];
    } else {
      hooksObj[spec.eventKey] = arr;
    }
  }

  return { next, changed, preservedInertSlots };
}

function unescapeTomlBasicString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === "\\" && i + 1 < raw.length) {
      const nxt = raw[i + 1]!;
      if (nxt === "\\" || nxt === '"') {
        out += nxt;
        i += 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

export interface CodexHookTrustEntry {
  readonly enabled?: boolean;
  readonly trustedHash?: string;
}

/**
 * Narrow read-only scanner for `[hooks.state."<hooksJsonPath>:<event>:<g>:<h>"]` sections in Codex
 * `config.toml`. Field names may be bare or quoted. Never used to write.
 */
export function parseCodexHookTrustState(tomlText: string): ReadonlyMap<string, CodexHookTrustEntry> {
  const out = new Map<string, CodexHookTrustEntry>();
  let currentKey: string | null = null;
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
      enabled = undefined;
      trustedHash = undefined;
      const basicMatch = trimmed.match(/^\[\s*hooks\.state\."((?:[^"\\]|\\.)+)"\s*\](?:\s*#.*)?$/);
      if (basicMatch?.[1]) {
        currentKey = unescapeTomlBasicString(basicMatch[1]);
        continue;
      }
      const literalMatch = trimmed.match(/^\[\s*hooks\.state\.'([^']+)'\s*\](?:\s*#.*)?$/);
      if (literalMatch?.[1]) currentKey = literalMatch[1];
      continue;
    }

    if (currentKey !== null) {
      const en = trimmed.match(/^(?:enabled|"enabled"|'enabled')\s*=\s*(true|false)(?:\s*#.*)?$/);
      if (en) {
        enabled = en[1] === "true";
        continue;
      }
      const th = trimmed.match(/^(?:trusted_hash|"trusted_hash"|'trusted_hash')\s*=\s*(?:"([^"\\]*)"|'([^']*)')(?:\s*#.*)?$/);
      if (th) trustedHash = th[1] ?? th[2];
    }
  }
  flush();
  return out;
}

/**
 * Result of asking Codex to trust OwlGate's freshly written hooks.
 * - skipped: no trust edit was sent (reason says why).
 * - unchanged: nothing needed sending (already trusted and/or explicitly disabled).
 * - granted: edit sent and every non-disabled slot re-listed as trusted with the expected hash.
 * - unconfirmed: edit sent but not fully confirmed; `persistedOnly` keys have the expected hash on
 *   disk (the write landed) without a confirming re-list.
 */
export interface CodexTrustReceipt {
  readonly state: "skipped" | "unchanged" | "granted" | "unconfirmed";
  readonly reason?: string;
  readonly configPath?: string;
  readonly confirmed: readonly string[];
  readonly disabled: readonly string[];
  readonly unresolved: readonly string[];
  readonly persistedOnly: readonly string[];
}

/** Human-readable lines for a receipt, shared by the CLI and the panel. */
export function formatCodexTrustReceipt(r: CodexTrustReceipt): string[] {
  const lines: string[] = [];
  const allDisabled = r.disabled.length > 0 && r.confirmed.length === 0 && r.unresolved.length === 0 && r.persistedOnly.length === 0;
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

/** Panel toast text for a guidance action: the receipt lines win over generic warnings. */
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

export type CodexSlotsTrust = "trusted" | "untrusted" | "disabled";

/**
 * Trust of OwlGate's Codex slots, keyed by the canonical hooks.json path Codex uses. A slot counts
 * as trusted only when its stored `trusted_hash` equals the hash of its current identity and it is
 * not explicitly disabled. `hashOf` is injected (SHA-256) to keep the kernel free of crypto.
 */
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

// ---------------------------------------------------------------------------
// Agent Status Summarization
// ---------------------------------------------------------------------------

export function summarizeAgentGuidanceStatus(input: {
  readonly id: string;
  readonly name: string;
  readonly guidanceEnabled: boolean;
  readonly configPaths: readonly GuidanceConfigPathStatus[];
}): GuidanceAgentStatus {
  const id = normalizeGuidanceAgentId(input.id);
  const supported = isSupportedGuidanceAgent(id);
  if (!supported) {
    return {
      id,
      name: input.name,
      supported: false,
      state: "unsupported",
      reason: "该 Agent 暂不支持自动提醒（可配合全局 owlgate Skill 与推送防线使用）",
      actionHint: null,
      configPaths: [],
    };
  }

  const paths = input.configPaths;
  const installedCount = paths.filter((p) => p.installed).length;
  if (paths.length === 0 || installedCount === 0) {
    return {
      id,
      name: input.name,
      supported: true,
      state: "not_installed",
      reason: "尚未挂载 OwlGate 自动提醒钩子",
      actionHint: `运行 owlgate guidance install --agent ${id}`,
      configPaths: paths,
    };
  }

  if (installedCount < paths.length) {
    return {
      id,
      name: input.name,
      supported: true,
      state: "partial",
      reason: `已有 ${installedCount}/${paths.length} 个配置文件挂载钩子，部分配置副本缺失`,
      actionHint: `点击「补齐」或运行 owlgate guidance install --agent ${id}`,
      configPaths: paths,
    };
  }

  if (id === "codex" && paths.some((p) => p.disabled === true)) {
    return {
      id,
      name: input.name,
      supported: true,
      state: "disabled_by_user",
      reason: "Codex 中 OwlGate 钩子被显式禁用（enabled = false），未自动启用",
      actionHint: "如需启用，请在 Codex 中运行 /hooks 启用 OwlGate 钩子",
      configPaths: paths,
    };
  }

  if (id === "codex" && paths.some((p) => p.trusted === false)) {
    return {
      id,
      name: input.name,
      supported: true,
      state: "needs_trust",
      reason: "已写入 Codex 钩子，等待用户首次确认信任",
      actionHint: "请在 Codex 中运行 /hooks 确认信任 OwlGate 钩子",
      configPaths: paths,
    };
  }

  if (!input.guidanceEnabled) {
    return {
      id,
      name: input.name,
      supported: true,
      state: "paused_by_switch",
      reason: "钩子已安装，但全局提醒开关已关闭",
      actionHint: "打开「启用自动提醒」开关或运行 owlgate guidance on",
      configPaths: paths,
    };
  }

  return {
    id,
    name: input.name,
    supported: true,
    state: "active",
    reason: "已生效（会话启动、压缩后与每轮开始按需提醒）",
    actionHint: null,
    configPaths: paths,
  };
}

// ---------------------------------------------------------------------------
// Reminder Texts & Hook Output Formatting
// ---------------------------------------------------------------------------

export function isOwlgateSpecPrompt(text: string | null | undefined): boolean {
  if (!text) return false;
  const hasCasesPath =
    text.includes("owlgate/cases/") || text.includes("owlgate\\cases\\");
  if (hasCasesPath && text.includes("conclusion_path")) return true;
  if (text.includes("# OwlGate Oracle") || text.includes("# OwlGate Reviewer")) {
    return true;
  }
  return false;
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

export function formatHookRemindOutput(
  client: GuidanceClient,
  event: GuidanceEvent,
  text: string | null,
): string {
  if (!text || !text.trim()) return "{}\n";
  if (client === "agy") {
    if (event === "session_start") {
      return `${JSON.stringify({
        injectSteps: [{ systemMessage: { systemMessage: text } }],
      })}\n`;
    }
    return `${JSON.stringify({
      injectSteps: [{ systemMessage: { systemMessage: text } }],
      terminationBehavior: "",
    })}\n`;
  }
  const hookEventName = event === "session_start" ? "SessionStart" : "UserPromptSubmit";
  return `${JSON.stringify({
    hookSpecificOutput: {
      hookEventName,
      additionalContext: text,
    },
  })}\n`;
}
