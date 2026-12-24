import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { MAX_STATUS_BYTES, STATUS_FRAME_LIMIT } from "../../../kernel/panel-status.js";

/**
 * Finds the answer of a command in the lines of a terminal. The command prints markers around it, which hold a random word
 * so that the output of an earlier command, or the echo of this one, is never taken for the answer.
 */
const ANSI_ESCAPE_RE = /\x1B(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\))/g, NOT_BASE64 = /[^A-Za-z0-9+/=]/g;
export const CHUNK_TOKEN_RE = /^[a-f0-9]{16,32}$/;
const CLI_MISSING = "owlgate CLI is not installed on the remote host.";

export type FrameFailure = { readonly ok: false; readonly error: string; readonly cliMissing?: boolean; /** The helper script is gone from the host, and the command did not run. */ readonly reinitRequired?: boolean; readonly truncated?: boolean; readonly timedOut?: boolean };
export type Frame = { readonly ok: true; readonly jsonText: string; readonly exitCode: number } | FrameFailure;
type Encoding = "gzb64" | "b64";
interface FrameOptions { readonly nonce?: string }

export const cleanTerminalLine = (line: string): string => line.replace(ANSI_ESCAPE_RE, "").replace(/\r/g, "");
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const marker = (name: string, nonce?: string): string => `@@OG-${name}${nonce ? `:${nonce}` : ""}`;
const markerLine = (name: string, nonce: string | undefined, rest: string): RegExp => new RegExp(`^${escapeRegExp(marker(name, nonce))}${rest}`);
/** The last line that matches, because earlier ones may belong to a first try. */
function findLast(lines: readonly string[], pattern: RegExp): { readonly index: number; readonly match: RegExpExecArray } | null {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const match = pattern.exec(lines[index]!.trim());
    if (match) return { index, match };
  }
  return null;
}
const has = (lines: readonly string[], pattern: RegExp): boolean => findLast(lines, pattern) !== null;

export function isMarkedCommandDone(rawLines: readonly string[], nonce?: string): boolean {
  const lines = rawLines.map(cleanTerminalLine);
  return has(lines, markerLine("END", nonce, "\\s+-?\\d+\\b")) || has(lines, markerLine("ERR", nonce, "\\b"));
}

/** A large answer stays in a file on the host and is fetched in parts. `token` names the file. */
export interface RemoteChunkManifest { readonly totalChars: number; readonly exitCode: number; readonly encoding: Encoding; readonly token: string }
export function extractChunkedManifest(rawLines: readonly string[], { nonce }: FrameOptions = {}): RemoteChunkManifest | null {
  const found = findLast(rawLines.map(cleanTerminalLine), markerLine("CHUNKED", nonce, "\\s+0*([1-9]\\d{0,14})\\s+(-?\\d+)\\s+(gzb64|b64)\\s+([a-f0-9]{16,32})\\b"));
  if (!found) return null;
  const [, totalChars, exitCode, encoding, token] = found.match;
  return { totalChars: Number(totalChars), exitCode: Number(exitCode), encoding: encoding as Encoding, token: token! };
}

export function extractChunkSlice(rawLines: readonly string[], { nonce }: FrameOptions = {}): { readonly ok: true; readonly data: string } | { readonly ok: false; readonly error: string } {
  const lines = rawLines.map(cleanTerminalLine), end = findLast(lines, markerLine("END", nonce, "\\s+(-?\\d+)\\b"));
  if (has(lines, markerLine("ERR", nonce, "\\s+(\\d+)\\b"))) return { ok: false, error: "Remote paginated temp file was lost; cannot read chunk." };
  if (!end) return { ok: false, error: "Remote chunk end marker not received." };
  const body = lines.slice(0, end.index), start = findLast(body, markerLine("SLICE", nonce, "$"));
  return start ? { ok: true, data: body.slice(start.index + 1).join("").replace(NOT_BASE64, "") } : { ok: false, error: "Remote chunk start marker not received." };
}

