import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { encodePanelStatusFrame, servePanelStatus } from "../../src/apps/cli/panel-status.js";
import { PANEL_STATUS_ARGS, STATUS_FRAME_LIMIT, STATUS_SESSION_FLAG } from "../../src/kernel/panel-status.js";
import { activateSyncTerminals } from "../../src/apps/plugin/hosts/lifetime.js";
import { classifyRemoteCommandPriority, runCliOnPairedEnv } from "../../src/apps/plugin/hosts/run-cli.js";
import { clearSyncTerminals } from "../../src/apps/plugin/hosts/connections.js";
import { extractMarkedCliJson } from "../../src/apps/plugin/hosts/frames.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import { type HostApiBridge, type RemoteExecDiag, type RunOrcaJsonFn } from "../../src/apps/plugin/hosts/types.js";

describe("Paired status session", () => {
  it("uses a bounded Brotli frame only for otherwise oversized status responses", () => {
    const nonce = "123456789abcdef0";
    const json = JSON.stringify({ data: { pipelines: Array.from({ length: 12000 }, (_, i) => ({
      repoId: i, worktreePath: "/project/checkout-" + i, step: "review-" + i % 9, tokens: i * 5,
    })) } });
    expect(gzipSync(json).toString("base64").length).toBeGreaterThan(STATUS_FRAME_LIMIT);
    const lines = encodePanelStatusFrame(json, nonce, 0)!.trim().split("\n");
    expect(lines[0]).toBe("@@OG-BEGIN-BRB64:" + nonce);
    expect(lines.slice(1, -1).join("").length).toBeLessThanOrEqual(STATUS_FRAME_LIMIT);
    expect(extractMarkedCliJson(lines, { nonce }).ok).toBe(false);
    const result = extractMarkedCliJson(lines, { nonce, panelSession: true });
    expect(result.ok && result.jsonText === json).toBe(true);
    expect(extractMarkedCliJson([lines[0]!, "broken", lines.at(-1)!], { nonce, panelSession: true }).ok).toBe(false);
    expect(encodePanelStatusFrame("{}", nonce, 0)).toContain("BEGIN-GZB64");
  });

  it("accepts only bounded refresh tokens in a fixed-scope status process and rereads the store", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-session-"));
    const oldPath = process.env["OWLGATE_V1_DB_PATH"];
    const dbPath = join(dir, "session.sqlite");
    process.env["OWLGATE_V1_DB_PATH"] = dbPath;
    const frames: string[] = [];
    try {
      const input = Readable.from([": og-status-11111111", "11111111\r\n", "resume\n"]);
      const code = await servePanelStatus(["0000000000000000"], input, async (frame) => {
        frames.push(frame);
        if (frames.length === 1) {
          const store = new SqliteV1Store(dbPath);
          try { store.setSetting("paused", "1"); } finally { store.close(); }
        }
      });
      expect(code).toBe(2);
      expect(frames).toHaveLength(2);
      frames.forEach((frame, i) => {
        const decoded = extractMarkedCliJson(frame.split("\n"), { nonce: String(i).repeat(16) });
        expect(decoded.ok && JSON.parse(decoded.jsonText).data.paused).toBe(i === 1);
      });
    } finally {
      if (oldPath === undefined) delete process.env["OWLGATE_V1_DB_PATH"];
      else process.env["OWLGATE_V1_DB_PATH"] = oldPath;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(["host", "cli"])("isolates paired status from writes, recovers expired sessions and unloads (%s)", async (transport) => {
    activateSyncTerminals();
    await clearSyncTerminals({ close: false });
    vi.useFakeTimers();
    const env = "Status-" + transport;
    const terminals = new Map<string, string>();
    const sent: Array<[string, string]> = [];
    const closed: string[] = [];
    const diags: RemoteExecDiag[] = [];
    let expired = false;
    let cursor = 0;
    const create = (text = "") => {
      const id = "term-" + terminals.size;
      terminals.set(id, text);
      return id;
    };
    const send = (id: string, text: string) => {
      sent.push([id, text.trim()]);
      terminals.set(id, text);
    };
    const read = (id: string) => {
      const text = terminals.get(id)!;
      const token = text.trim().startsWith(": og-status-");
      if (expired && token) {
        const tag = text.trim().slice(12);
        return transport === "host" ? [`@@OG-BEGIN-BRB64:${tag}`, "broken", `@@OG-END:${tag} 0`] : [`@@OG-END:${tag} 97`];
      }
      const nonce = token ? text.trim().slice(12) : text.includes(STATUS_SESSION_FLAG)
        ? text.split(STATUS_SESSION_FLAG + " ")[1]!.split(" ")[0] : /-END:([0-9a-f]+)/.exec(text)?.[1];
      const payload = { schema_version: 1, protocol_version: 1, ok: true, command: "status", data: { cliVersion: PLUGIN_VERSION, panelStatusSession: 1 } };
      return [`@@OG-BEGIN:${nonce}`, JSON.stringify(payload), `@@OG-END:${nonce} 0`];
    };
    const hostApi: HostApiBridge = {
      call: async (method, params) => {
        const id = String(params?.["terminalId"]);
        if (method === "workspace.list") return { workspaces: [{ id: "wt", path: "/repo", hostId: "runtime:session" }] };
        if (method === "terminal.create") return { terminalId: create() };
        if (method === "terminal.sendText") { send(id, String(params?.["text"])); return { accepted: true }; }
        if (method === "terminal.read") return { lines: read(id) };
        if (method === "terminal.close") closed.push(id);
        return {};
      },
    };
    const runJson: RunOrcaJsonFn = async (_bin, args) => {
      const value = (flag: string) => args[args.indexOf(flag) + 1]!;
      const id = value("--terminal");
      if (args[0] === "worktree") return { result: { worktrees: [{ id: "wt", path: "/repo" }] } };
      if (args[1] === "create") return { result: { terminal: { handle: create(value("--command")) } } };
      if (args[1] === "send") send(id, value("--text"));
      if (args[1] === "read") return { result: { terminal: { tail: read(id), nextCursor: cursor += 3 } } };
      if (args[1] === "close") closed.push(id);
      return { ok: true };
    };
    const run = (args: readonly string[]) => runCliOnPairedEnv(env, args, {
      ...(transport === "host" ? { hostApi } : {}), runJson, runtimeId: "session", pollIntervalMs: 0,
      sweepOrphans: false, onExecDiag: (diag) => diags.push(diag),
    });
    try {
      const status = [...PANEL_STATUS_ARGS, "--repo-root", "/repo"];
      expect(classifyRemoteCommandPriority(status)).toBe("low");
      expect((await run(status)).ok).toBe(true);
      expect((await run(status)).ok).toBe(true);
      expect((await run(["pause"])).ok).toBe(true);
      await vi.advanceTimersByTimeAsync(60_000);
      expect((await run(status)).ok).toBe(true);
      expect(sent.some(([id, text]) => id === "term-0" && text.includes("'pause'"))).toBe(true);
      expect(sent.at(-1)).toEqual(["term-1", expect.stringMatching(/^: og-status-[a-f0-9]{16}$/)]);
      expect(diags.at(-1)).toMatchObject({ command: "status session", mode: "send", spawns: transport === "host" ? 0 : 2 });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(closed).toEqual([]);
      const other = [...PANEL_STATUS_ARGS, "--repo-root", "/other"];
      expect((await run(other)).ok).toBe(true);
      await vi.advanceTimersByTimeAsync(89_999);
      expect(closed).toEqual(["term-1"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(closed).toEqual(["term-1", "term-2"]);
      expect((await run(other)).ok).toBe(true);
      expired = true;
      expect((await run(other)).ok).toBe(true);
      expect(closed).toContain("term-3");
      expect(diags.at(-1)?.command).toBe("status --all");
      await clearSyncTerminals();
      expired = false;
      await run(status);
      await run(status);
      await clearSyncTerminals({ deactivate: true });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(closed).toHaveLength(terminals.size);
      expect(new Set(closed)).toEqual(new Set(terminals.keys()));
    } finally {
      vi.useRealTimers();
      activateSyncTerminals();
      await clearSyncTerminals();
    }
  });
});
