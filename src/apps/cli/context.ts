import type { ForgePort } from "../../ports/forge.js";
import type { OrcaPort } from "../../ports/orca.js";

export interface CliRuntimeContext {
  readonly statusTextOnly?: boolean; readonly interactive?: boolean;
  readonly progress?: (line: string) => void;
  readonly reviewProgress?: (line: string) => void;
  readonly cwd: string; readonly cliVersion?: string; readonly v1DbPath?: string; readonly stateDir?: string;
  readonly pollIntervalMs?: number; readonly stdinText?: string; readonly orca?: Partial<OrcaPort>;
  readonly forge?: ForgePort; readonly env?: Readonly<Record<string, string | undefined>>;
}
