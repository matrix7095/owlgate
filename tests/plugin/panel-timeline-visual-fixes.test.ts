import { describe, expect, it } from "vitest";
import { m } from "../../src/apps/plugin/i18n/index.js";
import { pipelineStateTone } from "../../src/apps/plugin/panel/format/status.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { assertDesignSystemInvariants } from "./helpers/orca-layout-validator.js";
import {
  collectText,
  findNodes,
  loadPanelCheckScenarios,
  mountPanel,
  type PanelCheckScenario,
  type VNode,
} from "./helpers/panel-harness.js";

const scenarios = loadPanelCheckScenarios();

function mountScenario(
  scenario: PanelCheckScenario,
  overrides: {
    readonly colorScheme?: "dark" | "light";
    readonly storage?: Record<string, unknown>;
    readonly requests?: Record<string, unknown>;
  } = {},
) {
  const mergedStorage = { ...(scenario.storage ?? {}), ...(overrides.storage ?? {}) };
  const locale = typeof mergedStorage["panel.locale"] === "string" ? mergedStorage["panel.locale"] : "zh-CN";
  const mergedRequests = { ...(scenario.requests ?? {}), ...(overrides.requests ?? {}) };
  return mountPanel({
    requests: mergedRequests,
    initialStorage: mergedStorage,
    locale,
    colorScheme: overrides.colorScheme ?? "dark",
  });
}

