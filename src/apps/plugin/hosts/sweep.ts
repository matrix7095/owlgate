import { rowsIn, type RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { currentEpoch, isOver, runOrcaJson, trackClose, waitForCreates } from "./lifetime.js";
import { CLOSE_TIMEOUT_MS, isInUse, terminalArgs } from "./open-terminals.js";
import { pairedHost } from "./paired-host.js";

/** Closes tabs that an earlier run of the plugin has left open on a host, for example after a crash. */
export const SYNC_TITLE = "[owlgate · sync]", MODELS_TITLE = "[owlgate · models]", STATUS_TITLE = "[owlgate · status]", INSTALL_TITLE = "[owlgate · install]";
/** The last line of an installation. */
export const INSTALL_OK_RE = /^@@OG-INSTALL-OK(?:\s+(.*))?$/, INSTALL_ERR_RE = /^@@OG-INSTALL-ERR\b/;
const OWN_TITLES: ReadonlySet<unknown> = new Set([SYNC_TITLE, MODELS_TITLE, STATUS_TITLE]);
const LIST_MS = 8_000, WAIT_FOR_CREATES_MS = 4_000;

export interface SweepOptions { readonly activeHandle?: string; readonly orcaBin?: string; readonly runJson?: RunOrcaJson; readonly startEpoch?: number }
const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const hasEnded = (preview: unknown): boolean => typeof preview === "string" && preview.split(/\r?\n/).some((line) => INSTALL_OK_RE.test(line.trim()) || INSTALL_ERR_RE.test(line.trim()));

/** Returns how many it closed. */
export async function sweepOrphanSyncTerminals(envName: string, { activeHandle, orcaBin = resolveOrcaCliBin(), runJson = runOrcaJson, startEpoch = currentEpoch() }: SweepOptions = {}): Promise<number> {
  if (isOver(startEpoch)) return 0;
  try {
    const reply = await runJson(orcaBin, ["terminal", "list", "--environment", envName], LIST_MS);
    await waitForCreates(WAIT_FOR_CREATES_MS);
    if (isOver(startEpoch) || reply["ok"] === false) return 0;
    const { sync, status } = pairedHost(envName), ours = new Set([activeHandle, sync.cli?.id, sync.hostApi?.id, status.cli?.id, status.hostApi?.id]);
    const orphans = (rowsIn(reply, "terminals") ?? []).flatMap((row) => {
      const id = textOf(row["handle"]), title = textOf(row["title"]), isLeft = OWN_TITLES.has(title) || (title === INSTALL_TITLE && hasEnded(row["preview"]));
      return id && isLeft && !ours.has(id) && !isInUse(id) ? [id] : [];
    });
    await Promise.all(orphans.map((id) => trackClose(runJson(orcaBin, terminalArgs("close", envName, id), CLOSE_TIMEOUT_MS))));
    return orphans.length;
  } catch { return 0; }
}
