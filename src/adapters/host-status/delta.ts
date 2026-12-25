import { createHash } from "node:crypto";
import type { CliOutput } from "../../contracts/index.js";
import { MAX_STATUS_BYTES } from "../../kernel/panel-status.js";
import { isPlainObject } from "../../kernel/utils.js";

/** Sends only the timelines that the other side does not have yet. The other side names the ones that it has by their hash. */
export const HAVE = "x-owlgate-have", DELTA = "x-owlgate-delta", REVISION = "x-owlgate-revision", WAIT = "x-owlgate-wait";
const MAX_ROWS = 64, HASH_CHARS = 44;

const hash = (json: string): string => createHash("sha256").update(json).digest("base64url");
type Counter = number | null;
/** These grow while a worker runs, so they are sent apart from the row, in the order in which they stand in it. */
const isCounter = (key: string, value: unknown): value is Counter => (key === "durationMs" || key === "tokens") && (value === null || typeof value === "number");

function signRow(row: unknown): { readonly signature: string; readonly counters: readonly Counter[] } {
  const counters: Counter[] = [], json = JSON.stringify(row, (key, value: unknown) => {
    if (!isCounter(key, value)) return value;
    counters.push(value);
    return null;
  });
  return { signature: hash(json), counters };
}

export interface StatusBase { readonly root: string; readonly rows: readonly string[]; readonly have: string; readonly body: string; readonly etag: string }
/** What the asking side keeps of an answer. */
export function pipelineBase(root: string, output: CliOutput): StatusBase | undefined {
  const pipelines = output.data?.["pipelines"], body = JSON.stringify(output);
  if (!Array.isArray(pipelines) || pipelines.length === 0 || pipelines.length > MAX_ROWS) return undefined;
  return { root, rows: pipelines.map((row) => JSON.stringify(row)), have: pipelines.map((row) => signRow(row).signature).join(","), body, etag: `"${hash(body)}"` };
}

export interface EncodedStatus { readonly body: string | null; readonly digest: string | null; readonly etag: string }
/** `body` is null when the other side has this very answer. `digest` is set when the body is a delta. Null for an answer that is too large. */
export function encodeStatus(output: CliOutput, have?: string, validator?: string): EncodedStatus | null {
  const full = JSON.stringify(output), digest = hash(full), etag = `"${digest}"`, rows = output.data?.["pipelines"];
  if (Buffer.byteLength(full) > MAX_STATUS_BYTES) return null;
  if (validator === etag) return { body: null, digest: null, etag };
  const refs = have && have.length < HASH_CHARS * MAX_ROWS && Array.isArray(rows) && rows.length <= MAX_ROWS ? referToKnown(rows, have.split(",")) : null;
  return refs ? { body: JSON.stringify({ ...output, data: { ...output.data, pipelines: refs } }), digest, etag } : { body: full, digest: null, etag };
}

/** Null when the other side has none of the rows. */
function referToKnown(rows: readonly unknown[], known: readonly string[]): readonly unknown[] | null {
  const used = new Set<number>(), refs = rows.map((row) => {
    const { signature, counters } = signRow(row), index = known.findIndex((key, i) => key === signature && !used.has(i));
    if (index < 0) return row;
    used.add(index);
    return [index, ...counters];
  });
  return used.size > 0 ? refs : null;
}

/** Throws unless the result is, byte for byte, the answer that the other side meant. */
export function restoreStatus(value: unknown, digest: string, base: StatusBase | undefined): unknown {
  if (!base || !isPlainObject(value) || !isPlainObject(value["data"])) throw new Error("Missing status base");
  const { pipelines: refs } = value["data"], used = new Set<unknown>();
  if (!Array.isArray(refs) || refs.length > MAX_ROWS) throw new Error("Invalid status delta");
  const pipelines = refs.map((entry: unknown) => {
    if (isPlainObject(entry)) return entry;
    const [index, ...counters]: readonly unknown[] = Array.isArray(entry) ? entry : [], row = typeof index === "number" && !used.has(index) ? base.rows[index] : undefined;
    if (!row) throw new Error("Invalid status reference");
    used.add(index);
    return restoreRow(row, counters);
  }), restored = { ...value, data: { ...value["data"], pipelines } }, full = JSON.stringify(restored);
  if (Buffer.byteLength(full) > MAX_STATUS_BYTES || hash(full) !== digest) throw new Error("Status digest mismatch");
  return restored;
}

function restoreRow(row: string, counters: readonly unknown[]): unknown {
  let read = 0;
  const restored: unknown = JSON.parse(row, (key, value: unknown) => {
    if (!isCounter(key, value)) return value;
    const next = counters[read++];
    if (!isCounter(key, next)) throw new Error("Invalid status counter");
    return next;
  });
  if (read !== counters.length) throw new Error("Unused status counters");
  return restored;
}
