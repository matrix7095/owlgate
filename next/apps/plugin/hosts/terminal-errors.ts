import { extractExecErrorDetail, isExecTimeoutError, OrcaCallError, readPrintedError } from "../../../adapters/orca-cli/failure.js";
import { isPlainObject } from "../../../kernel/utils.js";

/**
 * What an error of a terminal call allows. A command may be sent a second time only when Orca proves that the first one did not arrive:
 * otherwise a write would happen twice.
 */
const GONE_CODE = /^(?:terminal_handle_stale|terminal_not_found|not_found|unknown_terminal)$/i;
const GONE_MESSAGE = /\b(?:terminal_handle_stale|terminal_not_found|no such terminal|terminal (?:not found|does not exist|is closed|already closed)|unknown terminal)\b/i;
const CUT_OFF = /timed out|etimedout|econnreset|epipe/;
const MIN_RETRY_MS = 50, MAX_RETRY_MS = 5_000, DEFAULT_RETRY_MS = 500;

/** The terminal is gone and Orca says that it did nothing. */
export function isConfirmedHandleGoneError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const { signal, code } = err as Partial<OrcaCallError>;
  if (isExecTimeoutError(err) || signal || code === "ECONNRESET" || code === "EPIPE") return false;
  const error = readPrintedError(err), data = isPlainObject(error) ? error["data"] : null;
  if (!isPlainObject(error) || !isPlainObject(data) || !didNothing(data)) return false;
  const message = String(error["message"] ?? "");
  return !/--retry-request\b/i.test(message) && (GONE_CODE.test(String(error["code"] ?? "")) || GONE_MESSAGE.test(message));
}
/** Every field that is there must agree, and at least one must say it. */
function didNothing({ orchestrationRequestId, effectsApplied, retrySafe, deliveryOutcome }: Readonly<Record<string, unknown>>): boolean {
  if (orchestrationRequestId != null && String(orchestrationRequestId).trim()) return false;
  const outcome = deliveryOutcome === undefined ? undefined : String(deliveryOutcome).trim().toLowerCase();
  const signs = [[effectsApplied, false], [retrySafe, true], [outcome, "not_delivered"]].filter(([value]) => value !== undefined);
  return signs.length > 0 && signs.every(([value, wanted]) => value === wanted);
}

interface HostApiFailure { readonly code: string; readonly detail: string; readonly retryAfterMs: unknown }
/** The plugin interface puts its fields on the error or in its `data`, depending on the version of Orca. */
function readFailure(err: unknown): HostApiFailure | null {
  if (!err || typeof err !== "object") return null;
  const { code, retryAfterMs, data } = err as { code?: unknown; retryAfterMs?: unknown; data?: { code?: unknown; retryAfterMs?: unknown } };
  return { code: String(code ?? data?.code ?? "").trim().toLowerCase(), detail: extractExecErrorDetail(err).toLowerCase(), retryAfterMs: typeof retryAfterMs === "number" ? retryAfterMs : data?.retryAfterMs };
}
export function isConfirmedHostApiHandleGoneError(err: unknown): boolean {
  const failure = readFailure(err);
  return Boolean(failure && !CUT_OFF.test(failure.code) && !CUT_OFF.test(failure.detail) && (GONE_CODE.test(failure.code) || GONE_MESSAGE.test(failure.detail)));
}
const NOT_ALLOWED = /not_permitted|method_not_found|unsupported|unknown method|capability|permission|not supported/;
/** This Orca will never take the call. */
export const isPermanentHostApiMethodUnsupportedError = (err: unknown): boolean => NOT_ALLOWED.test(extractExecErrorDetail(err).toLowerCase());
/** This Orca did not take the call, so nothing has happened. */
export const isHostApiUnsupportedError = (err: unknown): boolean => isPermanentHostApiMethodUnsupportedError(err) || /invalid_params|unavailable/.test(extractExecErrorDetail(err).toLowerCase());
/** How long Orca asks to wait. Null when the error is another one. */
export function extractRateLimitRetryAfterMs(err: unknown): number | null {
  const failure = readFailure(err);
  if (!failure || (failure.code !== "rate_limited" && !/\brate_limited\b/.test(failure.detail))) return null;
  const { retryAfterMs } = failure;
  return typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) ? Math.min(MAX_RETRY_MS, Math.max(MIN_RETRY_MS, Math.round(retryAfterMs))) : DEFAULT_RETRY_MS;
}
/** `withCallTimeout` reports the end of the wait in its message. */
export const isCallTimeout = (err: unknown): boolean => err instanceof Error && err.message.includes("timed out");
