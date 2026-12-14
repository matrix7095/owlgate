import { createHash } from "node:crypto";
import type { CliOutput } from "../../contracts/index.js";
import { isPlainObject } from "../../kernel/utils.js";
import { MAX_STATUS_BYTES } from "./status-forward.js";

export const HAVE = "x-owlgate-have";
export const DELTA = "x-owlgate-delta";
export const REVISION = "x-owlgate-revision";
export const WAIT = "x-owlgate-wait";

const hash = (json: string) => createHash("sha256").update(json).digest("base64url");
const maxSlots = 64;

function isCounter(key: string, value: unknown): value is number | null {
  return (key === "durationMs" || key === "tokens") && (value === null || typeof value === "number");
}

function summarize(row: unknown) {
  const counters: (number | null)[] = [];
  const signature = hash(JSON.stringify(row, (key, value: unknown) => {
    if (!isCounter(key, value)) return value;
    counters.push(value);
    return null;
  }));
  return { signature, counters };
}

export function pipelineBase(root: string, output: CliOutput) {
  const pipelines = output.data?.["pipelines"];
  if (!Array.isArray(pipelines) || !pipelines.length || pipelines.length > maxSlots) return undefined;
  const rows = pipelines.map((row) => JSON.stringify(row));
  const body = JSON.stringify(output);
  return { root, rows, have: pipelines.map(row => summarize(row).signature).join(","), body, etag: `"${hash(body)}"` };
}

export function encodeStatus(output: CliOutput, have?: string, validator?: string) {
  const full = JSON.stringify(output);
  if (Buffer.byteLength(full) > MAX_STATUS_BYTES) return null;
  const digest = hash(full), etag = `"${digest}"`;
  if (validator === etag) return { body: null, digest: null, etag };
  const rows = output.data?.["pipelines"];
  if (have && have.length < 44 * maxSlots && Array.isArray(rows) && rows.length <= maxSlots) {
    const keys = have.split(",");
    let hits = 0;
    const refs = rows.map((row) => {
      const { signature, counters } = summarize(row);
      const index = keys.indexOf(signature);
      if (index < 0) return row;
      keys[index] = "";
      hits++;
      return [index, ...counters];
    });
    if (hits) {
      return { body: JSON.stringify({ ...output, data: { ...output.data, pipelines: refs } }), digest, etag };
    }
  }
  return { body: full, digest: null, etag };
}

export function restoreStatus(value: unknown, digest: string, base: ReturnType<typeof pipelineBase>): unknown {
  if (!base || !isPlainObject(value) || !isPlainObject(value["data"])) throw new Error("Missing status base");
  const refs = value["data"]["pipelines"];
  if (!Array.isArray(refs) || refs.length > maxSlots) throw new Error("Invalid status delta");
  const used = new Set<number>();
  value["data"]["pipelines"] = refs.map((entry: unknown) => {
    if (isPlainObject(entry)) return entry;
    if (!Array.isArray(entry)) throw new Error("Invalid status reference");
    const index: unknown = entry[0];
    if (typeof index !== "number" || !Number.isInteger(index) || used.has(index) || !base.rows[index]) throw new Error("Invalid status reference");
    used.add(index);
    let cursor = 1;
    const row = JSON.parse(base.rows[index]!, (key, value: unknown) => {
      if (!isCounter(key, value)) return value;
      const next: unknown = entry[cursor++];
      if (!isCounter(key, next)) throw new Error("Invalid status counter");
      return next;
    });
    if (cursor !== entry.length) throw new Error("Unused status counters");
    return row;
  });
  const full = JSON.stringify(value);
  if (Buffer.byteLength(full) > MAX_STATUS_BYTES || hash(full) !== digest) throw new Error("Status digest mismatch");
  return value;
}
