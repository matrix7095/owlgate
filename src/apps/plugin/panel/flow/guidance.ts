import { plugin, read, set } from "orca";
import type { GuidanceStatusPayload } from "../../../../kernel/guidance-types.js";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { flipGuidanceStatusEnabled } from "../../views/guidance.js";
import type { V1GuidanceActionResponse } from "../../views/replies.js";
import { guidanceAtom, guidanceBusyAtom, noticeAtom } from "../state/atoms.js";
import { guidanceCache } from "../state/caches.js";
import { curHost, curLocale, messageOf } from "../state/reads.js";
import { sequences } from "../state/sequences.js";
import { loadGuidance, showGuidance } from "./settings-data.js";

/** Installs, removes and switches the reminders for the agents. */
type Action = "install" | "uninstall" | "on" | "off";
/** The answer is in the language that the owner had when they pressed. */
interface Press { readonly hostId: string; readonly locale: SupportedLocale }
const request = ({ hostId, locale }: Press, action: Action, agent?: string): Promise<V1GuidanceActionResponse | null> =>
  plugin.request<V1GuidanceActionResponse | null>("v1.guidance.action", { hostId, action, ...(agent ? { agent } : {}), locale }, { timeoutMs: 60_000 }).catch((err: unknown) => ({ ok: false, hostId, error: messageOf(err, m.guidance_update_failed({}, { locale })) }));

function show(hostId: string, status: GuidanceStatusPayload): void {
  guidanceCache.set(hostId, { status, fetchedAtMs: Date.now() });
  if (curHost() === hostId) showGuidance({ hostId, loading: false, status, error: null });
}
function report({ hostId, locale }: Press, reply: V1GuidanceActionResponse | null, okText: string): void {
  if (curHost() !== hostId) return;
  if (reply?.ok) set(noticeAtom, { tone: Array.isArray(reply.warnings) && reply.warnings.length > 0 ? "warning" : "success", text: reply.message ?? okText });
  else set(noticeAtom, { tone: "danger", text: reply?.error ?? m.guidance_update_failed({}, { locale }) });
}

/** What each host had before the owner used the switch. The owner can use it again before the host answers. */
const switches = new Map<string, { newest: number; before: GuidanceStatusPayload | null }>();
export async function setGuidanceEnabled(enabled: boolean): Promise<void> {
  const hostId = curHost(), locale = curLocale(), shown = read(guidanceAtom), status = (shown.hostId === hostId ? shown.status : null) ?? guidanceCache.get(hostId)?.status, flips = switches.get(hostId) ?? { newest: 0, before: null };
  if (!status) return;
  sequences.guidance.next();
  const id = ++flips.newest;
  flips.before ??= status;
  switches.set(hostId, flips);
  show(hostId, flipGuidanceStatusEnabled(status, enabled, locale));
  set(noticeAtom, null);
  const reply = await request({ hostId, locale }, enabled ? "on" : "off"), { before } = flips;
  if (flips.newest !== id) return;
  flips.before = null;
  const now = reply?.ok ? reply.status : before;
  if (now) show(hostId, now);
  report({ hostId, locale }, reply, enabled ? m.guidance_on_ok({}, { locale }) : m.guidance_off_ok({}, { locale }));
}
export async function changeGuidance(action: "install" | "uninstall", agent?: string): Promise<void> {
  const hostId = curHost(), locale = curLocale(), key = `guidance-${action}-${agent ?? "all"}`;
  set(guidanceBusyAtom, key);
  set(noticeAtom, null);
  const reply = await request({ hostId, locale }, action, agent);
  if (curHost() === hostId && reply?.ok) {
    if (reply.status) show(hostId, reply.status);
    else {
      guidanceCache.drop((host) => host === hostId);
      void loadGuidance(true);
    }
  }
  report({ hostId, locale }, reply, m.guidance_updated({}, { locale }));
  if (read(guidanceBusyAtom) === key) set(guidanceBusyAtom, null);
}
