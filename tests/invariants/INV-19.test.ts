import { describe, expect, it } from "vitest";
import { buildWorkerEnvironment } from "../../src/kernel/defense.js";

describe("INV-19: worker environment never contains attestation keys or forge tokens", () => {
  it("strips all signing keys and platform tokens even if listed in allowedKeys", () => {
    const env = buildWorkerEnvironment(
      {
        PATH: "/usr/bin",
        LANG: "C.UTF-8",
        OWLGATE_ATTEST_KEY: "super-secret-hmac-key",
        OWLGATE_FORGE_TOKEN: "ghp_secret_token",
        GH_TOKEN: "ghp_other",
        GITHUB_TOKEN: "ghs_other",
        GITLAB_TOKEN: "glpat_secret",
        GITEA_TOKEN: "gitea_secret",
        CUSTOM_SAFE: "ok",
      },
      {
        runId: "run-19",
        runDir: "/tmp/run-19",
        nonce: "nonce-19",
        allowedKeys: ["OWLGATE_ATTEST_KEY", "GH_TOKEN", "CUSTOM_SAFE"],
      },
    );

    expect(env["OWLGATE_ATTEST_KEY"]).toBeUndefined();
    expect(env["OWLGATE_FORGE_TOKEN"]).toBeUndefined();
    expect(env["GH_TOKEN"]).toBeUndefined();
    expect(env["GITHUB_TOKEN"]).toBeUndefined();
    expect(env["GITLAB_TOKEN"]).toBeUndefined();
    expect(env["GITEA_TOKEN"]).toBeUndefined();
    expect(env["CUSTOM_SAFE"]).toBe("ok");
    expect(env["OWLGATE_ACTIVE"]).toBe("1");
    expect(env["OWLGATE_RUN_ID"]).toBe("run-19");
    expect(env["OWLGATE_NONCE"]).toBe("nonce-19");
  });
});
