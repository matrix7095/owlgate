// Loaded into every Node process of a sandbox. Records each OwlGate run and answers its HTTP requests.
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const box = process.env.PARITY_BOX;
const host = process.env.PARITY_HOST ?? "local";
const record = (file, entry) => appendFileSync(join(box, file), `${JSON.stringify(entry)}\n`);

if (/[\\/]owlgate(\.bundle)?\.mjs$/.test(process.argv[1] ?? "")) record("runs.jsonl", { host, argv: process.argv.slice(2) });

const offset = Number(process.env.PARITY_CLOCK_OFFSET_MS ?? 0);
if (offset) {
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + offset); }
    static now() { return RealDate.now() + offset; }
  };
}

globalThis.fetch = async (url, init = {}) => {
  const method = init.method ?? "GET";
  const headers = Object.keys(init.headers ?? {}).map((name) => name.toLowerCase()).sort();
  record("http.jsonl", { host, method, url: String(url), headers, body: init.body ? JSON.parse(init.body) : null });
  const rules = JSON.parse(readFileSync(join(box, "http.json"), "utf8"));
  const rule = rules.find((r) => (r.method ?? "GET") === method && String(url).includes(r.url));
  if (rule?.hangs) return new Promise((_, reject) => { const keepAlive = setInterval(() => {}, 1000); init.signal?.addEventListener("abort", () => { clearInterval(keepAlive); reject(init.signal.reason); }); });
  return new Response(JSON.stringify(rule?.body ?? {}), { status: rule?.status ?? 404, headers: rule?.headers ?? {} });
};
