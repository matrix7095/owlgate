import { createHash, randomBytes } from "node:crypto";

export const FRAME_LINE_WIDTH = 64;
export const FRAME_MAX_LINES = 2000;
export const FRAME_MAX_RAW_BYTES = 96 * 1024;

export interface DecodedFrame {
  readonly id: string;
  readonly sha256: string;
  readonly payload: string;
}

export function encodeFrame(payload: string, id?: string): string {
  const frameId = id ?? randomBytes(8).toString("hex");
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(frameId)) {
    throw new Error(`Invalid frame id: ${frameId}`);
  }
  const buf = Buffer.from(payload, "utf8");
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const b64 = buf.toString("base64");
  const lines: string[] = [`@@OG-BEGIN ${frameId} ${sha256}`];
  for (let i = 0; i < b64.length; i += FRAME_LINE_WIDTH) {
    lines.push(b64.slice(i, i + FRAME_LINE_WIDTH));
  }
  lines.push(`@@OG-END ${frameId}`);
  return `${lines.join("\n")}\n`;
}

export function decodeFrame(terminalOutput: string): DecodedFrame {
  const stripped = terminalOutput.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/\r\n?/g, "\n");
  const beginMatch = /^@@OG-BEGIN\s+([A-Za-z0-9_-]{8,64})\s+([0-9a-f]{64})$/m.exec(stripped);
  if (!beginMatch) {
    throw new Error("Frame begin marker @@OG-BEGIN not found.");
  }
  const id = beginMatch[1]!;
  const expectedHash = beginMatch[2]!;
  const afterBegin = stripped.slice(beginMatch.index + beginMatch[0].length);
  const endMarker = `@@OG-END ${id}`;
  const endIndex = afterBegin.indexOf(endMarker);
  if (endIndex === -1) {
    throw new Error(`Frame end marker "${endMarker}" not found.`);
  }
  const b64Body = afterBegin
    .slice(0, endIndex)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("");
  const raw = Buffer.from(b64Body, "base64");
  const actualHash = createHash("sha256").update(raw).digest("hex");
  if (actualHash !== expectedHash) {
    throw new Error(`Frame checksum mismatch: expected ${expectedHash}, got ${actualHash}`);
  }
  return {
    id,
    sha256: actualHash,
    payload: raw.toString("utf8"),
  };
}
