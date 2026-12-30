import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { Agent, get, request } from "node:https";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buffer } from "node:stream/consumers";
import { gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { REVISION } from "../../src/adapters/host-status/delta.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { handleV1Status } from "../../src/apps/cli/commands/status-report-cmd.js";
import { forwardLedger } from "../../src/apps/cli/forward-ledger.js";
import { createStatusForward } from "../../src/apps/cli/status-forward.js";
import { dispatchCli } from "../../src/apps/cli/dispatch.js";
import { LOOPBACK, readForwardCredentials, STATUS_PATH } from "../../src/adapters/host-status/forward-config.js";
import { PANEL_STATUS_ARGS } from "../../src/kernel/panel-status.js";
import { activateSyncTerminals } from "../../src/apps/plugin/hosts/lifetime.js";
import { clearSyncTerminals } from "../../src/apps/plugin/hosts/connections.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import { runCliOnPairedEnv } from "../../src/apps/plugin/hosts/run-cli.js";
import { readForwardedStatus, type ForwardMetrics } from "../../src/adapters/host-status/client.js";

const gitOpenSSL = "C:/Program Files/Git/usr/bin/openssl.exe";
function issue(dir: string, role: "client" | "server") {
  mkdirSync(dir, { recursive: true });
  execFileSync(process.platform === "win32" && existsSync(gitOpenSSL) ? gitOpenSSL : "openssl", [
    "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes",
    "-subj", "/CN=" + role, "-days", "1", "-keyout", "key.pem", "-out", "cert.pem",
    "-addext", "basicConstraints=critical,CA:FALSE", "-addext", "extendedKeyUsage=" + role + "Auth",
    "-addext", "subjectAltName=IP:127.0.0.1",
  ], { cwd: dir, stdio: "pipe" });
  chmodSync(join(dir, "key.pem"), 0o600);
}

const config = (path: string, data: object) => writeFileSync(join(path, "config.json"), JSON.stringify(data));

function configurePair(client: string, remote: string, root: string) {
  issue(client, "client");
  issue(remote, "server");
  copyFileSync(join(client, "cert.pem"), join(remote, "peer.pem"));
  copyFileSync(join(remote, "cert.pem"), join(client, "peer.pem"));
  config(remote, { port: 18765, roots: [root] });
}

const start = Date.parse("2026-12-20T02:15:00Z");

function startWorker(store: SqliteV1Store, root: string) {
  const ts = new Date(start - 240_000).toISOString();
  const running = { caseId: "live", role: "reviewer", kind: "review", repo: "org/app", branch: "main",
    worktreePath: root, status: "running", round: 1, baseSha: null, lastReviewedSha: null,
    planPath: null, planHash: null, createdAt: ts, updatedAt: ts } as const;
  store.beginRunningCase(running);
  store.db.prepare("INSERT INTO rounds(case_id,round,trigger,reason,started_at) VALUES('live',1,'manual','test',?)").run(ts);
  store.recordWorkerCheck(running.caseId, running.round, start);
  return store.getCase(running.caseId)!;
}

it("matches fresh status across two confirmation gaps on one unconditional HTTPS connection", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "owlgate-forward-clock-")));
  const root = join(home, "repo"), dbPath = join(home, "store.sqlite");
  const client = join(home, "client"), remote = join(home, "server");
  const store = new SqliteV1Store(dbPath), agent = new Agent({ keepAlive: true, maxSockets: 1 });
  let server: ReturnType<typeof createStatusForward>["server"] | undefined;
  try {
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    vi.stubEnv("ORCA_USER_DATA_PATH", home);
    vi.stubEnv("OWLGATE_V1_DB_PATH", dbPath);
    execFileSync("git", ["init", "-q", root]);
    configurePair(client, remote, root);
    const running = startWorker(store, root);
    server = createStatusForward(PLUGIN_VERSION, remote, dbPath).server;
    server.listen(0, LOOPBACK);
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Expected TCP");
    const path = STATUS_PATH + Buffer.from(root).toString("base64url");
    const options = { ...readForwardCredentials(client).tls, hostname: LOOPBACK, port: addr.port, path, agent };
    const args = parseCliArgs([...PANEL_STATUS_ARGS, "--repo-root", root, "--json"]);
    const check = async (elapsed: number, lastContact?: number) => {
      vi.setSystemTime(start + elapsed);
      const req = get(options);
      const [res] = await once(req, "response");
      expect(req.hasHeader("if-none-match")).toBe(false);
      expect(req.reusedSocket).toBe(elapsed !== 0);
      expect(res.statusCode).toBe(200);
      const sent = JSON.parse(gunzipSync(await buffer(res)).toString("utf8"));
      const step = sent.data.pipelines[0].steps[0];
      expect(step).toMatchObject({ caseId: running.caseId, verdict: "running", sessionAlive: lastContact === undefined });
      expect(step.unconfirmedSince).toBe(lastContact === undefined ? undefined : new Date(lastContact).toISOString());
      const fresh = new SqliteV1Store(dbPath, { readOnly: true });
      try {
        expect(sent).toEqual(handleV1Status(args, { cwd: root }, PLUGIN_VERSION, fresh, true).output);
      } finally { fresh.close(); }
      return res.headers[REVISION];
    };
    const first = await check(0);
    expect(first).toBeTruthy();
    expect(await check(179_999)).toBe(first);
    expect(await check(180_000, start)).toBe(first);
    expect(await check(180_001, start)).toBe(first);
    expect(await check(600_000, start)).toBe(first);
    const heartbeat = start + 600_001;
    store.recordWorkerCheck(running.caseId, running.round, heartbeat);
    const second = await check(600_001);
    expect(second).not.toBe(first);
    expect(await check(780_001, heartbeat)).toBe(second);
    store.setSetting("unrelated", "1");
    expect(await check(900_000, heartbeat)).not.toBe(second);
    expect(store.getCase(running.caseId)).toEqual(running);
  } finally {
    vi.useRealTimers();
    agent.destroy();
    if (server?.listening) await new Promise<void>((done) => server!.close(() => done()));
    store.close();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);

