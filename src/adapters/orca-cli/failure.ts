import { isPlainObject } from "../../kernel/utils.js";

/** What went wrong in a call to Orca, in words that are safe to show: a command line can hold a prompt or a whole file. */
const MAX_DETAIL_CHARS = 240, LONG_VALUE_CHARS = 80;

/** Carries what the program printed, so that its own error can be read from it. */
export class OrcaCallError extends Error {
  readonly stdout: string; readonly stderr: string; readonly killed: boolean; readonly code: string | number | null; readonly signal: string | null;
  constructor(message: string, ended: { readonly stdout: string; readonly stderr: string; readonly killed: boolean; readonly code: string | number | null; readonly signal: string | null }) {
    super(message);
    ({ stdout: this.stdout, stderr: this.stderr, killed: this.killed, code: this.code, signal: this.signal } = ended);
  }
}
export const timeoutError = (message: string): OrcaCallError => new OrcaCallError(message, { stdout: "", stderr: "", killed: true, code: "ETIMEDOUT", signal: null });

const textOf = (value: unknown): string => (typeof value === "string" ? value : Buffer.isBuffer(value) ? value.toString("utf8") : "").trim();
const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});

/** Orca prints its error as JSON on the standard output. */
export function readPrintedError(err: unknown): Record<string, unknown> | string | null {
  const printed = textOf(fieldsOf(err)["stdout"]);
  if (!printed.startsWith("{")) return null;
  try {
    const reply: unknown = JSON.parse(printed), error = isPlainObject(reply) ? reply["error"] : null;
    return isPlainObject(error) || (typeof error === "string" && error) ? error : null;
  } catch { return null; }
}

/** True for a call that was cut off, so nobody knows whether Orca did it. */
export function isExecTimeoutError(err: unknown): boolean {
  const { killed, code, signal } = fieldsOf(err);
  return Boolean(killed) || code === "ETIMEDOUT" || signal === "SIGTERM" || signal === "SIGKILL";
}
export const isTimeoutErrorDetail = (err: unknown): boolean => isExecTimeoutError(err) || /\b(?:timed?\s*out|etimedout)\b/i.test(extractExecErrorDetail(err));

export function sanitizeExecMessage(message: string): string {
  const line = message.split(/\r?\n/)[0]!.trim(), shortest = line.startsWith("Command failed:") ? "+" : `{${LONG_VALUE_CHARS},}`;
  const safe = line.replace(new RegExp(`(--(?:text|command)\\s+)\\S${shortest}`, "g"), "$1<omitted>");
  return safe.length > MAX_DETAIL_CHARS ? `${safe.slice(0, MAX_DETAIL_CHARS - 3)}...` : safe;
}

export function extractExecErrorDetail(err: unknown): string {
  if (!err || typeof err !== "object") return String(err);
  const { stderr, signal, code, message } = fieldsOf(err), printed = readPrintedError(err);
  if (typeof printed === "string") return printed;
  if (typeof printed?.["message"] === "string") return typeof printed["code"] === "string" && printed["code"] ? `${printed["message"]} (${printed["code"]})` : printed["message"];
  const firstLine = textOf(stderr).split(/\r?\n/).find((line) => line.trim());
  if (firstLine) return sanitizeExecMessage(firstLine);
  if (isExecTimeoutError(err)) return `Command timed out (${typeof signal === "string" ? signal : typeof code === "string" ? code : "timeout"})`;
  return sanitizeExecMessage(typeof message === "string" ? message : "") || String(err);
}
