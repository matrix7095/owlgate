import { OrcaCliPort } from "../adapters/orca-cli/index.js";
import type { ForgePort } from "../ports/forge.js";
import type { OrcaPort } from "../ports/orca.js";

/** What the process that calls a use case gives it. Tests replace Orca and the forge here. */
export interface RuntimeContext {
  readonly statusTextOnly?: boolean; readonly interactive?: boolean;
  readonly progress?: (line: string) => void;
  readonly reviewProgress?: (line: string) => void;
  readonly cwd: string; readonly cliVersion?: string; readonly v1DbPath?: string; readonly stateDir?: string;
  readonly pollIntervalMs?: number; readonly stdinText?: string; readonly orca?: Partial<OrcaPort>;
  readonly forge?: ForgePort; readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Methods that an older Orca does not have. A fake without them stands for such an Orca, so the real ones must not show through. */
const OPTIONAL_ORCA_METHODS = new Set(["workerSucceeded", "checkMessages", "listModelsDetailed", "workerKeepOpen", "workerRelease", "workerStop", "listRateLimits", "renameTerminal", "getWorktreeInfo", "setWorktreeDisplay"]);

export function resolveOrcaPort(ctx: Pick<RuntimeContext, "orca">, repoRoot: string): { readonly orca: OrcaPort; readonly isFake: boolean } {
  const real = new OrcaCliPort({ defaultCwd: repoRoot });
  if (!ctx.orca) return { orca: real, isFake: false };
  const given = ctx.orca as Record<string | symbol, unknown>;
  const orca = new Proxy(real, {
    get(target, name, receiver) {
      const own = given[name];
      if (typeof name === "string" && typeof own === "function") return own.bind(given);
      if (typeof name === "string" && OPTIONAL_ORCA_METHODS.has(name)) return undefined;
      const inherited: unknown = Reflect.get(target, name, receiver);
      return typeof inherited === "function" ? inherited.bind(target) : inherited;
    },
  });
  return { orca, isFake: true };
}
