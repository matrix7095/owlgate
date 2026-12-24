import { hostKeyLabel } from "../host-key.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import type { CliHostsRes, HostDiscoveryIssue, OrcaCliHostEntry } from "../hosts/types.js";
import type { HostOptionView } from "../views/snapshot.js";

type Hosts = readonly OrcaCliHostEntry[];

/** The hosts that Orca knows, and the ids by which its interface calls them. */
export class HostDirectory {
  /** The hosts of the last answer. After a failure they stay known by key, but an empty list is still an answer. */
  entries: Hosts = [];
  issue: HostDiscoveryIssue | undefined;
  private readonly byKey = new Map<string, OrcaCliHostEntry>();
  private readonly ids = new Map<string, { envId?: string; runtimeId?: string }>();
  private listing: Promise<Hosts> | undefined;

  constructor(private readonly list: (options: { readonly force: boolean }) => Promise<CliHostsRes>) {}

  discover(force = false): Promise<Hosts> {
    if (!force && this.listing) return this.listing;
    const listing = this.read(force).finally(() => { if (this.listing === listing) this.listing = undefined; });
    return this.listing = listing;
  }
  private async read(force: boolean): Promise<Hosts> {
    try {
      const { hosts, error } = await this.list({ force });
      [this.entries, this.issue] = [hosts, error];
      if (hosts.length > 0) this.byKey.clear();
      hosts.forEach((host) => this.remember(host));
      return hosts;
    } catch {
      this.issue = "host_list_failed";
      return [];
    }
  }
  private remember(host: OrcaCliHostEntry): void {
    const { hostId, kind, envName, envId, runtimeId } = host;
    this.byKey.set(hostId.toLowerCase(), host);
    if (kind === "environment" && envName) this.ids.set(envName.toLowerCase(), { ...this.ids.get(envName.toLowerCase()), ...(envId ? { envId } : {}), ...(runtimeId ? { runtimeId } : {}) });
  }

  find(hostId: string): OrcaCliHostEntry | undefined { return this.byKey.get(hostId.toLowerCase()); }
  known(): Hosts { return [...this.byKey.values()]; }
  envId(envName: string): string | null { return this.ids.get(envName.toLowerCase())?.envId ?? null; }
  runtimeId(envName: string): string | null { return this.ids.get(envName.toLowerCase())?.runtimeId ?? null; }
  /** Without its ids, a host can be reached only by the slower way. */
  async needIds(envName: string): Promise<void> { if (!this.ids.has(envName.toLowerCase())) await this.discover(); }
}

/** The choices in the panel. The host in use is always one of them, also when Orca does not list it. */
export function hostOptions(entries: Hosts, activeHost: string, locale: SupportedLocale): HostOptionView[] {
  const local = entries.find(({ hostId }) => hostId === "local"), option = (hostId: string, label: string, platform: string | undefined): HostOptionView =>
    ({ hostId, label, kind: hostId === "local" ? "local" : "environment", reachable: true, stale: false, ...(platform ? { platform } : {}) });
  const options = [
    option("local", local?.label ?? m.common_local({}, { locale }), local?.platform ?? process.platform),
    ...entries.map(({ hostId, label, platform }) => option(hostId, label, platform)), option(activeHost, hostKeyLabel(activeHost, locale), undefined),
  ];
  return [...Map.groupBy(options, ({ hostId }) => hostId).values()].map(([first]) => first!);
}

/** Orca names the host of a workspace in several ways. Null when no known host matches. */
export function hostKeyOf(rawHost: string | null | undefined, entries: Hosts): string | null {
  const raw = rawHost?.trim() ?? "";
  if (!raw || raw === "local") return "local";
  const paired = entries.filter(({ kind }) => kind === "environment"), named = (name: string, hosts = paired) => hosts.find(({ envName }) => envName?.toLowerCase() === name.toLowerCase())?.hostId;
  if (raw.startsWith("env:")) return entries.find(({ hostId }) => hostId === raw)?.hostId ?? named(raw.slice(4)) ?? raw;
  // An SSH host with the name of a paired host is another way to a machine, unless Orca gives no id for it.
  if (raw.startsWith("ssh:")) return named(raw.slice(4), paired.filter(({ runtimeId, envId }) => !runtimeId && !envId)) ?? null;
  const id = raw.replace(/^runtime:/, "");
  return paired.find(({ runtimeId, envId }) => runtimeId === id || envId === id)?.hostId ?? named(id) ?? null;
}
