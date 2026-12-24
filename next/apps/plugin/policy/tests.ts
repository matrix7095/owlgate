import type { OrcaWorkerApi } from "orca/worker";
import { normRepoPathKey } from "../../../kernel/path-key.js";
import type { OrcaWorktreeAgent } from "../../../ports/orca.js";
import { supportsHostApiMinor } from "../host-capabilities.js";
import { callHost } from "../host-rpc.js";
import { listWorktreeAgentsAsync } from "../hosts/models.js";
import type { PolicyTestView } from "../views/policy.js";
import { HostCache } from "../worker/host-cache.js";
import type { WorkspaceIndex } from "../worker/workspace-index.js";

/** What the policy would do now, by repository. The panel asks often, and the answer needs the changed files and the models. */
export class PolicyTests {
  private readonly cache: HostCache<PolicyTestView>;
  constructor(now: () => number, private readonly ask: (hostId: string, repoRoot: string) => Promise<PolicyTestView>) { this.cache = new HostCache(30_000, now); }

  run(hostId: string, repoRoot: string, force: boolean): Promise<PolicyTestView> {
    const key = keyOf(hostId, repoRoot), known = force ? undefined : this.cache.fresh(key);
    if (force) this.cache.drop((other) => other === key);
    return known ? Promise.resolve(known.value) : this.cache.read(key, force, async () => {
      const reply = await this.ask(hostId, repoRoot);
      return reply.ok ? { reply, store: { value: reply } } : { reply };
    });
  }
  /** Without repositories, all of the host. */
  forget(hostId: string, repoRoots?: readonly string[]): void {
    const keys = repoRoots?.map((repoRoot) => keyOf(hostId, repoRoot));
    this.cache.drop((key) => keys?.includes(key) ?? key.startsWith(`${hostId}\0`));
  }
}
const keyOf = (hostId: string, repoRoot: string): string => `${hostId}\0${normRepoPathKey(repoRoot) || repoRoot}`;

/** The agents that work in a folder of this machine. Orca's plugin interface tells it at once, and its CLI is the slower way. */
export async function agentsInWorktree({ host, api }: OrcaWorkerApi, index: WorkspaceIndex, repoRoot: string): Promise<readonly OrcaWorktreeAgent[]> {
  const workspaceId = index.workspacesAt(repoRoot).find((id) => index.pathOf(id) === repoRoot && (index.rawHostOf(id) ?? "local") === "local");
  if (workspaceId && (!host.has || host.has("agents.list"))) {
    try {
      const reply = await callHost(host, "agents.list", supportsHostApiMinor(api, 10) ? { workspaceId } : {}), rows = reply?.agents ?? [];
      const agents = rows.flatMap(({ agent, state, ...at }) => (typeof agent === "string" && agent.trim() && (!at.workspaceId || at.workspaceId === workspaceId) && (!at.worktreePath || at.worktreePath === repoRoot) ? [{ agent: agent.trim(), ...(state ? { state } : {}) }] : []));
      if (agents.length > 0) return agents;
    } catch {}
  }
  return listWorktreeAgentsAsync(`path:${repoRoot}`);
}
