import type { GuidanceStatusPayload } from "../../../kernel/guidance-types.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { type HostKey, toHostKey } from "../host-key.js";
import type { GuidanceAction } from "../hosts/client.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import { describeGuidanceChange, isHooksOnlyCli } from "../views/guidance.js";
import type { V1GuidanceActionResponse, V1GuidanceStatusResponse } from "../views/replies.js";
import { type AnswerRequest, answerFrom } from "./host-answers.js";
import { HostCache } from "./host-cache.js";
import type { HostClients } from "./host-clients.js";
import type { PersistQueue } from "./persist-queue.js";
import { MAX_PERSISTED_HOSTS, STORAGE } from "./storage-keys.js";

const TTL_MS = 600_000, ACTIONS: readonly unknown[] = ["install", "uninstall", "on", "off"] satisfies readonly GuidanceAction[];
const isAction = (action: unknown): action is GuidanceAction => ACTIONS.includes(action);
interface Parts { readonly queue: PersistQueue; readonly now: () => number; readonly whenRead: () => Promise<void>; readonly clients: HostClients }
export interface GuidanceRequest { readonly hostId: HostKey; readonly action: unknown; readonly agent?: unknown; readonly locale: SupportedLocale }

/** Whether the agents of a host are told to use OwlGate. */
export class HostGuidance {
  private readonly cache: HostCache<HostKey, GuidanceStatusPayload>;
  constructor(private readonly parts: Parts) { this.cache = new HostCache(TTL_MS, parts.now, () => parts.queue.add(STORAGE.guidance, () => this.toStored())); }

  shown(hostId: HostKey): GuidanceStatusPayload | undefined { return this.cache.peek(hostId)?.value; }

  async status(request: AnswerRequest): Promise<V1GuidanceStatusResponse> {
    const { hostId, force } = request, { whenRead, clients } = this.parts;
    await whenRead();
    return answerFrom(this.cache, request, {
      describe: (status) => ({ ok: true, hostId, status }), unknown: { ok: false, hostId },
      ask: async () => {
        const read = await (await clients.for(hostId)).readGuidance({ force });
        return { reply: { hostId, ...read }, ...(read.ok && read.status ? { store: { value: read.status } } : {}) };
      },
    });
  }

  async change({ hostId, action, agent: asked, locale }: GuidanceRequest): Promise<V1GuidanceActionResponse> {
    const { whenRead, clients } = this.parts, agent = typeof asked === "string" && asked.trim() ? asked.trim() : undefined;
    if (!isAction(action)) return { ok: false, hostId, error: m.worker_guidance_invalid_action({}, { locale }) };
    await whenRead();
    const { ok, error, status, warnings = [], codexTrust } = await (await clients.for(hostId, locale)).changeGuidance(action, agent);
    if (!ok) return { ok, hostId, error: error ?? m.guidance_update_failed({}, { locale }) };
    // A read that began before the change does not know about it.
    this.cache.drop((key) => key === hostId);
    if (status) this.cache.put(hostId, status);
    const label = action === "install" && isHooksOnlyCli(status) ? m.worker_guidance_install_hooks_only({}, { locale }) : labelOf(action, agent, locale);
    return { ok, hostId, ...(status ? { status } : {}), message: describeGuidanceChange(label, codexTrust, warnings, locale), ...(warnings.length > 0 ? { warnings } : {}) };
  }

  private toStored(): Record<string, unknown> { return Object.fromEntries([...this.cache.all()].slice(0, MAX_PERSISTED_HOSTS).map(([hostId, { value, atMs }]) => [hostId, { atMs, status: value }])); }
  readStored(stored: unknown): void {
    for (const [id, raw] of Object.entries(isPlainObject(stored) ? stored : {})) {
      const hostId = toHostKey(id);
      const { atMs, status } = isPlainObject(raw) ? raw : {};
      if (hostId === id && typeof atMs === "number" && isPlainObject(status)) this.cache.seed(hostId, { atMs, ttlMs: TTL_MS, value: status as unknown as GuidanceStatusPayload });
    }
  }
}

function labelOf(action: GuidanceAction, agent: string | undefined, locale: SupportedLocale): string {
  const o = { locale };
  if (action === "on" || action === "off") return action === "on" ? m.guidance_on_ok({}, o) : m.guidance_off_ok({}, o);
  if (action === "install") return agent ? m.worker_guidance_install_agent({ agent }, o) : m.worker_guidance_install_all({}, o);
  return agent ? m.worker_guidance_uninstall_agent({ agent }, o) : m.worker_guidance_uninstall_all({}, o);
}
