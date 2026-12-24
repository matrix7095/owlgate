import type { HostClient } from "../client.js";
import { PairedAccess, type RemoteHostOps } from "./access.js";
import { grantLease, reviewDecision, revokeLease, setBadge, setPaused, testScript } from "./delegation.js";
import { changeGuidance, readGuidance, readQuotas } from "./guidance.js";
import { promotePolicy, savePolicy, showPolicy, testPolicy, unsetPolicy } from "./policy.js";

/** A host that is paired in Orca. Every question becomes one command of the OwlGate CLI there. */
export function pairedClient(name: string, ops?: RemoteHostOps): HostClient {
  const host = new PairedAccess(name, ops);
  return {
    showPolicy: (scope, repoRoot) => showPolicy(host, scope, repoRoot), savePolicy: (change) => savePolicy(host, change), unsetPolicy: (change) => unsetPolicy(host, change), promotePolicy: (change) => promotePolicy(host, change),
    testPolicy: (repoRoot) => testPolicy(host, repoRoot), setPaused: (paused) => setPaused(host, paused), setBadge: (patch) => setBadge(host, patch),
    grantLease: (terms) => grantLease(host, terms), revokeLease: (repoRoot) => revokeLease(host, repoRoot), testScript: (request) => testScript(host, request), reviewDecision: (caseId, action) => reviewDecision(host, caseId, action),
    readQuotas: () => readQuotas(host), readGuidance: () => readGuidance(host), changeGuidance: (action, agent) => changeGuidance(host, action, agent),
  };
}
