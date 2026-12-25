import type { SnapshotBoard } from "../snapshots/board.js";
import type { BackoffTable } from "../snapshots/fallback.js";
import type { V1PingResult } from "../views/replies.js";
import type { DiagnosticsLog } from "./diagnostics-log.js";
import type { HostClients } from "./host-clients.js";
import type { SnapshotCache } from "./snapshot-cache.js";

interface Parts { readonly clients: HostClients; readonly snapshots: SnapshotCache; readonly board: SnapshotBoard; readonly backoff: BackoffTable; readonly log: DiagnosticsLog; readonly now: () => number }

/** Asks a host for its version, to see whether it answers and how fast. */
export async function pingHost({ clients, snapshots, board, backoff, log, now }: Parts, hostId: string): Promise<V1PingResult> {
  const client = await clients.for(hostId), countBefore = log.commandCount(hostId), startedAt = now(), reply = await client.ping(), durationMs = Math.max(0, Math.round(now() - startedAt)), known = snapshots.last(hostId);
  if (!reply) return { ok: true, durationMs: 0, cliVersion: known?.cliVersion ?? null, connectionStats: board.connectionStats(hostId, known?.hosts ?? []) };
  const { ok, version, error } = reply;
  // The transport counts its commands itself, except when a test replaced it.
  if (log.commandCount(hostId) === countBefore) log.timings.record(hostId, { durationMs, spawns: null, ok, atMs: now(), ...(error ? { error } : {}) });
  log.add({ level: ok ? "info" : "warn", event: "v1.ping", hostId, durationMs, detail: ok ? `version=${version ?? "ok"}` : error ?? "ping failed" });
  if (ok) backoff.clear(hostId);
  const connectionStats = board.connectionStats(hostId, known?.hosts ?? []);
  snapshots.update(hostId, { connectionStats });
  return { ok, durationMs, cliVersion: version, ...(error ? { error } : {}), connectionStats };
}
