import { runAsync } from "./process.js";

const TIMEOUT_MS = 5_000;
type Command = readonly [file: string, ...args: string[]];
const WINDOWS: readonly Command[] = [["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())"]];
const LINUX: readonly Command[] = [["wl-copy"], ["xclip", "-selection", "clipboard"], ["xsel", "--clipboard", "--input"]];

/** False when no program of this system took the text. */
export async function copyToSystemClipboard(text: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  for (const [file, ...args] of platform === "win32" ? WINDOWS : platform === "darwin" ? [["pbcopy"] as const] : LINUX) {
    const { exitCode, timedOut } = await runAsync(file, args, { timeoutMs: TIMEOUT_MS, input: text });
    if (exitCode === 0 && !timedOut) return true;
  }
  return false;
}
