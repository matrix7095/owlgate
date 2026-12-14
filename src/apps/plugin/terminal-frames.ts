import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { STATUS_FRAME_LIMIT } from "../shared/panel-status.js";
import { MAX_STATUS_BYTES } from "../shared/status-forward.js";

const ANSI_ESCAPE_RE = /\x1B(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\))/g;
export const CHUNK_TOKEN_RE = /^[a-f0-9]{16,32}$/;
export const cleanTerminalLine = (line: string): string => line.replace(ANSI_ESCAPE_RE, "").replace(/\r/g, "");
export const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function tryExtractJsonObject(rawText: string): string | null {
  const [start, end] = [rawText.indexOf("{"), rawText.lastIndexOf("}")];
  if (start >= 0 && end > start) { const s = rawText.slice(start, end + 1); try { JSON.parse(s); return s; } catch {} }
  return null;
}

export function isMarkedCommandDone(rawLines: readonly string[], nonce?: string): boolean {
  const suffix = nonce ? `:${escapeRegExp(nonce)}` : "";
  const [endRe, errRe] = [new RegExp(`^@@OG-END${suffix}\\s+-?\\d+\\b`), new RegExp(`^@@OG-ERR${suffix}\\b`)];
  return rawLines.some((raw) => { const t = cleanTerminalLine(raw).trim(); return endRe.test(t) || errRe.test(t); });
}

export interface RemoteChunkManifest { readonly totalChars: number; readonly exitCode: number; readonly encoding: "gzb64" | "b64"; readonly token: string; }

export function extractChunkedManifest(rawLines: readonly string[], opts: { readonly nonce?: string } = {}): RemoteChunkManifest | null {
  const lines = rawLines.map(cleanTerminalLine), suffix = opts.nonce ? `:${opts.nonce}` : "";
  const re = new RegExp(`^@@OG-CHUNKED${escapeRegExp(suffix)}\\s+(\\d+)\\s+(-?\\d+)\\s+(gzb64|b64)\\s+([a-f0-9]{16,32})\\b`);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = re.exec(lines[i]!.trim());
    if (!m) continue;
    const [totalChars, exitCode, encoding, token] = [Number.parseInt(m[1]!, 10), Number.parseInt(m[2]!, 10), m[3] as "gzb64" | "b64", m[4]!];
    if (Number.isSafeInteger(totalChars) && totalChars > 0 && CHUNK_TOKEN_RE.test(token)) return { totalChars, exitCode, encoding, token };
  }
  return null;
}

export function extractChunkSlice(rawLines: readonly string[], opts: { readonly nonce?: string } = {}): { readonly ok: true; readonly data: string } | { readonly ok: false; readonly error: string } {
  const lines = rawLines.map(cleanTerminalLine), suffix = opts.nonce ? `:${opts.nonce}` : "", esc = escapeRegExp(suffix);
  const [errRe, endRe, sliceMarker] = [new RegExp(`^@@OG-ERR${esc}\\s+(\\d+)\\b`), new RegExp(`^@@OG-END${esc}\\s+(-?\\d+)\\b`), `@@OG-SLICE${suffix}`];
  if (lines.some((l) => errRe.test(l.trim()))) return { ok: false, error: "Remote paginated temp file was lost; cannot read chunk." };
  let endIdx = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) if (endRe.test(lines[i]!.trim())) { endIdx = i; break; }
  if (endIdx < 0) return { ok: false, error: "Remote chunk end marker not received." };
  let startIdx = -1;
  for (let i = endIdx - 1; i >= 0; i -= 1) if (lines[i]!.trim() === sliceMarker) { startIdx = i; break; }
  if (startIdx < 0) return { ok: false, error: "Remote chunk start marker not received." };
  return { ok: true, data: lines.slice(startIdx + 1, endIdx).join("").replace(/[^A-Za-z0-9+/=]/g, "") };
}

export function decodeEncodedCliJson(
  rawB64: string, encoding: "gzb64" | "b64", exitCode: number, truncated = false,
): { readonly ok: true; readonly jsonText: string; readonly exitCode: number } | { readonly ok: false; readonly truncated?: boolean; readonly error: string } {
  const b64 = rawB64.replace(/[^A-Za-z0-9+/=]/g, "");
  if (b64.length > 0) {
    try {
      const buf = Buffer.from(b64, "base64");
      const jsonText = tryExtractJsonObject((encoding === "gzb64" ? gunzipSync(buf) : buf).toString("utf8").trim());
      if (jsonText) return { ok: true, jsonText, exitCode };
    } catch {}
  }
  return {
    ok: false, ...(truncated ? { truncated: true } : {}),
    error: truncated
      ? `Remote output exceeded the 2000-line cap and was truncated; unable to parse full JSON (exit=${exitCode}).`
      : encoding === "gzb64" ? `Failed to decompress or parse remote CLI compressed output (exit=${exitCode}).` : `Remote CLI Base64 output did not contain valid JSON (exit=${exitCode}).`,
  };
}