/** The JSON object in a text that may have other output around it. */
function findJsonObject(text: string): string | null {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  const found = text.slice(start, end + 1);
  try {
    JSON.parse(found);
    return found;
  } catch { return null; }
}

export function decodeEncodedCliJson(encoded: string, encoding: Encoding, exitCode: number, truncated = false): Frame {
  const base64 = encoded.replace(NOT_BASE64, "");
  try {
    const bytes = Buffer.from(base64, "base64"), jsonText = base64 ? findJsonObject((encoding === "gzb64" ? gunzipSync(bytes) : bytes).toString("utf8")) : null;
    if (jsonText) return { ok: true, jsonText, exitCode };
  } catch {}
  if (truncated) return { ok: false, truncated, error: `Remote output exceeded the 2000-line cap and was truncated; unable to parse full JSON (exit=${exitCode}).` };
  return { ok: false, error: encoding === "gzb64" ? `Failed to decompress or parse remote CLI compressed output (exit=${exitCode}).` : `Remote CLI Base64 output did not contain valid JSON (exit=${exitCode}).` };
}

/** What a kept status process prints. It must be exact, because the next status builds on it. */
function decodeSessionFrame(body: readonly string[], exitCode: number): Frame {
  const encoded = body.join("").replace(/\s/g, "");
  try {
    const bytes = Buffer.from(encoded, "base64");
    if (encoded.length > STATUS_FRAME_LIMIT || bytes.toString("base64") !== encoded) throw new Error("Invalid frame");
    const jsonText = brotliDecompressSync(bytes, { maxOutputLength: MAX_STATUS_BYTES }).toString("utf8");
    JSON.parse(jsonText);
    return { ok: true, jsonText, exitCode };
  } catch { return { ok: false, error: "Invalid Brotli panel frame." }; }
}

export function extractMarkedCliJson(rawLines: readonly string[], { nonce, truncated = false, panelSession = false }: FrameOptions & { readonly truncated?: boolean; readonly panelSession?: boolean } = {}): Frame {
  const lines = rawLines.map(cleanTerminalLine);
  if (has(lines, markerLine("ERR", nonce, "\\s+127\\b"))) return { ok: false, cliMissing: true, error: CLI_MISSING };
  if (has(lines, markerLine("REINIT", nonce, "\\b"))) return { ok: false, reinitRequired: true, error: "Remote sync script expired; terminal must be recreated." };
  const end = findLast(lines, markerLine("END", nonce, "\\s+(-?\\d+)\\b"));
  if (!end) return lines.some((line) => /command not found|not recognized/i.test(line)) ? { ok: false, cliMissing: true, error: CLI_MISSING } : { ok: false, error: "Remote CLI end marker not received." };
  const exitCode = Number(end.match[1]), before = lines.slice(0, end.index);
  const start = findLast(before, new RegExp(`^@@OG-BEGIN(-GZB64|-B64${panelSession && nonce ? "|-BRB64" : ""}|)${escapeRegExp(nonce ? `:${nonce}` : "")}$`));
  if (!start) return truncated ? { ok: false, truncated, error: "Remote output exceeded the 2000-line cap and lost the start marker; unable to parse JSON." } : { ok: false, error: "Remote CLI start marker not received (output may have been truncated)." };
  const body = before.slice(start.index + 1);
  switch (start.match[1]) {
    case "-BRB64": return decodeSessionFrame(body, exitCode);
    case "-GZB64": return decodeEncodedCliJson(body.join(""), "gzb64", exitCode, truncated);
    case "-B64": return decodeEncodedCliJson(body.join(""), "b64", exitCode, truncated);
    default: {
      // The terminal may have wrapped a long line, so the lines are also tried as one.
      const jsonText = findJsonObject(body.join("\n")) ?? findJsonObject(body.join(""));
      return jsonText ? { ok: true, jsonText, exitCode } : { ok: false, error: `Remote CLI did not return valid JSON (exit=${exitCode}).` };
    }
  }
}
