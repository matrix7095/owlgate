import { describe, expect, it } from "vitest";
import { GitHubForgePort, OWLGATE_REVIEW_CONTEXT as context } from "../../src/adapters/forge/status-port.js";
import type { FetchLike } from "../../src/adapters/forge/http.js";
import { runCli } from "../../src/apps/cli/index.js";
import { createGitRepoTemplate } from "../helpers/git-template.js";

const rules = (integration_id?: number) => ({ type: "required_status_checks", parameters: { required_status_checks: [{ context, integration_id }] } });
const classic = (contexts: string[] = [], checks: unknown[] = []) => ({
  name: "team/main", protection: { required_status_checks: { contexts, checks } },
});
const repo = "team/tool";
function fixture(pages: unknown[], branch: unknown = classic()) {
  const calls: string[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    calls.push([init?.method, init?.redirect, url].join(" "));
    const value = url.endsWith(repo) ? { default_branch: "team/main" }
      : url.includes("/rules/branches/") ? pages[Number(new URL(url).searchParams.get("page")) - 1] : branch;
    if (value instanceof Error) throw value;
    const status = typeof value === "number" ? value : 200;
    return { status, ok: status === 200, json: async () => value, text: async () => "sensitive" };
  };
  return { calls, forge: new GitHubForgePort({ repo, token: "private", fetchFn }) };
}

describe("GitHub default branch review protection", () => {
  it("checks both surfaces with GET, using the remote default branch and inherited paginated rules", async () => {
    const { calls, forge } = fixture([Array(100).fill({ type: "deletion" }), [rules(42)]]);
    expect(await forge.inspectRequiredStatus(context)).toMatchObject({
      branch: "team/main", state: "required", source: "pinned", appIds: [42], complete: true,
    });
    expect(calls).toHaveLength(4);
    expect(calls.every(c => c.startsWith("GET error https://api.github.com/repos/team/tool"))).toBe(true);
    expect(calls.slice(1).every(c => c.includes("/branches/team%2Fmain"))).toBe(true);
  });
  it("separates absence, contexts with unknown provenance and explicit app requirements", async () => {
    expect(await fixture([[]]).forge.inspectRequiredStatus(context)).toMatchObject({ state: "not_required", complete: true });
    expect(await fixture([[]], classic([context])).forge.inspectRequiredStatus(context)).toMatchObject({ state: "required", source: "unknown" });
    expect(await fixture([[]], classic([context], [{ context, app_id: 12 }])).forge.inspectRequiredStatus(context))
      .toMatchObject({ state: "required", source: "pinned", appIds: [12] });
    expect(await fixture([[rules()]]).forge.inspectRequiredStatus(context)).toMatchObject({ state: "required", source: "any" });
  });
  it("preserves positive evidence when the other source is unavailable", async () => {
    expect(await fixture([[rules()]], 404).forge.inspectRequiredStatus(context)).toMatchObject({ state: "required", complete: false, source: "unknown" });
    expect(await fixture([403], classic([context], [{ context, app_id: 42 }])).forge.inspectRequiredStatus(context))
      .toMatchObject({ state: "required", complete: false, source: "pinned" });
    expect(await fixture([[rules(42), rules(17)]]).forge.inspectRequiredStatus(context)).toMatchObject({ appIds: [17, 42] });
  });
  it.each([403, 404, 429, new Error("timeout"), {}, null, [{ type: "required_status_checks" }]])("fails closed for incomplete evidence (%#)", async value => {
    const { forge } = fixture([value]);
    expect(await forge.inspectRequiredStatus(context)).toMatchObject({ state: "unknown", complete: false });
  });
  it.each([["not_required", undefined, false], ["unknown", 403, true]] as const)("warns about unreadable branch rules but not about an optional requirement (%s)", async (state, branch, warns) => {
    const tpl = createGitRepoTemplate({ files: { "README.md": "sample" } });
    try {
      const { forge } = fixture([[]], branch);
      const res = await runCli(["doctor", "--json"], { cwd: tpl.dir, forge, orca: {
        version: async () => "1.4.292", listInstalledAgents: async () => [], listModels: async () => [],
      }, stateDir: tpl.dir });
      expect(res.exitCode).toBe(0);
      expect(res.output.data).toMatchObject({ checks: {
        forge: { hasToken: true }, reviewProtection: { state, branch: "team/main", context },
      } });
      expect(res.output.warnings?.some(s => s.includes(context) && s.includes("team/main"))).toBe(warns);
    } finally { tpl.cleanup(); }
  });
});