describe("OwlGate panel timeline & header visual regressions", () => {
  it("renders diff additions in success and deletions in danger while keeping R-22 invariants clean", async () => {
    for (const name of ["timeline_worktree", "timeline_worktree_en", "offline", "policy_error"] as const) {
      const locale = name.endsWith("_en") ? "en" : "zh-CN";
      const h = mountScenario(scenarios[name]!);
      try {
        h.setup();
        await h.flush();
        const tree = h.render(`diff:${name}`);
        assertDesignSystemInvariants(tree, `diff:${name}`, { locale });
        const added = findNodes(tree, (n) => n.type === "Text" && collectText(n) === "+4,889");
        const deleted = findNodes(tree, (n) => n.type === "Text" && collectText(n) === "-1,659");
        expect(added).toHaveLength(1);
        expect(deleted).toHaveLength(1);
        expect(added[0]!.props["tone"]).toBe("success");
        expect(added[0]!.props["weight"]).toBe("semibold");
        expect(deleted[0]!.props["tone"]).toBe("danger");
        expect(deleted[0]!.props["weight"]).toBe("semibold");
      } finally {
        h.dispose();
      }
    }
  });

  it("lays out TotalsGrid across the full row using proportional width boxes", async () => {
    for (const name of ["timeline_worktree", "timeline_worktree_en", "timeline_project", "timeline_host"] as const) {
      const h = mountScenario(scenarios[name]!);
      try {
        h.setup();
        await h.flush();
        const tree = h.render(`totals:${name}`);
        const col1 = findNodes(tree, (n) => n.type === "Box" && n.props["width"] === "27%" && n.props["shrink"] === false);
        const col2 = findNodes(tree, (n) => n.type === "Box" && n.props["width"] === "28%" && n.props["shrink"] === false);
        expect(col1.length).toBeGreaterThanOrEqual(1);
        expect(col2.length).toBeGreaterThanOrEqual(1);
      } finally {
        h.dispose();
      }
    }
  });

  it("renders skipped worktrees and skipped-only scopes in warning tone instead of success", async () => {
    expect(pipelineStateTone("pass", { verdict: "skipped" })).toBe("warning");
    expect(pipelineStateTone("pass", { verdict: "pass" })).toBe("success");
    expect(pipelineStateTone("pass", null)).toBe("success");

    const baseSnap = scenarios["timeline_worktree"]!.requests!["v1.snapshot"] as V1PanelSnapshot;
    const basePipe = baseSnap.pipelines[0]!;
    const skippedStep = {
      ...basePipe.steps[1]!,
      key: "rev-skip#2",
      round: 2,
      verdict: "skipped" as const,
      conclusion: "SKIP",
      summary: "User skipped",
    };
    const skippedSnap: V1PanelSnapshot = {
      ...baseSnap,
      pipelines: [
        {
          ...basePipe,
          state: "pass",
          steps: [skippedStep, basePipe.steps[2]!],
        },
      ],
    };

    for (const scope of ["worktree", "project", "host"] as const) {
      const h = mountScenario(scenarios["timeline_worktree"]!, {
        storage: { "panel.locale": "zh-CN", panelTab: "timeline", listScope: scope, activeHost: "local" },
        requests: { "v1.snapshot": skippedSnap },
      });
      try {
        h.setup();
        await h.flush();
        const tree = h.render(`skipped:${scope}`);
        assertDesignSystemInvariants(tree, `skipped:${scope}`, { locale: "zh-CN" });
        const skippedTexts = findNodes(tree, (n) => n.type === "Text" && collectText(n) === m.status_skipped({}, { locale: "zh-CN" }));
        expect(skippedTexts.length).toBeGreaterThanOrEqual(1);
        for (const node of skippedTexts) {
          expect(node.props["tone"]).toBe("warning");
        }
        expect(collectText(tree)).not.toContain(m.timeline_all_pass({}, { locale: "zh-CN" }));
      } finally {
        h.dispose();
      }
    }
  });

  it("styles active delegation header pill and decided option with success tone", async () => {
    for (const [name, locale] of [["delegation_active", "zh-CN"], ["delegation_active_en", "en"]] as const) {
      const h = mountScenario(scenarios[name]!);
      try {
        h.setup();
        await h.flush();
        const tree = h.render(`del:${name}`);
        assertDesignSystemInvariants(tree, `del:${name}`, { locale });
        const expectedPillText = m.header_status_delegated_rem({ rem: "2h30m" }, { locale });
        const pillBox = findNodes(
          tree,
          (n) => n.type === "Box" && n.props["radius"] === "full" && collectText(n) === expectedPillText,
        );
        expect(pillBox).toHaveLength(1);
        expect(pillBox[0]!.props["background"]).toBe("success");
        expect(pillBox[0]!.props["border"]).toBe("success");

        const decidedText = findNodes(
          tree,
          (n) => n.type === "Text" && collectText(n) === m.status_decided_opt({ option: "opt-a" }, { locale }),
        );
        expect(decidedText).toHaveLength(1);
        expect(decidedText[0]!.props["tone"]).toBe("success");
      } finally {
        h.dispose();
      }
    }
  });

  it("frames running steps with muted bordered surface and separates project status from step pills", async () => {
    const hWt = mountScenario(scenarios["timeline_worktree"]!);
    try {
      hWt.setup();
      await hWt.flush();
      const tree = hWt.render("running:card");
      const runningCards = findNodes(
        tree,
        (n) => n.type === "Box" && n.props["background"] === "muted" && n.props["border"] === true && collectText(n).includes("审查 R3"),
      );
      expect(runningCards.length).toBeGreaterThanOrEqual(1);
    } finally {
      hWt.dispose();
    }

    const hProj = mountScenario(scenarios["timeline_project"]!);
    try {
      hProj.setup();
      await hProj.flush();
      const tree = hProj.render("project:sep");
      const amphipodItem = findNodes(tree, (n) => n.type === "ListItem" && collectText(n).includes("amphipod"))[0] as VNode;
      expect(amphipodItem).toBeDefined();
      const sepDot = findNodes(amphipodItem, (n) => n.type === "Text" && n.props["muted"] === true && collectText(n) === "·");
      expect(sepDot.length).toBeGreaterThanOrEqual(1);
    } finally {
      hProj.dispose();
    }
  });

  it("shows failed sync header status and clean dash footer version when snapshot is missing", async () => {
    for (const [name, locale] of [["error_no_snapshot", "zh-CN"], ["error_no_snapshot_en", "en"]] as const) {
      const h = mountScenario(scenarios[name]!);
      try {
        h.setup();
        await h.flush();
        const tree = h.render(`err:${name}`);
        assertDesignSystemInvariants(tree, `err:${name}`, { locale });
        const pillText = m.header_status_sync_failed({}, { locale });
        const pillBox = findNodes(tree, (n) => n.type === "Box" && n.props["radius"] === "full" && collectText(n) === pillText);
        expect(pillBox).toHaveLength(1);
        expect(pillBox[0]!.props["background"]).toBe("warning");
        expect(collectText(tree)).not.toContain("v—");
      } finally {
        h.dispose();
      }
    }
  });
});