it("reuses stable history and round details while confirmation changes in either clock direction", () => {
  const home = mkdtempSync(join(tmpdir(), "owlgate-forward-cache-")), path = join(home, "store.sqlite");
  const writer = new SqliteV1Store(path), ledger = forwardLedger(path);
  try {
    const running = startWorker(writer, home);
    writer.upsertCase({ ...running, caseId: "done", status: "pass", updatedAt: new Date(start).toISOString() });
    const read = () => ledger.current().store.readStatusHistory();
    vi.setSystemTime(start);
    const initial = read();
    expect(read()).toBe(initial);
    vi.setSystemTime(start + 180_000);
    const expired = read();
    expect(expired[1]!.c.unconfirmedSince).toBe(new Date(start).toISOString());
    expect(initial[1]!.c).not.toHaveProperty("unconfirmedSince");
    expect(expired[0]).toBe(initial[0]);
    expect(expired[1]!.rounds).toBe(initial[1]!.rounds);
    expect(expired[1]!.findings).toBe(initial[1]!.findings);
    expect(read()).toBe(expired);
    vi.setSystemTime(start);
    expect(read()).toStrictEqual(initial);
    writer.setSetting("unrelated", "1");
    expect(read()[0]).not.toBe(initial[0]);

    // Finish the case between checking the revision and refreshing its cached confirmation.
    const { store } = ledger.current();
    writer.upsertCase({ ...running, status: "pass" });
    vi.setSystemTime(start + 180_000);
    expect(store.readStatusHistory()[1]!.c.status).toBe("pass");
  } finally {
    vi.useRealTimers();
    ledger.close();
    writer.close();
    rmSync(home, { recursive: true, force: true });
  }
});

