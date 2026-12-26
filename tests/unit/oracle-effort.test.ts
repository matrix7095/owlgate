import { afterEach, expect, it } from "vitest";
import { planProject, planText, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { for (const dispose of cleanup.splice(0)) dispose(); });

const candidate = { agent: "antigravity", model: "gemini-4-carbon" };
const efforts = ["low", "medium", "high"] as const;
const unsupported = /antigravity\/gemini-4-carbon.*xhigh.*low.*medium.*high/;

it.each([
  { chain: [undefined], efforts, expected: null },
  { chain: ["xhigh"], efforts, expected: null },
  { chain: ["high"], efforts, expected: "high" },
  { chain: ["xhigh", "high"], efforts, expected: "high" },
  { chain: [undefined], efforts: undefined, expected: "xhigh" },
  { chain: ["xhigh"], efforts: [], expected: "xhigh" },
])("checks Oracle chain $chain against listed efforts $efforts before dispatch", async ({ chain, efforts, expected }) => {
  const oracle = chain.map((effort) => ({ ...candidate, effort }));
  const project = planProject(cleanup, {
    policy: `roles:\n  oracle: ${JSON.stringify(oracle)}\n`,
    model: { ...candidate, family: "gemini", ...(efforts ? { efforts } : {}) },
  });
  const doctor = await project.run(["doctor"]);
  const preview = await project.run(["policy", "test", "--stage", "plan"]);
  const plan = await project.ask(planText("Add a map.", "Check lookup."), verdict("APPROVE"));

  expect(doctor.data).toMatchObject({ checks: { models: { oracleAvailable: expected !== null } } });
  if (!expected) {
    expect(doctor.warnings.join(" ")).toMatch(unsupported);
    expect(preview.data["oracle"]).toMatchObject({ action: "no_model", reason: expect.stringMatching(unsupported) });
    expect(plan).toMatchObject({ exit: 4, result: "NO_AVAILABLE_MODEL", dispatched: 0 });
    expect(project.starts).toHaveLength(0);
    expect(plan.error?.message).toMatch(unsupported);
    return;
  }
  expect(preview.data["oracle"]).toMatchObject({ ...candidate, effort: expected });
  expect(project.starts).toMatchObject([{ ...candidate, effort: expected }]);
  expect(plan).toMatchObject({ exit: 0, dispatched: 1, data: { ...candidate, effort: expected } });
  if (chain.length > 1) expect(plan.data["catalogNote"]).toMatch(unsupported);
});
