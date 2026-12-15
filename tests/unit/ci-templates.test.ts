import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import YAML from "yaml";

const sha = "a".repeat(40);
const merge = "b".repeat(40);
const target = "owlgate/review";
for (const file of ["github-actions.yml", "gitea-actions.yml", "gitlab-ci.yml", "Jenkinsfile.groovy"]) {
  const source = readFileSync(`templates/ci/${file}`, "utf8");
  const gitlab = file === "gitlab-ci.yml";
  const job = file.endsWith(".yml") ? YAML.parse(source) : null;
  const step = job?.jobs?.["check-owlgate-review"].steps[0];
  const script: string = step?.run ?? job?.owlgate_review_status?.script[0] ?? source;
  const code = script.split("<<'JS'\n")[1]!.split("\nJS")[0]!;
  const row = (state: string, name = target) => gitlab ? { name, status: state, sha }
    : { context: name, [file === "gitea-actions.yml" ? "status" : "state"]: state };
  const check = (rows: unknown[], status = 200, current = sha, merged = true) => {
    const env = { HEAD_SHA: sha, CI_MERGE_REQUEST_SOURCE_BRANCH_SHA: merged ? sha : "", CI_COMMIT_SHA: merged ? merge : sha,
      API_URL: "https://example.org", REPO: "demo/kit", CI_API_V4_URL: "https://example.org/api/v4", CI_PROJECT_ID: "1" };
    const fetch = async (url: string) => {
      expect(url).toContain(`/commits/${sha}/`);
      if (gitlab) expect(url).toContain("order_by=id&sort=desc&per_page=1");
      return { ok: status === 200, status, json: () => gitlab ? rows : { sha: current, statuses: rows } };
    };
    return runInNewContext(`(async () => { ${code} })()`, { process: { env }, fetch, AbortSignal }) as Promise<void>;
  };
  describe(file, () => {
    it("accepts only a current success for the requested source SHA", async () => {
      if (step) expect(step.env.HEAD_SHA).toBe("${{ github.event.pull_request.head.sha }}");
      await expect(check([row("success")])).resolves.toBeUndefined();
      if (gitlab) await expect(check([row("success")], 200, sha, false)).resolves.toBeUndefined();
      await expect(check([{ ...row("success"), sha: merge }], 200, merge)).rejects.toThrow();
      await expect(check([row("success")], 403)).rejects.toThrow("403");
    });
    it("rejects missing, unrelated, pending, failed, ambiguous and malformed results", async () => {
      for (const rows of [[], [row("success", "other")], [row("pending")], [row("failure"), row("success", "other")],
        [row("success"), row("failure")], [row("failed")], [{}]]) {
        await expect(check(rows)).rejects.toThrow();
      }
    });
  });
}