export function extractMarkedCliJson(
  rawLines: readonly string[], opts: { readonly nonce?: string; readonly truncated?: boolean; readonly panelSession?: boolean } = {},
):
  | { readonly ok: true; readonly jsonText: string; readonly exitCode: number }
  | { readonly ok: false; readonly cliMissing?: boolean; readonly reinitRequired?: boolean; readonly truncated?: boolean; readonly error: string } {
  const lines = rawLines.map(cleanTerminalLine);
  const suffix = opts.nonce ? `:${opts.nonce}` : "";
  const esc = escapeRegExp(suffix);
  const [errRe, reinitRe, endRe, beginGzB64, beginB64, beginPlain] = [
    new RegExp(`^@@OG-ERR${esc}\\s+127\\b`), new RegExp(`^@@OG-REINIT${esc}\\b`), new RegExp(`^@@OG-END${esc}\\s+(-?\\d+)\\b`),
    `@@OG-BEGIN-GZB64${suffix}`, `@@OG-BEGIN-B64${suffix}`, `@@OG-BEGIN${suffix}`,
  ];
  if (lines.some((l) => errRe.test(l.trim()))) return { ok: false, cliMissing: true, error: "owlgate CLI is not installed on the remote host." };
  if (lines.some((l) => reinitRe.test(l.trim()))) return { ok: false, reinitRequired: true, error: "Remote sync script expired; terminal must be recreated." };
  let [endIdx, exitCode] = [-1, 0];
  for (let i = lines.length - 1; i >= 0; i -= 1) { const m = endRe.exec(lines[i]!.trim()); if (m) { endIdx = i; exitCode = Number.parseInt(m[1]!, 10); break; } }
  if (endIdx < 0) {
    const notFound = lines.some((l) => /command not found|not recognized/i.test(l));
    return { ok: false, ...(notFound ? { cliMissing: true } : {}), error: notFound ? "owlgate CLI is not installed on the remote host." : "Remote CLI end marker not received." };
  }
  const brotliMarker = opts.panelSession && opts.nonce ? `@@OG-BEGIN-BRB64${suffix}` : null;
  let beginIdx = -1;
  let mode: "gzb64" | "b64" | "plain" = "plain";
  for (let i = endIdx - 1; i >= 0; i -= 1) {
    const t = lines[i]!.trim();
    if (t === brotliMarker) {
      const encoded = lines.slice(i + 1, endIdx).join("").replace(/\s/g, "");
      try {
        if (encoded.length > STATUS_FRAME_LIMIT) throw new Error("Oversize frame");
        const buf = Buffer.from(encoded, "base64");
        if (buf.toString("base64") !== encoded) throw new Error("Invalid base64");
        const jsonText = brotliDecompressSync(buf, { maxOutputLength: MAX_STATUS_BYTES }).toString("utf8");
        JSON.parse(jsonText);
        return { ok: true, jsonText, exitCode };
      } catch { return { ok: false, error: "Invalid Brotli panel frame." }; }
    }
    if (t === beginGzB64 || t === beginB64 || t === beginPlain) {
      beginIdx = i;
      mode = t === beginGzB64 ? "gzb64" : t === beginB64 ? "b64" : "plain";
      break;
    }
  }
  if (beginIdx < 0) {
    return { ok: false, ...(opts.truncated ? { truncated: true } : {}), error: opts.truncated ? "Remote output exceeded the 2000-line cap and lost the start marker; unable to parse JSON." : "Remote CLI start marker not received (output may have been truncated)." };
  }
  const bodyLines = lines.slice(beginIdx + 1, endIdx);
  if (mode === "gzb64" || mode === "b64") return decodeEncodedCliJson(bodyLines.join(""), mode, exitCode, Boolean(opts.truncated));
  for (const cand of [bodyLines.join("\n").trim(), bodyLines.join("").trim()]) { const jsonText = tryExtractJsonObject(cand); if (jsonText) return { ok: true, jsonText, exitCode }; }
  return { ok: false, error: `Remote CLI did not return valid JSON (exit=${exitCode}).` };
}
