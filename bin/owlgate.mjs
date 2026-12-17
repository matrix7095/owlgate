#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const major = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
if (major < 24) {
  console.error(
    `owlgate requires Node.js >= 24.0.0 (found ${process.versions.node}). Use Orca's bundled Node >= 24.`,
  );
  process.exit(1);
}

// Section 4.8 & Appendix A-9: Node 24 fetch requires NODE_USE_ENV_PROXY=1 for proxy env vars.
const hasProxy = Boolean(
  process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy,
);
if (hasProxy && process.env.NODE_USE_ENV_PROXY !== "1") {
  const http = await import("node:http");
  if (typeof http.setGlobalProxyFromEnv === "function") {
    // Newer Node 24 releases can turn on env proxy support in-process, which saves starting a
    // second Node for every command (including the pre-push hook) when a proxy is configured.
    http.setGlobalProxyFromEnv();
    process.env.NODE_USE_ENV_PROXY = "1"; // keep child Node processes on the proxy too
  } else {
    const rerun = spawnSync(process.execPath, process.argv.slice(1), {
      stdio: "inherit",
      env: { ...process.env, NODE_USE_ENV_PROXY: "1" },
    });
    process.exit(rerun.status ?? 1);
  }
}

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const cliArgs = process.argv.slice(2);
const isVerTok = (s) => s === "--version" || s === "-v" || s === "version";
if ((cliArgs.length === 1 && isVerTok(cliArgs[0])) || (cliArgs.length === 2 && ((isVerTok(cliArgs[0]) && cliArgs[1] === "--json") || (cliArgs[0] === "--json" && isVerTok(cliArgs[1]))))) {
  try {
    const v = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))?.version;
    if (typeof v === "string" && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(v)) {
      const out = `${JSON.stringify({ schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: v, protocolVersion: 1, protocolRange: ">=1 <2", nodeVersion: process.version } })}\n`;
      await new Promise((done) => { process.stdout.write(out, () => done(undefined)); });
      process.exit(0);
    }
  } catch {}
}

const distBundle = join(root, "dist", "owlgate.mjs");
const shippedBundle = join(root, "bin", "owlgate.bundle.mjs");
const bundlePath = existsSync(distBundle) ? distBundle : shippedBundle;
if (!existsSync(bundlePath)) {
  console.error(`Missing bundle ${distBundle} or ${shippedBundle}. Run \`pnpm run build\` first.`);
  process.exit(1);
}

const mod = await import(pathToFileURL(bundlePath).href);
if (typeof mod.runCliMain === "function") {
  await mod.runCliMain();
}
