import type { Readable } from "node:stream";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import type { CliOutput } from "../../contracts/index.js";
import { MAX_STATUS_BYTES, PANEL_STATUS_ARGS, STATUS_FRAME_LIMIT, STATUS_SESSION_IDLE_MS } from "../../kernel/panel-status.js";
import { compactWorktreePipelines } from "../../kernel/pipeline/compact.js";
import type { WorktreePipelineView } from "../../kernel/pipeline/types.js";
import { dispatchCli } from "./dispatch.js";

/**
 * Prints the status into a terminal that a panel on another host reads. The panel asks again with a comment line,
 * which does nothing if it reaches a shell, and each answer carries the number of its question.
 */
const LINE_CHARS = 100, MAX_PENDING_CHARS = 256, SMALLER_BYTES = [90_000, 45_000] as const, TOO_LARGE = 97, USAGE = 2;

export function encodePanelStatusFrame(json: string, nonce: string, exitCode: number): string | null {
  const bytes = Buffer.byteLength(json);
  if (bytes > MAX_STATUS_BYTES) return null;
  const gzip = gzipSync(json).toString("base64"), isSmall = gzip.length <= STATUS_FRAME_LIMIT;
  // Brotli packs tighter and takes longer.
  const payload = isSmall ? gzip : brotliCompressSync(json, { params: { [constants.BROTLI_PARAM_QUALITY]: 6, [constants.BROTLI_PARAM_SIZE_HINT]: bytes } }).toString("base64");
  if (payload.length > STATUS_FRAME_LIMIT) return null;
  return `\n@@OG-BEGIN-${isSmall ? "GZB64" : "BRB64"}:${nonce}\n${payload.match(new RegExp(`.{1,${LINE_CHARS}}`, "g"))!.join("\n")}\n@@OG-END:${nonce} ${exitCode}\n`;
}

export async function servePanelStatus(args: readonly string[], input: Readable, write: (frame: string) => Promise<void>): Promise<number> {
  const [nonce = "", encodedRoot] = args, root = encodedRoot === undefined ? null : decodeRoot(encodedRoot);
  if (!/^[a-f0-9]{16}$/.test(nonce) || args.length > 2 || root === undefined) return USAGE;
  const answer = async (id: string): Promise<boolean> => {
    const frame = await readFrame(root, id);
    await write(frame ?? `\n@@OG-END:${id} ${TOO_LARGE}\n`);
    return frame !== null;
  };
  return await answer(nonce) ? answerQuestions(input, answer) : 0;
}

/** Undefined unless it is a full path, encoded in the one way that the panel encodes it. */
function decodeRoot(encoded: string): string | undefined {
  const root = Buffer.from(encoded, "base64url").toString();
  return root.startsWith("/") && !root.includes("\0") && Buffer.from(root).toString("base64url") === encoded ? root : undefined;
}

/** Null when even the smallest status does not fit into the terminal. */
async function readFrame(root: string | null, nonce: string): Promise<string | null> {
  const { output, exitCode } = await dispatchCli([...PANEL_STATUS_ARGS, "--json", ...(root ? ["--repo-root", root] : [])], { cwd: process.cwd() }), encode = (answer: CliOutput) => encodePanelStatusFrame(JSON.stringify(answer), nonce, exitCode);
  const frame = encode(output), pipelines = output.data?.["pipelines"], shown = output.data?.["repoRoot"], activeRepoRoot = typeof shown === "string" ? shown : root;
  if (frame !== null || !Array.isArray(pipelines)) return frame;
  for (const maxJsonBytes of SMALLER_BYTES) {
    const smaller = encode({ ...output, data: { ...output.data, pipelines: compactWorktreePipelines(pipelines as readonly WorktreePipelineView[], { activeRepoRoot, maxJsonBytes }) } });
    if (smaller !== null) return smaller;
  }
  return null;
}

/** Ends when the panel closes the input, sends anything else, or stays silent. */
async function answerQuestions(input: Readable, answer: (nonce: string) => Promise<boolean>): Promise<number> {
  const idle = setTimeout(() => input.push(null), STATUS_SESSION_IDLE_MS);
  let pending = "";
  try {
    for await (const chunk of input) {
      pending += String(chunk);
      if (pending.length > MAX_PENDING_CHARS) return USAGE;
      const lines = pending.split("\n");
      pending = lines.pop()!;
      for (const line of lines) {
        const nonce = /^: og-status-([a-f0-9]{16})\r?$/.exec(line)?.[1];
        if (!nonce) return USAGE;
        if (!await answer(nonce)) return 0;
        idle.refresh();
      }
    }
    return 0;
  } finally { clearTimeout(idle); }
}
