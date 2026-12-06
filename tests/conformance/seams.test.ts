import { describe, expect, it } from "vitest";
import { GenericGitForgeAdapter } from "../../src/adapters/forge/generic-git/index.js";
import { GiteaForgeAdapter } from "../../src/adapters/forge/gitea/index.js";
import { GitHubForgeAdapter } from "../../src/adapters/forge/github/index.js";
import { GitLabForgeAdapter } from "../../src/adapters/forge/gitlab/index.js";
import { BUILTIN_GATE_HANDLERS } from "../../src/extensions/gates/index.js";
import {
  createExternalCommandModelProvider,
  createOrcaCatalogModelProvider,
} from "../../src/extensions/model-providers/index.js";
import {
  assertSupportedApiVersion,
  type ForgeAdapter,
  type ModelCatalogEntry,
} from "../../src/kernel/seams.js";

describe("Seam Conformance Suites (4.2)", () => {
  describe("GateHandler seam", () => {
    it("all 4 built-in handlers satisfy apiVersion and allowedDecisions contract", () => {
      expect(BUILTIN_GATE_HANDLERS.map((h) => h.kind).sort()).toEqual([
        "arbitration",
        "decision",
        "plan-review",
        "release-qa",
      ]);

      for (const handler of BUILTIN_GATE_HANDLERS) {
        expect(() =>
          assertSupportedApiVersion("GateHandler", handler.kind, handler.apiVersion),
        ).not.toThrow();
        expect(handler.allowedDecisions.length).toBeGreaterThan(0);
        for (const d of handler.allowedDecisions) {
          expect(handler.isDecisionAllowed(d)).toBe(true);
        }
        const ctx = handler.buildPromptContext({
          runId: "run-1",
          gate: handler.kind,
          headSha: "a".repeat(40),
          baseSha: "b".repeat(40),
          nonce: "n1",
        });
        expect(ctx["gate"]).toBe(handler.kind);
      }
    });
  });

  describe("ModelProvider seam", () => {
    const catalog: readonly ModelCatalogEntry[] = [
      { agent: "claude", model: "claude-opus-4", family: "claude" },
      { agent: "codex", model: "gpt-5.3-codex", family: "openai" },
    ];

    it("orca-catalog prefers cross-family and degrades gracefully with warning in single-vendor catalog", async () => {
      const provider = createOrcaCatalogModelProvider(catalog);
      expect(() =>
        assertSupportedApiVersion("ModelProvider", provider.name, provider.apiVersion),
      ).not.toThrow();

      const cross = await provider.selectModel({
        role: "reviewer",
        budget: "medium",
        authorFamily: "claude",
        catalog,
      });
      expect(cross.same_family).toBe(false);
      expect(cross.primary.family).toBe("openai");

      const singleVendor = await provider.selectModel({
        role: "reviewer",
        budget: "medium",
        authorFamily: "claude",
        catalog: [{ agent: "claude", model: "claude-sonnet-4", family: "claude" }],
      });
      expect(singleVendor.same_family).toBe(true);
      expect(singleVendor.warnings?.length).toBeGreaterThan(0);
    });

    it("external-command rejects outputs violating model-selection.schema.json", async () => {
      const badProvider = createExternalCommandModelProvider(async () => ({ bad: true }));
      await expect(
        badProvider.selectModel({
          role: "reviewer",
          budget: "small",
          authorFamily: null,
          catalog,
        }),
      ).rejects.toThrow(/model-selection\.schema\.json/);
    });
  });

  describe("ForgeAdapter seam", () => {
    const adapters: readonly ForgeAdapter[] = [
      new GitHubForgeAdapter(),
      new GitLabForgeAdapter(),
      new GiteaForgeAdapter(),
      new GenericGitForgeAdapter(),
    ];

    it("all 4 built-in adapters pass apiVersion and capabilities conformance", async () => {
      expect(adapters.map((a) => a.kind).sort()).toEqual([
        "generic-git",
        "gitea",
        "github",
        "gitlab",
      ]);

      for (const adapter of adapters) {
        expect(() =>
          assertSupportedApiVersion("ForgeAdapter", adapter.kind, adapter.apiVersion),
        ).not.toThrow();
        const caps = adapter.capabilities();
        expect(typeof caps.requiredChecks).toBe("boolean");
        expect(typeof caps.conditionalMerge).toBe("boolean");
        expect(typeof caps.tagPush).toBe("boolean");
        expect(await adapter.getPullRequest("999")).toBeNull();
      }
    });
  });
});
