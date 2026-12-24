import { validateCliOutput } from "../../../contracts/index.js";
import type { Frame } from "./frames.js";
import type { RemoteCliResult } from "./types.js";

const failed = (error: string, isMissing = false): RemoteCliResult => ({ ok: false, output: null, ...(isMissing ? { cliMissing: true } : {}), error });

/** What the CLI of another host answered. That host may have another version, so the answer is checked first. */
export function toCliResult(frame: Frame): RemoteCliResult {
  if (!frame.ok) return failed(frame.error, frame.cliMissing);
  const checked = validateCliOutput(JSON.parse(frame.jsonText));
  if (!checked.ok) return failed("Remote JSON failed schema validation.");
  const { value: output } = checked;
  return output.ok ? { ok: true, output } : { ok: false, output, error: output.error?.message ?? "Remote command failed." };
}