it("forwards only pinned, scoped status, preserving large snapshots and recovering from failures", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "owlgate-forward-")));
  const root = join(home, "repo"), dbPath = join(home, "store.sqlite");
  const dir = join(home, ".config", "owlgate", "forward"), client = join(dir, "runtime"), remote = join(dir, "server");
  const identity = { name: "test-host", envId: "paired-id", runtimeId: "runtime" };
  const environments = () => [{ name: identity.name, id: identity.envId, runtimeId: identity.runtimeId }];
  const metrics: ForwardMetrics[] = [];
  const target = { ...identity, root, version: PLUGIN_VERSION, environments, onMetrics: (sample: ForwardMetrics) => metrics.push(sample) };
  const warn = vi.fn(), read = () => readForwardedStatus(client, target, 5000, warn);
  const argv = [...PANEL_STATUS_ARGS, "--repo-root", root];
  let server: ReturnType<typeof createStatusForward>["server"] | undefined;
  try {
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    vi.stubEnv("ORCA_USER_DATA_PATH", home);
    vi.stubEnv("OWLGATE_V1_DB_PATH", dbPath);
    writeFileSync(join(home, "orca-environments.json"), JSON.stringify({ environments: environments() }));
    mkdirSync(root);
    execFileSync("git", ["init", "-q"], { cwd: root });
    configurePair(client, remote, root);
    const store = new SqliteV1Store(dbPath);
    const ts = new Date().toISOString();
    try {
      store.upsertCase({ caseId: "test", role: "reviewer", kind: "review", repo: "x", branch: "main",
        worktreePath: root, status: "block", round: 1, baseSha: null, lastReviewedSha: null, planPath: null,
        planHash: null, createdAt: ts, updatedAt: ts });
      const insert = store.db.prepare("INSERT INTO findings(case_id,finding_id,first_round,last_round,severity,claim,status) VALUES('test',?,1,1,'major',?,'open')");
      for (let i = 0; i < 500; i++) insert.run(String(i), randomBytes(240).toString("base64"));
    } finally { store.close(); }
    const normal = await dispatchCli([...argv, "--json"], { cwd: root, v1DbPath: dbPath });
    const before = readFileSync(dbPath);
    server = createStatusForward(PLUGIN_VERSION, remote, dbPath).server;
    server.listen(0, LOOPBACK);
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Expected TCP");
    expect(addr.address).toBe(LOOPBACK);
    config(client, { ...identity, port: addr.port });
    const tls = readForwardCredentials(client).tls;
    const check = (method: string, path: string, auth: boolean) => new Promise<number | undefined>((resolve, reject) => {
      const req = request({ hostname: LOOPBACK, port: addr.port, agent: false, method, path, ...(auth ? tls : { ca: tls.ca }) },
        (res) => { res.resume(); resolve(res.statusCode); });
      req.on("error", reject);
      req.end();
    });
    const url = STATUS_PATH + Buffer.from(root).toString("base64url");
    await expect(check("GET", url, false)).rejects.toThrow();
    expect(await check("POST", url, true)).toBe(404);
    expect(await check("GET", url + "x", true)).toBe(404);
    expect(await readForwardedStatus(client, { ...target, envId: "another" }, 1000, warn)).toBeNull();
    expect(warn).toHaveBeenCalledWith("fallback=identity");
    warn.mockClear();
    expect(await readForwardedStatus(client, { ...target, root: root + "-denied" }, 5000, warn)).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("fallback=scope code=404"));
    warn.mockClear();
    const status = await read();
    expect(warn).not.toHaveBeenCalled();
    expect(JSON.stringify(status).length).toBeGreaterThan(100000);
    expect(status).toEqual(normal.output);
    expect(readFileSync(dbPath)).toEqual(before);
    activateSyncTerminals();
    const onExecDiag = vi.fn(), runJson = vi.fn().mockResolvedValue({});
    const probe = () => runCliOnPairedEnv(identity.name, argv, { ...identity, onExecDiag, runJson });
    expect((await probe()).ok).toBe(true);
    expect(onExecDiag).toHaveBeenCalledWith(expect.objectContaining({ command: "status forward", spawns: 0 }));
    expect(runJson).not.toHaveBeenCalled();
    const write = await runCliOnPairedEnv(identity.name, ["pause"], { ...identity, runJson });
    expect(write.ok).toBe(false);
    expect(runJson).toHaveBeenCalled();
    runJson.mockClear();
    const notified = vi.fn();
    const watched = await readForwardedStatus(client, { ...target, watch: () => notified }, 5000, warn);
    expect(watched).toEqual(status);
    expect(metrics.at(-1)?.delta).toBe(true);
    expect(metrics.at(-1)!.bytes).toBeLessThan(metrics[0]!.bytes / 10);
    expect(notified).not.toHaveBeenCalled();
    const changed = new SqliteV1Store(dbPath);
    try { changed.setSetting("paused", "1"); } finally { changed.close(); }
    await vi.waitFor(() => expect(notified).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect((await read())?.data?.["paused"]).toBe(true);
    expect(metrics.at(-1)?.delta).toBe(true);
    expect(metrics.at(-1)!.bytes).toBeGreaterThan(0);
    expect(metrics.at(-1)!.bytes).toBeLessThan(metrics[0]!.bytes / 10);
    server.closeAllConnections();
    await new Promise<void>((done) => server!.close(() => done()));
    expect((await probe()).ok).toBe(false);
    expect(runJson).toHaveBeenCalled();
    server.listen(addr.port, LOOPBACK);
    await once(server, "listening");
    expect(await read()).toBeNull();
    await vi.waitFor(async () => expect((await read())?.ok).toBe(true), { timeout: 4000, interval: 120 });
    expect(metrics.at(-1)?.delta).toBe(false);
    const wrong = join(dir, "wrong");
    issue(wrong, "server");
    copyFileSync(join(wrong, "cert.pem"), join(client, "peer.pem"));
    expect(await read()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    await clearSyncTerminals({ close: false });
    copyFileSync(join(remote, "cert.pem"), join(client, "peer.pem"));
    expect((await read())?.ok).toBe(true);
    writeFileSync(join(client, "peer.pem"), "broken");
    warn.mockClear();
    expect(await read()).toBeNull();
    expect(await read()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("fallback=config"));
  } finally {
    await clearSyncTerminals({ close: false });
    server?.closeAllConnections();
    if (server?.listening) await new Promise<void>((done) => server!.close(() => done()));
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
}, 30000);
