import { assertNever } from "./assert-never.js";
import type { CodexHookSlot, CodexHookTrustEntry, CodexSlotsTrust, CodexTrustReceipt } from "./guidance-types.js";
import { isPlainObject } from "./utils.js";

const isString = (x: unknown): x is string => typeof x === "string";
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
