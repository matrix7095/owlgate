import { isPlainObject } from "../../../kernel/utils.js";
import { normRepoPathKey } from "../../../kernel/path-key.js";
import { policyHasRepoOverride } from "../policy/summary.js";
import type { PolicySummaryView } from "../views/policy.js";
import { isValidPolicySummary } from "../views/checks.js";
import type { RepoOptionView } from "../hosts/types.js";
import type { PersistQueue } from "./persist-queue.js";
import { MAX_PERSISTED_HOSTS, STORAGE } from "./storage-keys.js";

export interface CachedPolicy { readonly policy: PolicySummaryView; readonly fetchedAtMs: number }
interface HostPolicies { global?: CachedPolicy; readonly repos: Map<string, CachedPolicy>; readonly overrides: Map<string, boolean> }

const MAX_REPOS = 10;

/** The policies that were read, by host and layer. `null` as the repository means the global layer. An error is never stored. */
export class PolicyCache {
  private readonly hosts = new Map<string, HostPolicies>();
  constructor(private readonly queue: PersistQueue, private readonly now: () => number) {}

  get(hostId: string, repoRoot: string | null): CachedPolicy | undefined {
    const host = this.hosts.get(hostId);
    return repoRoot === null ? host?.global : host?.repos.get(repoRoot);
  }
  /** Undefined also when the entry is too old. */
  fresh(hostId: string, repoRoot: string | null, maxAgeMs: number): CachedPolicy | undefined {
    const entry = this.get(hostId, repoRoot), ageMs = entry ? this.now() - entry.fetchedAtMs : -1;
    return ageMs >= 0 && ageMs < maxAgeMs ? entry : undefined;
  }
  /** Call `save` after the last change of one operation. */
  put(hostId: string, repoRoot: string | null, policy: PolicySummaryView | undefined): void {
    if (!policy || policy.source === "error") return;
    const host = this.host(hostId), entry = { policy, fetchedAtMs: this.now() };
    if (repoRoot === null) host.global = entry;
    else host.repos.set(repoRoot, entry);
  }
  drop(hostId: string, repoRoot: string | null): void {
    const host = this.hosts.get(hostId);
    if (repoRoot === null) delete host?.global;
    else host?.repos.delete(repoRoot);
  }
  /** Forgets the policies of all repositories, for example because the global layer below them changed. */
  dropRepos(hostId: string, except: string | null): void {
    const repos = this.hosts.get(hostId)?.repos;
    for (const repoRoot of repos?.keys() ?? []) if (repoRoot !== except) repos?.delete(repoRoot);
  }

  /** Whether a repository has a layer of its own. The panel marks these. */
  noteOverride(hostId: string, repoRoot: string | null | undefined, policy: PolicySummaryView | undefined): void {
    const hasOverride = policyHasRepoOverride(policy);
    if (repoRoot && hasOverride !== undefined) this.host(hostId).overrides.set(repoRoot, hasOverride);
  }
  markOverrides(hostId: string, repos: readonly RepoOptionView[]): readonly RepoOptionView[] {
    const overrides = this.hosts.get(hostId)?.overrides;
    return overrides?.size ? repos.map((repo) => {
      const hasOverride = overrides.get(repo.path);
      return repo.hasOverride === undefined && hasOverride !== undefined ? { ...repo, hasOverride } : repo;
    }) : repos;
  }

  save(): void { this.queue.add(STORAGE.scopedPolicy, () => this.toStored()); }
  private toStored(): Record<string, unknown> {
    const used = [...this.hosts].filter(([, host]) => host.global || host.repos.size > 0).slice(0, MAX_PERSISTED_HOSTS);
    return Object.fromEntries(used.map(([hostId, { global, repos }]) => {
      const newest = [...repos].sort(([, a], [, b]) => b.fetchedAtMs - a.fetchedAtMs).slice(0, MAX_REPOS);
      return [hostId, { ...(global ? { global } : {}), ...(newest.length > 0 ? { repos: Object.fromEntries(newest) } : {}) }];
    }));
  }
  /** What was read since the start is newer. */
  readStored(stored: unknown): void {
    for (const [hostId, raw] of Object.entries(isPlainObject(stored) ? stored : {})) {
      if (!isPlainObject(raw)) continue;
      const { global, repos } = raw, host = this.host(hostId);
      if (isCachedPolicy(global)) host.global ??= global;
      for (const [repoRoot, entry] of Object.entries(isPlainObject(repos) ? repos : {})) if (repoRoot && isCachedPolicy(entry) && !host.repos.has(repoRoot)) host.repos.set(repoRoot, entry);
    }
  }

  private host(hostId: string): HostPolicies {
    const host = this.hosts.get(hostId) ?? { repos: new Map(), overrides: new Map() };
    this.hosts.set(hostId, host);
    return host;
  }
}
const isCachedPolicy = (raw: unknown): raw is CachedPolicy => isPlainObject(raw) && typeof raw["fetchedAtMs"] === "number" && isValidPolicySummary(raw["policy"]);

/** One repository can have several paths: its worktrees are aliases. All of them share the repository's policy file. */
export function pathsOfRepo(repoRoot: string, repos: readonly RepoOptionView[]): readonly string[] {
  const wanted = normRepoPathKey(repoRoot), isSame = (path: string) => normRepoPathKey(path) === wanted;
  if (!wanted) return [repoRoot];
  return [...new Set([repoRoot, ...repos.filter(({ path, aliasPaths }) => isSame(path) || aliasPaths?.some(isSame)).flatMap(({ path, aliasPaths }) => [path, ...(aliasPaths ?? [])])])];
}
