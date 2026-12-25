import type { HostClient } from "../client.js";
import { PairedAccess, type RemoteHostOps } from "./access.js";
import { m } from "../../i18n/index.js";
import { installCli, ping } from "./cli.js";
import { grantLease, reviewDecision, revokeLease, setBadge, setPaused, testScript } from "./delegation.js";
import { changeGuidance, readGuidance, readQuotas } from "./guidance.js";
import { promotePolicy, savePolicy, showPolicy, testPolicy, unsetPolicy } from "./policy.js";

/** A host that is paired in Orca. Every question becomes one command of the OwlGate CLI there. */
export function pairedClient(name: string, ops?: RemoteHostOps): HostClient {
  const host = new PairedAccess(name, ops);
  return {
    isRemote: true, ping: () => ping(host), installCli: () => installCli(host),
    showPolicy: (scope, repoRoot) => showPolicy(host, scope, repoRoot), savePolicy: (change) => savePolicy(host, change), unsetPolicy: (change) => unsetPolicy(host, change), promotePolicy: (change) => promotePolicy(host, change),
    testPolicy: (repoRoot) => testPolicy(host, repoRoot), setPaused: (paused) => setPaused(host, paused), setBadge: (patch) => setBadge(host, patch),
    grantLease: (terms) => grantLease(host, terms), revokeLease: ({ repoRoot, repoOnly }) => revokeLease(host, repoOnly ? repoRoot : null), testScript: (request) => testScript(host, request), reviewDecision: (caseId, action) => reviewDecision(host, caseId, action),
    readQuotas: () => readQuotas(host), readGuidance: () => readGuidance(host), changeGuidance: (action, agent) => changeGuidance(host, action, agent),
    createRubric: async () => ({ ok: false, error: m.rubrics_remote_create_unsupported({}, host.locale) }),
  };
}
