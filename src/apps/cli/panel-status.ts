import type { Readable } from "node:stream";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { PANEL_STATUS_ARGS, STATUS_FRAME_LIMIT, STATUS_SESSION_IDLE_MS } from "../shared/panel-status.js";
import { compactWorktreePipelines } from "../shared/pipeline-compact.js";
import type { WorktreePipelineView } from "../shared/pipeline-view.js";
import { MAX_STATUS_BYTES } from "../shared/status-forward.js";
import { dispatchCli } from "./dispatch.js";

export function encodePanelStatusFrame(json: string, nonce: string, exitCode: number): string | null {
  const bytes = Buffer.byteLength(json);
  if (bytes > MAX_STATUS_BYTES) return null;
  let codec = "GZB64", payload = gzipSync(json).toString("base64");
  if (payload.length > STATUS_FRAME_LIMIT) {
    codec = "BRB64";
    payload = brotliCompressSync(json, { params: {
      [constants.BROTLI_PARAM_QUALITY]: 6, [constants.BROTLI_PARAM_SIZE_HINT]: bytes,
    } }).toString("base64");
  }
  if (payload.length > STATUS_FRAME_LIMIT) return null;
  const lines = payload.match(/.{1,100}/g)!.join("\n");
  return `\n@@OG-BEGIN-${codec}:${nonce}\n${lines}\n@@OG-END:${nonce} ${exitCode}\n`;
}

export async function servePanelStatus(
  args: readonly string[], input: Readable, write: (frame: string) => Promise<void>,
): Promise<number> {
  const [initial, encodedRoot] = args;
  if (!initial || !/^[a-f0-9]{16}$/.test(initial) || args.length > 2) return 2;
  const argv: string[] = [...PANEL_STATUS_ARGS, "--json"];
  let activeRepoRoot: string | null = null;
  if (encodedRoot !== undefined) {
    const root = Buffer.from(encodedRoot, "base64url").toString();
    if (!root.startsWith("/") || root.includes("\0") || Buffer.from(root).toString("base64url") !== encodedRoot) return 2;
    activeRepoRoot = root;
    argv.push("--repo-root", root);
  }

  async function refresh(nonce: string): Promise<boolean> {
    const result = await dispatchCli(argv, { cwd: process.cwd() });
    let frame = encodePanelStatusFrame(JSON.stringify(result.output), nonce, result.exitCode);
    const pipelines = result.output.data?.["pipelines"];
    if (frame === null && Array.isArray(pipelines)) {
      const resolvedRoot = typeof result.output.data?.["repoRoot"] === "string" ? result.output.data["repoRoot"] : activeRepoRoot;
      for (const maxJsonBytes of [90_000, 45_000]) {
        const tightened = compactWorktreePipelines(pipelines as readonly WorktreePipelineView[], { activeRepoRoot: resolvedRoot, maxJsonBytes });
        frame = encodePanelStatusFrame(JSON.stringify({ ...result.output, data: { ...result.output.data, pipelines: tightened } }), nonce, result.exitCode);
        if (frame !== null) break;
      }
    }
    await write(frame ?? `\n@@OG-END:${nonce} 97\n`);
    return frame !== null;
  }

  if (!await refresh(initial)) return 0;
  const expiry = setTimeout(() => input.push(null), STATUS_SESSION_IDLE_MS);
  let pending = "";
  try {
    for await (const chunk of input) {
      pending += String(chunk);
      if (pending.length > 256) return 2;
      let end: number;
      while ((end = pending.indexOf("\n")) >= 0) {
        const match = /^: og-status-([a-f0-9]{16})\r?$/.exec(pending.slice(0, end));
        pending = pending.slice(end + 1);
        if (!match) return 2;
        if (!await refresh(match[1]!)) return 0;
        expiry.refresh();
      }
    }
    return 0;
  } finally {
    clearTimeout(expiry);
  }
}
