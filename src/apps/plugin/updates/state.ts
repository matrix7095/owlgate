import type { OrcaWorkerApi } from "orca/worker";
import { compareSemver, isPlainObject, normalizeVersion } from "../../../kernel/utils.js";
import { PLUGIN_VERSION } from "../plugin-version.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import { STORAGE } from "../worker/storage-keys.js";
import { type CliAutoUpdateBreakerEntry, deriveCliAutoUpdateHostState, evaluateCliAutoUpdate, type CliAutoUpdateDecision, recordCliAutoUpdateFailure } from "./breaker.js";
import type { InstalledOwlGatePlugin } from "../../../adapters/orca-cli/plugin.js";

export const LATEST_RELEASE_TTL_MS = 6 * 60 * 60_000;
const isNewer = (version: string | null | undefined): version is string => Boolean(version && compareSemver(version, PLUGIN_VERSION) > 0);
export const isCliOutdated = (cliVersion: string | null | undefined, cliMissing?: boolean): boolean => Boolean(!cliMissing && cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);

/** What is known about new versions, and how the updates of each host went. It runs nothing itself. */
export class UpdateState {
  /** The installed plugin, and the command with which the owner approves its update. */
  plugin: InstalledOwlGatePlugin | null = null;
  approvalCommand: string | null = null;
  private isOn = true;
  private wasSet = false;
  private latest: string | null = null;
  private checkedAtMs: number | null = null;
  private readonly breakers = new Map<string, CliAutoUpdateBreakerEntry>();
  /** Managed installs whose target version the host has yet to confirm. */
  private readonly unconfirmed = new Set<string>();
  private readonly deferred = new Set<string>();
  private readonly installing = new Set<string>();

  constructor(private readonly storage: OrcaWorkerApi["storage"], private readonly now: () => number, readonly isEnvDisabled: boolean) {}

  /** Whether the owner lets the plugin update the CLI of the hosts. */
  get isAllowed(): boolean { return this.isOn && !this.isEnvDisabled; }
  async setEnabled(isOn: boolean): Promise<void> {
    this.wasSet = true;
    this.isOn = isOn;
    if (isOn) {
      this.breakers.clear();
      this.unconfirmed.clear();
    } else this.deferred.clear();
    await this.storage.set(STORAGE.cliAutoUpdate, isOn).catch(() => {});
  }

  get latestVersion(): string | null { return this.latest; }
  /** The version that an update installs. */
  get targetVersion(): string { return isNewer(this.latest) ? this.latest : PLUGIN_VERSION; }
  get isLatestFresh(): boolean {
    const ageMs = this.checkedAtMs === null ? -1 : this.now() - this.checkedAtMs;
    return ageMs >= 0 && ageMs < LATEST_RELEASE_TTL_MS;
  }
  setLatest(version: string): void {
    this.latest = version;
    this.checkedAtMs = this.now();
    void this.storage.set(STORAGE.latestReleaseCache, { version, checkedAtMs: this.checkedAtMs }).catch(() => {});
  }

  isInstalling(hostId: string): boolean { return this.installing.has(hostId); }
  setInstalling(hostId: string, isInstalling: boolean): void {
    if (isInstalling) this.installing.add(hostId);
    else this.installing.delete(hostId);
  }
  /** Returns whether that changed something. A deferred update waits until no review runs on the host. */
  setDeferred(hostId: string, isDeferred: boolean): boolean {
    if (this.deferred.has(hostId) === isDeferred) return false;
    if (isDeferred) this.deferred.add(hostId);
    else this.deferred.delete(hostId);
    return true;
  }
  fail(hostId: string, detail: string, options?: { readonly unmanaged?: boolean }): void { this.breakers.set(hostId, recordCliAutoUpdateFailure(this.breakers.get(hostId), PLUGIN_VERSION, this.now(), detail, options)); }
  succeed(hostId: string): void {
    this.breakers.delete(hostId);
    this.unconfirmed.delete(hostId);
  }
  installed(hostId: string, isPreserved: boolean): void {
    this.setInstalling(hostId, false);
    this.succeed(hostId);
    if (isPreserved) this.fail(hostId, "SHIM-PRESERVED", { unmanaged: true });
    else this.unconfirmed.add(hostId);
  }
  /** A live reply can report the CLI version even when hostError describes an incompatible status format. */
  observePairedStatus({ hostId, cliVersion, cliMissing, dataStale }: V1PanelSnapshot): void {
    if (!this.unconfirmed.has(hostId) || dataStale || cliMissing || !cliVersion) return;
    if (!isCliOutdated(cliVersion)) this.succeed(hostId);
    else if (!this.breakers.has(hostId)) this.fail(hostId, `unmanaged CLI shadowed (v${cliVersion})`, { unmanaged: true });
  }
  decide(hostId: string, { cliMissing, cliVersion, pipelines }: V1PanelSnapshot, reachable: boolean): CliAutoUpdateDecision {
    const breaker = this.breakers.get(hostId), awaitingVersion = !breaker && this.unconfirmed.has(hostId);
    return evaluateCliAutoUpdate({
      enabled: this.isOn, envDisabled: this.isEnvDisabled, reachable, inFlight: this.isInstalling(hostId) || awaitingVersion, cliMissing, cliVersion, pluginVersion: PLUGIN_VERSION,
      hasRunningPipeline: pipelines.some(({ state }) => state === "running"), breaker, nowMs: this.now(),
    });
  }

  describe({ hostId, cliMissing, cliVersion }: V1PanelSnapshot): Pick<V1PanelSnapshot, "cliAutoUpdate" | "pluginUpdate"> {
    const cliAutoUpdate = { enabled: this.isAllowed, ...(this.isEnvDisabled ? { envDisabled: true } : {}), ...deriveCliAutoUpdateHostState(this.breakers.get(hostId), PLUGIN_VERSION, this.isInstalling(hostId), this.deferred.has(hostId)) };
    // A host with a newer CLI also proves that a newer plugin exists.
    const [latestVersion] = [this.latest, cliMissing ? null : cliVersion].filter(isNewer).sort((a, b) => compareSemver(b, a));
    if (!latestVersion) return { cliAutoUpdate };
    const { plugin, approvalCommand } = this, pluginKey = plugin?.key ?? "owlgate";
    return { cliAutoUpdate, pluginUpdate: { latestVersion, updateAvailable: true, pluginKey, ...(plugin?.isDev ? { isDevInstall: true } : {}), command: `orca plugin update ${pluginKey}`, ...(approvalCommand ? { approvalCommand } : {}) } };
  }

  async readSwitch(): Promise<void> {
    const isOn = await this.storage.get(STORAGE.cliAutoUpdate).catch(() => null);
    if (!this.wasSet && typeof isOn === "boolean") this.isOn = isOn;
  }
  async readLatest(): Promise<void> {
    const stored = await this.storage.get(STORAGE.latestReleaseCache).catch(() => null);
    if (!isPlainObject(stored)) return;
    const { version, checkedAtMs } = stored;
    this.latest ??= typeof version === "string" ? normalizeVersion(version) : null;
    if (typeof checkedAtMs === "number" && Number.isFinite(checkedAtMs)) this.checkedAtMs ??= checkedAtMs;
  }
}
