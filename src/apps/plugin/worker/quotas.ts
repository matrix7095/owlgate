import type { HostKey } from "../host-key.js";
import type { Quotas } from "../hosts/client.js";
import type { PolicyTests } from "../policy/tests.js";
import type { V1QuotasListResponse } from "../views/replies.js";
import { type AnswerRequest, answerFrom } from "./host-answers.js";
import { HostCache } from "./host-cache.js";
import type { HostClients } from "./host-clients.js";

const TTL_MS = 120_000;

/** How much of its quota each agent of a host has used. */
export class HostQuotas {
  private readonly cache: HostCache<HostKey, Quotas>;
  constructor(now: () => number, private readonly clients: HostClients, private readonly tests: PolicyTests) { this.cache = new HostCache(TTL_MS, now); }

  list(request: AnswerRequest): Promise<V1QuotasListResponse> {
    const { hostId, force, cachedOnly } = request;
    // The policy passes over an agent without quota, so its answer can change too.
    if (force && !cachedOnly) this.tests.forget(hostId);
    return answerFrom(this.cache, request, {
      describe: (quotas) => ({ hostId, ...quotas }), unknown: { ok: false, hostId, agents: [] },
      ask: async () => {
        const quotas = await (await this.clients.for(hostId)).readQuotas({ force });
        return { reply: { hostId, ...quotas }, ...(quotas.ok ? { store: { value: quotas } } : {}) };
      },
    });
  }
}
