import type { RuntimeContext } from "../../usecases/runtime.js";

/** What a command knows about the process that runs it. */
export interface CliRuntimeContext extends RuntimeContext {
  readonly cliVersion?: string; readonly stdinText?: string;
  /** Nobody asked for the data, so a command can leave out what its text does not show. */
  readonly statusTextOnly?: boolean;
  /** A person reads both streams. */
  readonly interactive?: boolean; readonly progress?: (line: string) => void; readonly reviewProgress?: (line: string) => void;
}
