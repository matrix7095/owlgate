import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const MAX_FULL_READ_BYTES = 4 * 1024 * 1024;
const HEAD_SCAN_BYTES = 128 * 1024;
const TAIL_SCAN_BYTES = 1024 * 1024;
const SAFE_CONV_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SETTINGS_BLOCK_RE = /<USER_SETTINGS_CHANGE>([\s\S]*?)<\/USER_SETTINGS_CHANGE>/g;
const MODEL_CHANGE_RE = /The user changed setting `Model Selection` from [^\r\n]+? to ([^\r\n]+?)(?:\.(?:\s|$)|\r?$)/gm;

function readSlice(filePath: string, offset: number, length: number): string {
  if (length <= 0) return "";
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(length);
    return buf.toString("utf8", 0, readSync(fd, buf, 0, length, offset));
  } finally {
    closeSync(fd);
  }
}

export function extractAntigravityModelFromTranscriptText(text: string): string | null {
  let latest: string | null = null;
  for (const line of text.split("\n")) {
    if (!line.includes("USER_SETTINGS_CHANGE")) continue;
    let parsed: { readonly type?: unknown; readonly content?: unknown };
    try { parsed = JSON.parse(line) as { readonly type?: unknown; readonly content?: unknown }; }
    catch { continue; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    if (parsed.type !== "USER_INPUT" || typeof parsed.content !== "string") continue;
    SETTINGS_BLOCK_RE.lastIndex = 0;
    let blockMatch: RegExpExecArray | null;
    while ((blockMatch = SETTINGS_BLOCK_RE.exec(parsed.content)) !== null) {
      const block = blockMatch[1] ?? "";
      MODEL_CHANGE_RE.lastIndex = 0;
      let modelMatch: RegExpExecArray | null;
      while ((modelMatch = MODEL_CHANGE_RE.exec(block)) !== null) {
        const candidate = modelMatch[1]?.trim();
        if (candidate) latest = candidate;
      }
    }
  }
  return latest;
}

function readModelFromTranscriptFile(transcriptPath: string): string | null {
  try {
    const st = statSync(transcriptPath, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size === 0) return null;
    if (st.size <= MAX_FULL_READ_BYTES) {
      return extractAntigravityModelFromTranscriptText(readFileSync(transcriptPath, "utf8"));
    }
    const tailRaw = readSlice(transcriptPath, st.size - TAIL_SCAN_BYTES, TAIL_SCAN_BYTES);
    const tailNl = tailRaw.indexOf("\n");
    const fromTail = extractAntigravityModelFromTranscriptText(tailNl >= 0 ? tailRaw.slice(tailNl + 1) : tailRaw);
    if (fromTail) return fromTail;
    const headRaw = readSlice(transcriptPath, 0, Math.min(st.size, HEAD_SCAN_BYTES));
    const headNl = headRaw.lastIndexOf("\n");
    return extractAntigravityModelFromTranscriptText(headNl > 0 ? headRaw.slice(0, headNl) : headRaw);
  } catch {
    return null;
  }
}

function readModelFromSettingsFile(settingsPath: string): string | null {
  try {
    const st = statSync(settingsPath, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size === 0 || st.size > 1024 * 1024) return null;
    const parsed = JSON.parse(readFileSync(settingsPath, "utf8")) as { readonly model?: unknown };
    return typeof parsed?.model === "string" && parsed.model.trim() ? parsed.model.trim() : null;
  } catch {
    return null;
  }
}

export function readAntigravityActiveModel(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  const home = env["HOME"]?.trim() || env["USERPROFILE"]?.trim() || homedir();
  const appDataDir = env["ANTIGRAVITY_APP_DATA_DIR"]?.trim() || join(home, ".gemini", "antigravity-cli");
  const convId = env["ANTIGRAVITY_CONVERSATION_ID"]?.trim() || "";
  if (convId && SAFE_CONV_ID_RE.test(convId)) {
    const transcriptPath = join(appDataDir, "brain", convId, ".system_generated", "logs", "transcript.jsonl");
    const fromTranscript = readModelFromTranscriptFile(transcriptPath);
    if (fromTranscript) return fromTranscript;
  }
  return readModelFromSettingsFile(join(appDataDir, "settings.json"));
}
