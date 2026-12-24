import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type DiagnosticLogEntry, formatDiagnosticReport, redactSecrets } from "../diagnostics.js";
import { PLUGIN_VERSION } from "../plugin-version.js";
import type { BackoffTable } from "../snapshots/fallback.js";
import type { V1DiagnosticsExportResponse, V1DiagnosticsListResponse } from "../views/replies.js";
import type { DiagnosticsLog } from "./diagnostics-log.js";
import type { SnapshotCache } from "./snapshot-cache.js";

const MAX_COPY_CHARS = 256_000;
interface Parts { readonly log: DiagnosticsLog; readonly snapshots: SnapshotCache; readonly backoff: BackoffTable; readonly copy: (text: string) => Promise<boolean>; readonly logsDir?: string | undefined }

/** The log of a host as a text that the owner can send to somebody else, so it never holds a secret. */
export class DiagnosticsReport {
  constructor(private readonly parts: Parts) {}

  async list(hostId: string): Promise<V1DiagnosticsListResponse & { readonly hostId: string }> {
    const entries = await this.parts.log.entriesFor(hostId);
    return { hostId, entries, reportText: this.describe(hostId, entries) };
  }
  private describe(hostId: string, entries: readonly DiagnosticLogEntry[]): string {
    const { snapshots, backoff } = this.parts, snap = snapshots.last(hostId);
    return formatDiagnosticReport({
      generatedAt: new Date().toISOString(), pluginVersion: PLUGIN_VERSION, platform: process.platform, nodeVersion: process.version, activeHostId: hostId, cliVersion: snap?.cliVersion ?? null,
      lastSuccessAt: snap?.timelineSyncedAt ?? snap?.lastSuccessAt ?? null, ...(snap ? { stale: Boolean(snap.dataStale || snap.persistPruned) } : {}), retryMs: backoff.waitMs(hostId), entries,
    });
  }

  async copy(text: unknown): Promise<{ readonly ok: boolean }> {
    const isUsable = typeof text === "string" && text.length > 0 && text.length <= MAX_COPY_CHARS;
    return { ok: isUsable && await this.parts.copy(redactSecrets(text)) };
  }
  async export(hostId: string, text: unknown): Promise<V1DiagnosticsExportResponse> {
    const { log, logsDir = join(homedir(), ".local", "state", "owlgate", "logs") } = this.parts;
    try {
      const content = typeof text === "string" && text.trim() ? redactSecrets(text) : (await this.list(hostId)).reportText, path = join(logsDir, `owlgate-diag-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`);
      mkdirSync(logsDir, { recursive: true });
      writeFileSync(path, content, "utf8");
      log.add({ level: "info", event: "diagnostics.export", hostId, detail: `exported to ${path}` });
      return { ok: true, path };
    } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
  }
}
