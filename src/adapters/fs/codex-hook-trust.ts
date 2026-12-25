import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type CodexHookSlot, type CodexTrustReceipt } from "../../kernel/guidance-types.js";
import { parseCodexHookTrustState } from "../../kernel/codex-trust.js";
import { isPlainObject } from "../../kernel/utils.js";
import type { CodexRpcSession } from "./codex-app-server.js";

export { type CodexRpcSession, openCodexAppServerSession } from "./codex-app-server.js";
export * from "./codex-launch.js";
export * from "./guidance-launcher.js";
export { defaultTrustedGitRoots, filterTrustedDirs, filterTrustedPath, findGitRoot, findUntrustedGitRoot } from "./trusted-executables.js";

export const hashCodexHookIdentity = (identity: string): string => `sha256:${createHash("sha256").update(identity).digest("hex")}`;

export function canonicalCodexHooksJsonPath(hooksJsonPath: string): string {
  try { return join(realpathSync(dirname(hooksJsonPath)), basename(hooksJsonPath)); } catch { return hooksJsonPath; }
}

interface ListedHook { readonly currentHash: string; readonly isTrusted: boolean; readonly isEnabled: boolean }
interface ExpectedHook { readonly key: string; readonly hash: string }
type Verdict = "disabled" | "matched" | "unresolved";

async function listHooks(session: CodexRpcSession, cwd: string): Promise<ReadonlyMap<string, ListedHook>> {
  const reply = (await session.request("hooks/list", { cwds: [cwd] })) as { data?: { hooks?: unknown[] }[] } | null, listed = new Map<string, ListedHook>();
  for (const hook of (reply?.data ?? []).flatMap((group) => group.hooks ?? [])) {
    if (!isPlainObject(hook)) continue;
    const { key, currentHash, isManaged, trustStatus, enabled } = hook;
    if (typeof key === "string" && typeof currentHash === "string" && isManaged !== true) listed.set(key, { currentHash, isTrusted: trustStatus === "trusted", isEnabled: enabled !== false });
  }
  return listed;
}

const sortBy = (expected: readonly ExpectedHook[], judge: (hook: ExpectedHook) => Verdict): Readonly<Record<Verdict, readonly string[]>> => {
  const keysOf = (verdict: Verdict) => expected.filter((hook) => judge(hook) === verdict).map((hook) => hook.key);
  return { disabled: keysOf("disabled"), matched: keysOf("matched"), unresolved: keysOf("unresolved") };
};
const judgeListed = (listed: ReadonlyMap<string, ListedHook>) => ({ key, hash }: ExpectedHook): Verdict => {
  const hook = listed.get(key);
  return hook?.isEnabled === false ? "disabled" : hook?.isTrusted && hook.currentHash === hash ? "matched" : "unresolved";
};

const skipped = (reason: string): CodexTrustReceipt => ({ state: "skipped", reason, confirmed: [], disabled: [], unresolved: [], persistedOnly: [] });
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** After a write without an answer, only the settings file can show what Codex has saved. */
function receiptFromFile(expected: readonly ExpectedHook[], configPath: string, reason: string): CodexTrustReceipt {
  let saved: ReturnType<typeof parseCodexHookTrustState> | null = null;
  try { saved = parseCodexHookTrustState(readFileSync(configPath, "utf8")); } catch {}
  const { matched: persistedOnly, disabled, unresolved } = sortBy(expected, ({ key, hash }) => {
    const state = saved?.get(key);
    return state?.enabled === false ? "disabled" : state?.trustedHash === hash ? "matched" : "unresolved";
  });
  return { state: "unconfirmed", reason, configPath, confirmed: [], disabled, unresolved, persistedOnly };
}

/** Asks Codex to trust the hooks that OwlGate wrote, and only when Codex sees exactly the same content. A hook that the user disabled stays disabled. */
export async function grantCodexHookTrust(input: {
  readonly hooksJsonPath: string; readonly codexHome: string; readonly slots: readonly CodexHookSlot[]; readonly openSession: () => Promise<CodexRpcSession>;
}): Promise<CodexTrustReceipt> {
  const file = canonicalCodexHooksJsonPath(input.hooksJsonPath), configPath = join(input.codexHome, "config.toml");
  const expected = input.slots.map((s): ExpectedHook => ({ key: `${file}:${s.trustEvent}:${s.groupIdx}:${s.hookIdx}`, hash: hashCodexHookIdentity(s.identity) }));
  let session: CodexRpcSession, isSent = false;
  try { session = await input.openSession(); } catch (err) { return skipped(`Failed to start codex app-server: ${messageOf(err)}`); }
  try {
    const listed = await listHooks(session, input.codexHome), wrong = expected.find(({ key, hash }) => listed.get(key)?.currentHash !== hash);
    if (wrong) return skipped(listed.has(wrong.key) ? `Codex hook hash does not match OwlGate content: ${wrong.key}` : `Codex did not list OwlGate hook ${wrong.key}`);
    const before = sortBy(expected, judgeListed(listed));
    if (before.unresolved.length === 0) return { state: "unchanged", configPath, confirmed: before.matched, disabled: before.disabled, unresolved: [], persistedOnly: [] };
    const value = Object.fromEntries(expected.filter(({ key }) => before.unresolved.includes(key)).map(({ key, hash }) => [key, { trusted_hash: hash }]));
    isSent = true;
    const reply = (await session.request("config/batchWrite", { edits: [{ keyPath: "hooks.state", value, mergeStrategy: "upsert" }], reloadUserConfig: true })) as { filePath?: unknown } | null;
    const { matched: confirmed, disabled, unresolved } = sortBy(expected, judgeListed(await listHooks(session, input.codexHome)));
    return {
      ...(unresolved.length === 0 ? { state: "granted" } : { state: "unconfirmed", reason: "Some hooks were not trusted on re-check" }),
      configPath: typeof reply?.filePath === "string" ? reply.filePath : configPath, confirmed, disabled, unresolved, persistedOnly: [],
    };
  } catch (err) {
    return isSent ? receiptFromFile(expected, configPath, messageOf(err)) : skipped(messageOf(err));
  } finally { session.close(); }
}
