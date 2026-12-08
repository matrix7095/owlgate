export type GuidanceAgentId = "claude" | "antigravity" | "codex";
export type GuidanceClient = "claude" | "codex" | "agy";
export type GuidanceEvent = "session_start" | "turn_start";

export type GuidanceAgentState =
  | "active"
  | "paused_by_switch"
  | "not_installed"
  | "partial"
  | "needs_trust"
  | "unsupported";

export interface GuidanceConfigPathStatus {
  readonly path: string;
  readonly installed: boolean;
  readonly trusted?: boolean;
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

const OWLGATE_REMIND_MARKER = "owlgate remind --client ";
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

export function buildGuidanceHookCommand(
  client: GuidanceClient,
  event: GuidanceEvent,
  platform: string,
): string {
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
  return typeof cmd === "string" && cmd.includes(OWLGATE_REMIND_MARKER);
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
): Record<string, unknown> {
  const next = isPlainObject(raw) ? cloneJson(raw) : {};
  const hooksObj = isPlainObject(next["hooks"]) ? { ...next["hooks"] } : {};
  for (const spec of CODEX_HOOK_SPECS) {
    const existing = Array.isArray(hooksObj[spec.eventKey]) ? [...(hooksObj[spec.eventKey] as unknown[])] : [];
    const newHandler = {
      type: "command",
      command: buildGuidanceHookCommand("codex", spec.event, platform),
      timeout: OWLGATE_GUIDANCE_TIMEOUT_SEC,
      statusMessage: "OwlGate guidance",
    };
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
      } else {
        origHooks.push(newHandler);
      }
      existing[idx] = { ...group, hooks: origHooks };
    } else {
      existing.push({ hooks: [newHandler] });
    }
    hooksObj[spec.eventKey] = existing;
  }
  next["hooks"] = hooksObj;
  return next;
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

/**
 * Narrow read-only scanner for `[hooks.state."<hooksJsonPath>:<event>:<g>:<h>"]` sections
 * in Codex `config.toml`, returning keys where `enabled = true`.
 */
export function parseCodexTrustedHookKeys(tomlText: string): ReadonlySet<string> {
  const trusted = new Set<string>();
  const lines = tomlText.split(/\r?\n/);
  let currentKey: string | null = null;
  let currentEnabled = false;

  const flush = () => {
    if (currentKey !== null && currentEnabled) {
      trusted.add(currentKey);
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (trimmed.startsWith("[")) {
      flush();
      currentKey = null;
      currentEnabled = false;
      const basicMatch = trimmed.match(/^\[\s*hooks\.state\."((?:[^"\\]|\\.)+)"\s*\](?:\s*#.*)?$/);
      if (basicMatch?.[1]) {
        currentKey = unescapeTomlBasicString(basicMatch[1]);
        continue;
      }
      const literalMatch = trimmed.match(/^\[\s*hooks\.state\.'([^']+)'\s*\](?:\s*#.*)?$/);
      if (literalMatch?.[1]) {
        currentKey = literalMatch[1];
      }
      continue;
    }

    if (currentKey !== null) {
      const eq = trimmed.match(/^enabled\s*=\s*(true|false)(?:\s*#.*)?$/);
      if (eq) {
        currentEnabled = eq[1] === "true";
      }
    }
  }
  flush();
  return trusted;
}

export function areCodexSlotsTrusted(
  hooksJsonPath: string,
  slots: readonly CodexHookSlot[],
  trustedKeys: ReadonlySet<string>,
): boolean {
  if (slots.length === 0) return false;
  const altPath = hooksJsonPath.includes("\\")
    ? hooksJsonPath.replace(/\\/g, "/")
    : hooksJsonPath.replace(/\//g, "\\");
  return slots.every((slot) => {
    const k1 = `${hooksJsonPath}:${slot.trustEvent}:${slot.groupIdx}:${slot.hookIdx}`;
    const k2 = `${altPath}:${slot.trustEvent}:${slot.groupIdx}:${slot.hookIdx}`;
    return trustedKeys.has(k1) || trustedKeys.has(k2);
  });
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
