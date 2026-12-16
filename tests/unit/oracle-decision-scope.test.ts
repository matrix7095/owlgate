import { describe, expect, it } from "vitest";
import { loadBuiltinRubrics } from "../../src/adapters/fs/rubrics.js";
import { loadPromptTemplate } from "../../src/apps/cli/commands/review-helpers.js";
import { buildOracleDecideSpec } from "../../src/kernel/oracle-roles.js";

describe("delegated engineering choices", () => {
  it("distinguishes proven equivalence from missing evidence throughout the decision request", () => {
    const rubric = loadBuiltinRubrics().docs.find(d => d.id === "owlgate/oracle-decide-premortem")!;
    const spec = buildOracleDecideSpec({
      template: loadPromptTemplate(process.cwd(), "oracle-decide.md", ""),
      caseId: "dec-example", question: "Choose a compatible helper", conclusionPath: "/tmp/conclusion.json",
      options: [{ id: "reuse" }, { id: "copy" }], rubricsSection: rubric.body,
    });
    expect(spec).not.toMatch(/nearly tied|close\/subjective|clearly preferable|do NOT escalate ordinary/i);
    expect(spec).toContain("proven interchangeable");
    expect(spec).toContain("insufficient evidence");
    expect(spec).toContain("owner preference");
    expect(spec).toContain("pre_decision_base_sha");
    expect(rubric.defaultEnforcement).toBe("advisory");
  });
});
