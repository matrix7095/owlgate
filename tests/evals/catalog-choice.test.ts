import { expect, it } from "vitest";
import { discoverAvailableModels } from "../../src/usecases/models.js";
import { planProject, verdict } from "../helpers/plan-project.js";

const policy = `roles:
  reviewer:
    - { agent: codex, model: gpt-6.2-astra, effort: high }
  oracle:
    - { agent: claude, model: claude-opus-5-5, effort: high }
`;

it.each([
  { warmBoth: false, outage: false },
  { warmBoth: true, outage: false },
  { warmBoth: false, outage: true },
  { warmBoth: true, outage: true },
])("compares the next plan after catalog discovery (both roles: $warmBoth, outage: $outage)", async ({ warmBoth, outage }) => {
  const cleanups: (() => void)[] = [];
  try {
    const p = planProject(cleanups, { policy });
    const { listInstalledAgents, listModels } = p.ctx.orca;
    const calls: string[] = [];
    const first = await discoverAvailableModels({
      listInstalledAgents: listInstalledAgents!,
      listModels: async (agent) => {
        calls.push(agent);
        return listModels!(agent);
      },
    }, { stateDir: p.box, probeAgents: new Set(warmBoth ? ["codex", "claude"] : ["codex"]) });
    expect(calls.sort()).toEqual(warmBoth ? ["claude", "codex"] : ["codex"]);
    expect(first.available).toContainEqual(expect.objectContaining({ agent: "codex", model: "gpt-6.2-astra" }));

    const nextCalls: string[] = [];
    p.ctx.orca.listModels = async (agent) => {
      nextCalls.push(agent);
      if (outage && agent === "claude") throw new Error("timeout");
      return listModels!(agent);
    };
    const plan = await p.ask("# Plan\nCheck the catalog.\n", verdict("APPROVE"));
    expect(nextCalls).toContain("claude");
    if (outage && !warmBoth) {
      expect(plan).toMatchObject({ exit: 4, result: "NO_AVAILABLE_MODEL", dispatched: 0 });
    } else {
      expect(plan).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 1, data: { agent: "claude", model: "claude-opus-5-5", effort: "high" } });
      if (outage) expect(plan.data["catalogNote"]).toContain("Using cached model catalog");
    }
  } finally {
    for (const cleanup of cleanups) cleanup();
  }
});
