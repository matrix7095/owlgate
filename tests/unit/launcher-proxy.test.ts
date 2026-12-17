import { spawnSync } from "node:child_process";
import http from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "../..");
const hasInProcessProxy = typeof (http as { setGlobalProxyFromEnv?: unknown }).setGlobalProxyFromEnv === "function";

describe("bin/owlgate.mjs proxy handling", () => {
  let dir: string, log: string, preload: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "owlgate-launcher-"));
    log = join(dir, "starts.log");
    preload = join(dir, "count.mjs");
    // Every Node process that starts records itself, so a re-exec shows up as a second line.
    writeFileSync(preload, `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(log)}, process.env.NODE_USE_ENV_PROXY === "1" ? "proxy\\n" : "plain\\n");\n`);
    writeFileSync(log, "");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = (env: Record<string, string>) => {
    const base = { ...process.env };
    for (const k of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NODE_USE_ENV_PROXY", "NODE_OPTIONS"]) delete base[k];
    // NODE_OPTIONS (not argv) so a re-exec'd child loads the counter too.
    return spawnSync(process.execPath, [join(ROOT, "bin", "owlgate.mjs"), "--version"], {
      cwd: ROOT, encoding: "utf8", env: { ...base, NODE_OPTIONS: `--import ${pathToFileURL(preload).href}`, ...env },
    });
  };
  const starts = () => readFileSync(log, "utf8").split("\n").filter(Boolean);

  it.runIf(hasInProcessProxy)("enables proxy support without starting a second Node process", () => {
    const res = run({ HTTPS_PROXY: "http://127.0.0.1:9" });
    expect(res.status).toBe(0);
    expect(starts()).toEqual(["plain"]);
  });

  it("starts once when no proxy is configured", () => {
    expect(run({}).status).toBe(0);
    expect(starts()).toEqual(["plain"]);
  });
});
