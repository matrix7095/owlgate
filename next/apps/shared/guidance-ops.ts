import { changeGuidance, type GuidanceRuntimeOptions } from "../../usecases/guidance.js";

/** The old path of the modules below. It goes away with its last importer in src/. */
export { buildGuidanceStatus, type GuidanceRuntimeOptions } from "../../usecases/guidance.js";
export { checkGateInitiationWithDb, resolveWorkerLivenessMaxAgeMs } from "../../usecases/start-guard.js";

/** The old call of `changeGuidance`. */
export async function executeGuidanceAction({ action, agent, ...opts }: GuidanceRuntimeOptions & { readonly action: "install" | "uninstall"; readonly agent?: string }) {
  const change = await changeGuidance(action, agent, opts);
  return "unsupported" in change ? { ok: false as const, message: change.unsupported } : { ok: true as const, ...change };
}
