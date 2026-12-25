import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { m } from "../../src/apps/plugin/i18n/index.js";
import { CUSTOM_TIMEZONE_OPTION } from "../../src/apps/plugin/panel/policy/timezones.js";
import { formatCompactStepPill, formatTotalsInline } from "../../src/apps/plugin/panel/format/status.js";
import { shortBranchLabel } from "../../src/apps/plugin/panel/format/values.js";
import type { PipelineStepView } from "../../src/kernel/pipeline/types.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { assertDesignSystemInvariants, serializePanelStructure } from "./helpers/orca-layout-validator.js";
import {
  collectText,
  findNodes,
  loadPanelCheckScenarios,
  mountPanel,
  type PanelCheckScenario,
  type VNode,
} from "./helpers/panel-harness.js";

const KNOWN_SCENARIO_NAMES = [
  "timeline_worktree",
  "timeline_worktree_en",
  "timeline_unconfirmed",
  "timeline_question",
  "timeline_unconfirmed_en",
  "timeline_question_en",
  "timeline_worktree_empty",
  "timeline_worktree_empty_en",
  "timeline_project",
  "timeline_project_en",
  "timeline_host",
  "timeline_host_en",
  "settings_policy",
  "settings_policy_en",
  "settings_system",
  "settings_system_en",
  "cli_missing",
  "cli_missing_en",
  "offline",
  "offline_en",
  "delegation_active",
  "delegation_active_en",
  "settings_policy_dirty",
  "settings_policy_dirty_en",
  "policy_error",
  "policy_error_en",
  "error_no_snapshot",
  "error_no_snapshot_en",
  "paused",
  "paused_en",
  "lease_drawer",
  "lease_drawer_en",
  "host_menu",
  "host_menu_en",
] as const;

const scenarios = loadPanelCheckScenarios();
const scenarioEntries = Object.entries(scenarios);

function mountScenario(
  scenario: PanelCheckScenario,
  overrides: {
    readonly colorScheme?: "dark" | "light";
    readonly locale?: string;
    readonly storage?: Record<string, unknown>;
    readonly requests?: Record<string, unknown>;
  } = {},
) {
  const mergedStorage = { ...(scenario.storage ?? {}), ...(overrides.storage ?? {}) };
  const locale = overrides.locale
    ?? (typeof mergedStorage["panel.locale"] === "string" ? mergedStorage["panel.locale"] : "zh-CN");
  const mergedRequests = { ...(scenario.requests ?? {}), ...(overrides.requests ?? {}) };
  return mountPanel({
    requests: mergedRequests,
    initialStorage: mergedStorage,
    locale,
    colorScheme: overrides.colorScheme ?? "dark",
  });
}

function mustFind(tree: unknown, pred: (n: VNode) => boolean, description: string): VNode {
  const found = findNodes(tree, pred)[0];
  if (!found) {
    throw new Error(`Expected to find node (${description}) in rendered panel tree`);
  }
  return found;
}

describe("Orca 1.4.304 declarative layout regression — panel.check.ts scenarios (R-21)", () => {
  it("exports all known panel.check.ts scenarios", () => {
    const exportedNames = new Set(Object.keys(scenarios));
    for (const expected of KNOWN_SCENARIO_NAMES) {
      expect(exportedNames.has(expected), `missing scenario "${expected}" in panel.check.ts`).toBe(true);
    }
  });

  for (const theme of ["dark", "light"] as const) {
    describe(`theme=${theme}`, () => {
      it.each(scenarioEntries)(
        "renders scenario %s with zero Orca 1.4.304 refusals, warnings, or design-system violations (R-21/R-22)",
        async (name, scenario) => {
          const locale = typeof scenario.storage?.["panel.locale"] === "string" && scenario.storage["panel.locale"] === "en" ? "en" : "zh-CN";
          const h = mountScenario(scenario, { colorScheme: theme });
          try {
            h.setup();
            await h.flush();
            const tree = h.render(`scenario:${name}:${theme}`);
            expect(collectText(tree).trim().length).toBeGreaterThan(0);
            assertDesignSystemInvariants(tree, `scenario:${name}:${theme}`, { locale });
          } finally {
            h.dispose();
          }
        },
      );
    });
  }
});

describe("Orca 1.4.304 declarative layout regression — interactive click-through (R-21)", () => {
  it.each(["zh-CN", "en"] as const)("distinguishes plan confirmation from a decision (%s)", async (locale) => {
    for (const name of ["timeline_confirm", "timeline_owner"]) {
      const h = mountScenario(scenarios[name + (locale === "en" ? "_en" : "")]!);
      try {
        h.setup();
        await h.flush();
        const text = collectText(h.render(name));
        expect(text).toContain(name === "timeline_confirm" ? m.timeline_next_confirm({}, { locale }) : m.timeline_owner_hint({}, { locale }));
        expect(text).not.toContain(m.timeline_next_plan({}, { locale }));
      } finally { h.dispose(); }
    }
  });

  it.each(["zh-CN", "en"] as const)("shows remote sync and opens a reviewer question without resuming (%s)", async (locale) => {
    const nowMs = Date.UTC(2026, 10, 19, 12);
    const scenario = loadPanelCheckScenarios({ nowMs })[locale === "en" ? "timeline_question_en" : "timeline_question"]!;
    const calls: unknown[] = [];
    vi.useFakeTimers();
    vi.setSystemTime(nowMs);
    const h = mountScenario(scenario, { requests: {
      "v1.jump": (req: unknown) => { calls.push(req); return { ok: true, mode: "focused" }; },
    } });
    try {
      h.setup();
      await h.flush();
      const lo = { locale };
      const opening = (tree: unknown) => findNodes(tree, (n) => n.type === "Button" && collectText(n) === m.timeline_btn_open({}, lo));
      const collapsed = h.render("timeline:question");
      expect(collectText(collapsed)).toContain(m.timeline_last_sync({}, lo));
      expect(collectText(collapsed)).toContain(m.timeline_sync_seconds({ seconds: 12 }, lo));
      expect(collectText(collapsed)).toContain(m.timeline_next_question({}, lo));
      expect(opening(collapsed)).toHaveLength(1);
      const row = mustFind(collapsed, (n) => n.type === "ListItem" && collectText(n).includes("R3"), "question step");
      h.press(row);
      await h.flush();
      const expanded = h.render("timeline:question:expanded");
      expect(collectText(expanded)).toContain(m.timeline_next_question({}, lo));
      expect(opening(expanded)).toHaveLength(1);
      expect(collectText(expanded)).not.toContain(m.timeline_btn_resume({}, lo));
      expect(calls).toHaveLength(0);
      h.press(opening(expanded)[0]!);
      await h.flush();
      expect(calls).toEqual([expect.objectContaining({ hostId: "env:Gcp", terminalHandle: "term-rev-3", allowResume: false, running: true })]);
    } finally { h.dispose(); vi.useRealTimers(); }
  });

  it("does not turn historical, stale or ambiguous steps into a live request to reply", async () => {
    const scenario = scenarios["timeline_question_en"]!;
    const snap = scenario.requests!["v1.snapshot"] as V1PanelSnapshot;
    const pipe = snap.pipelines[0]!, question = pipe.steps[0]!;
    const { attention: _attention, ...legacy } = question;
    const lo = { locale: "en" as const };
    for (const [step, stale, expected] of [
      [legacy, false, m.timeline_next_review({}, lo)],
      [{ ...question, attention: "invalid_conclusion", sessionAlive: true }, false, m.timeline_next_invalid({}, lo)],
      [{ ...question, terminalHandle: null }, false, m.timeline_next_question_no_handle({}, lo)],
      [{ ...legacy, role: "oracle", kind: "decide" }, false, m.timeline_next_decide({}, lo)],
      [{ ...legacy, conclusion: "BLOCK" }, false, m.timeline_next_blockers({}, lo)],
      [question, true, m.status_human({}, lo)],
      [pipe.steps[1]!, false, m.status_human({}, lo)],
    ] as const) {
      const next = { ...snap, dataStale: stale, timelineSyncedAt: "bad-clock",
        pipelines: [{ ...pipe, steps: [step, { ...question, key: "older" }] }] };
      const h = mountScenario(scenario, { requests: { "v1.snapshot": next } });
      try {
        h.setup();
        await h.flush();
        const tree = h.render("timeline:attention:guard");
        const text = collectText(tree);
        expect(text).toContain(expected);
        expect(text).not.toContain(m.timeline_next_question({}, lo));
        expect(text).not.toContain(m.timeline_btn_open({}, lo));
        if (!stale) expect(text).toContain(m.timeline_sync_unknown({}, lo));
        else {
          // "Last synced 09:30" starts with the same words as the plain label.
          expect(text).not.toMatch(new RegExp(`${m.timeline_last_sync({}, lo)}\\b`));
          const stalePattern = new RegExp(
            m.timeline_stale_prior({ clock: "00:00" }, lo)
              .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
              .replace("00:00", "\\d{2}:\\d{2}"),
          );
          expect(text).toMatch(stalePattern);
        }
        if (expected === m.timeline_next_invalid({}, lo)) {
          h.press(mustFind(tree, (n) => n.type === "ListItem" && collectText(n).includes("R3"), "invalid review"));
          await h.flush();
          const details = collectText(h.render("timeline:invalid:details"));
          expect(details).toContain(m.timeline_btn_resume({}, lo));
          expect(details).not.toContain(m.timeline_btn_open({}, lo));
        }
      } finally { h.dispose(); }
    }
  });

  for (const locale of ["zh-CN", "en"] as const) {
    for (const colorScheme of ["dark", "light"] as const) {
      it(`validates Timeline scopes & step details (${locale}, ${colorScheme})`, async () => {
        const lo = { locale };
        const wtScenarioName = locale === "zh-CN" ? "timeline_worktree" : "timeline_worktree_en";
        const emptyScenarioName = locale === "zh-CN" ? "timeline_worktree_empty" : "timeline_worktree_empty_en";
        const delScenarioName = locale === "zh-CN" ? "delegation_active" : "delegation_active_en";
        const stepLabels = locale === "zh-CN" ? ["审查 R3", "审查 R2", "审查 R1", "方案"] : ["Review R3", "Review R2", "Review R1", "Plan"];
        const h = mountScenario(scenarios[wtScenarioName]!, { colorScheme });
        try {
          h.setup();
          await h.flush();
          let tree = h.render(`timeline:${locale}:${colorScheme}:worktree:initial`);
          const ordinaryStatus = mustFind(tree, (n) => n.type === "Box" && n.props["radius"] === "full" &&
            collectText(n) === m.header_status_active({}, lo), "normal header status");
          expect(ordinaryStatus.props["shrink"]).toBe(false);

          for (const labelPart of stepLabels) {
            const stepRow = mustFind(
              tree,
              (n) => n.type === "ListItem" && typeof n.props["onPress"] === "function" && collectText(n).includes(labelPart),
              `step ListItem containing "${labelPart}"`,
            );
            h.press(stepRow);
            await h.flush();
            tree = h.render(`timeline:${locale}:${colorScheme}:worktree:expand:${labelPart}`);
            const expandedText = collectText(tree);
            if (labelPart.endsWith("R2")) {
              expect(expandedText).toContain(m.timeline_remaining_heading({ count: 2 }, lo));
              expect(expandedText).toContain("pnpm exec vitest run tests/plugin/v1-panel.test.ts");
              expect(expandedText).toContain("owlgate why rev-001");
            }
            if (labelPart.endsWith("R1")) {
              expect(expandedText).toContain(locale === "zh-CN" ? "修复条件：" : "Fix criteria:");
              expect(expandedText).toContain(locale === "zh-CN" ? "依据：" : "Evidence:");
            }
          }
          expect(collectText(tree)).toContain("plan-panel-cache.md");

          const projectBtn = mustFind(
            tree,
            (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === m.scope_project({}, lo),
            "Project scope tab",
          );
          h.press(projectBtn);
          await h.flush();
          tree = h.render(`timeline:${locale}:${colorScheme}:project`);
          expect(collectText(tree)).toContain("amphipod");
          const steps = findNodes(tree, (n) => n.type === "Box" && n.props["radius"] === "full" && /^R\d/.test(collectText(n)));
          expect(steps.length).toBeGreaterThan(0);
          expect(steps.every((n) => n.props["shrink"] === false)).toBe(true);

          const amphipodRow = mustFind(
            tree,
            (n) => n.type === "ListItem" && typeof n.props["onPress"] === "function" && collectText(n).includes("amphipod"),
            "amphipod worktree ListItem",
          );
          h.press(amphipodRow);
          await h.flush();
          tree = h.render(`timeline:${locale}:${colorScheme}:worktree:selected-amphipod`);
          expect(collectText(tree)).toContain("feat/opencode-guidance");

          const hostBtn = mustFind(
            tree,
            (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === m.scope_host({}, lo),
            "Host scope tab",
          );
          h.press(hostBtn);
          await h.flush();
          tree = h.render(`timeline:${locale}:${colorScheme}:host`);
          expect(collectText(tree)).toContain("demo-api");
        } finally {
          h.dispose();
        }

        const hEmpty = mountScenario(scenarios[emptyScenarioName]!, { colorScheme });
        try {
          hEmpty.setup();
          await hEmpty.flush();
          const emptyTree = hEmpty.render(`timeline:${locale}:${colorScheme}:worktree:empty`);
          expect(collectText(emptyTree)).toContain("rorqual");
        } finally {
          hEmpty.dispose();
        }

        const reviewCalls: unknown[] = [];
        const hDel = mountScenario(scenarios[delScenarioName]!, {
          colorScheme,
          requests: {
            "v1.delegation.reviewDecision": (p: unknown) => {
              reviewCalls.push(p);
              return { ok: true, message: "OK", snapshot: scenarios[delScenarioName]!.requests!["v1.snapshot"] };
            },
          },
        });
        try {
          hDel.setup();
          await hDel.flush();
          let tree = hDel.render(`timeline:${locale}:${colorScheme}:delegation_active:initial`);
          const lease = m.header_status_delegated_rem({ rem: "2h30m" }, lo);
          const title = mustFind(tree, (n) => n.type === "Row" && n.props["wrap"] === true &&
            collectText(n).includes("OwlGate") && collectText(n).includes(lease), "wrapping title and lease");
          mustFind(title, (n) => n.type === "Text" && n.props["truncate"] === true && collectText(n) === lease, "bounded lease text");
          mustFind(tree, (n) => n.type === "Box" && n.props["shrink"] === false && !collectText(n).includes("OwlGate") &&
            findNodes(n.props["children"], (child) => child.type === "Select" && child.props["label"] === m.header_host_select_label({}, lo)).length === 1 &&
            findNodes(n.props["children"], (child) => child.type === "IconButton").length >= 2, "nonshrinking host controls");
          const acceptBtn = mustFind(
            tree,
            (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === m.delegation_accept({}, lo),
            "Accept decision button",
          );
          const rollbackBtn = mustFind(
            tree,
            (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === m.delegation_rollback({}, lo),
            "Rollback decision button",
          );
          hDel.press(acceptBtn);
          await hDel.flush();
          tree = hDel.render(`timeline:${locale}:${colorScheme}:delegation_active:after-accept`);
          hDel.press(rollbackBtn);
          await hDel.flush();
          hDel.render(`timeline:${locale}:${colorScheme}:delegation_active:after-rollback`);
          expect(reviewCalls).toHaveLength(2);
        } finally {
          hDel.dispose();
        }
      });
    }
  }

  for (const locale of ["zh-CN", "en"] as const) {
    for (const colorScheme of ["dark", "light"] as const) {
      it(`validates Settings Review / Policy click-through (${locale}, ${colorScheme}, repo & global scopes)`, async () => {
        const lo = { locale };
        const baseScenarioName = locale === "zh-CN" ? "settings_policy" : "settings_policy_en";
        const baseScenario = scenarios[baseScenarioName]!;
        const baseSnap = baseScenario.requests!["v1.snapshot"] as V1PanelSnapshot;
        const activeLeaseSnap: V1PanelSnapshot = {
          ...baseSnap,
          presence: "resting",
          delegation: {
            presence: "resting",
            route: "lease",
            enabled: true,
            activeLease: {
              leaseId: "lease-reg-1",
              scopeType: "global",
              repo: null,
              maxDecisions: 5,
              usedDecisions: 0,
              grantedAt: "2026-12-10T01:00:00.000Z",
              expiresAt: "2026-12-10T05:00:00.000Z",
            },
            remainingLeaseMs: 4 * 3_600_000,
            remainingBudget: 5,
            scriptProbe: null,
            pendingDecisions: [],
          },
        };
        let currentSnap: V1PanelSnapshot = baseSnap;

        const h = mountScenario(baseScenario, {
          colorScheme,
          requests: {
            "v1.snapshot": () => currentSnap,
            "v1.config.show": (p: unknown) => ({
              ok: true,
              scope: (p as { scope?: string })?.scope ?? "repo",
              policy: currentSnap.policy,
              rubricsCatalog: currentSnap.rubricsCatalog,
            }),
            "v1.delegation.grantLease": () => {
              currentSnap = activeLeaseSnap;
              return { ok: true, message: "Granted", snapshot: activeLeaseSnap };
            },
            "v1.delegation.revokeLease": () => {
              currentSnap = baseSnap;
              return { ok: true, message: "Revoked", snapshot: baseSnap };
            },
          },
        });
      try {
        h.setup();
        await h.flush();
        let tree = h.render(`policy:${locale}:repo:initial`);

        const candListItem = mustFind(
          tree,
          (n) => n.type === "ListItem" && typeof n.props["onPress"] === "function" && collectText(n).includes("GPT-6.2-Astra"),
          "Reviewer primary candidate ListItem",
        );
        h.press(candListItem);
        await h.flush();
        tree = h.render(`policy:${locale}:picker:open`);

        const searchInput = mustFind(
          tree,
          (n) => n.type === "Input" && n.props["type"] === "search",
          "Model picker search input",
        );
        h.change(searchInput, "Gemini");
        tree = h.render(`policy:${locale}:picker:search`);

        const claudeTab = mustFind(
          tree,
          (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === "Claude",
          "Claude agent tab in model picker",
        );
        h.press(claudeTab);
        tree = h.render(`policy:${locale}:picker:agent-tab`);

        const claudeModelItem = mustFind(
          tree,
          (n) => n.type === "ListItem" && typeof n.props["onPress"] === "function" && collectText(n).includes("Claude Opus 5.5"),
          "Claude Opus model option",
        );
        h.press(claudeModelItem);
        tree = h.render(`policy:${locale}:picker:picked-model`);

        const effortBtn = mustFind(
          tree,
          (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === "xhigh",
          "xhigh effort button",
        );
        h.press(effortBtn);
        tree = h.render(`policy:${locale}:picker:effort`);

        const closePickerBtn = mustFind(
          tree,
          (n) => n.type === "IconButton" && n.props["icon"] === "close" && typeof n.props["onPress"] === "function",
          "Close model picker IconButton",
        );
        h.press(closePickerBtn);
        tree = h.render(`policy:${locale}:picker:closed`);

        const oracleList = mustFind(
          tree,
          (n) => n.type === "List" && String(n.props["label"] ?? "").includes("Oracle"),
          "Oracle candidate List",
        );
        const oracleCandItem = mustFind(
          oracleList,
          (n) => n.type === "ListItem" && typeof n.props["onPress"] === "function",
          "Oracle primary candidate ListItem",
        );
        h.press(oracleCandItem);
        tree = h.render(`policy:${locale}:oracle-picker:open`);
        const closeOracleBtn = mustFind(
          tree,
          (n) => n.type === "IconButton" && n.props["icon"] === "close" && typeof n.props["onPress"] === "function",
          "Close Oracle picker IconButton",
        );
        h.press(closeOracleBtn);
        tree = h.render(`policy:${locale}:oracle-picker:closed`);

        const rubricsTitle = m.rubrics_title({}, lo);
        let rubricsCol = mustFind(
          tree,
          (n) => n.type === "Collapsible" && n.props["title"] === rubricsTitle,
          "Rubrics Collapsible",
        );
        for (const sw of findNodes(rubricsCol, (n) => n.type === "Switch")) {
          expect(String(sw.props["label"] ?? "")).not.toMatch(/^(owlgate|repo|user)\//);
        }
        const rubricRow = mustFind(
          rubricsCol,
          (n) =>
            n.type === "ListItem" &&
            typeof n.props["onPress"] === "function" &&
            collectText(n).includes(m.rubrics_builtin_new_comments_desc({}, lo)),
          "Rubric row ListItem",
        );
        h.press(rubricRow);
        tree = h.render(`policy:${locale}:rubrics:row-expanded`);

        rubricsCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === rubricsTitle, "Rubrics Collapsible");
        const rubricSwitch = mustFind(rubricsCol, (n) => n.type === "Switch", "Rubric toggle Switch");
        h.change(rubricSwitch, false);
        tree = h.render(`policy:${locale}:rubrics:switch-off`);
        rubricsCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === rubricsTitle, "Rubrics Collapsible");
        h.change(mustFind(rubricsCol, (n) => n.type === "Switch", "Rubric toggle Switch"), true);
        tree = h.render(`policy:${locale}:rubrics:switch-on`);

        rubricsCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === rubricsTitle, "Rubrics Collapsible");
        const blockingBtn = mustFind(
          rubricsCol,
          (n) => n.type === "Button" && collectText(n) === m.rubrics_enforcement_blocking({}, lo),
          "Blocking enforcement button",
        );
        h.press(blockingBtn);
        tree = h.render(`policy:${locale}:rubrics:blocking`);

        const newRubricBtn = mustFind(
          tree,
          (n) => n.type === "Button" && collectText(n) === m.rubrics_new_template({}, lo),
          "New rubric template button",
        );
        h.press(newRubricBtn);
        tree = h.render(`policy:${locale}:rubrics:new-open`);

        const cancelBtn = mustFind(
          tree,
          (n) => n.type === "Button" && collectText(n) === m.common_cancel({}, lo),
          "Cancel new rubric button",
        );
        h.press(cancelBtn);
        tree = h.render(`policy:${locale}:rubrics:new-cancelled`);

        const quotaTitle = m.quota_section_title({}, lo);
        let quotaCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === quotaTitle, "Quota Collapsible");
        const quotaRefresh = mustFind(
          quotaCol,
          (n) => n.type === "IconButton" && n.props["icon"] === "refresh" && typeof n.props["onPress"] === "function",
          "Quota refresh IconButton",
        );
        h.press(quotaRefresh);
        await h.flush();
        tree = h.render(`policy:${locale}:${colorScheme}:quota:refreshed`);
        quotaCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === quotaTitle, "Quota Collapsible");
        const quotaSelects = findNodes(quotaCol, (n) => n.type === "Select");
        expect(quotaSelects.length).toBeGreaterThanOrEqual(2);
        h.change(quotaSelects[0]!, "10");
        tree = h.render(`policy:${locale}:${colorScheme}:quota:5h-changed`);
        quotaCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === quotaTitle, "Quota Collapsible");
        h.change(findNodes(quotaCol, (n) => n.type === "Select")[1]!, "20");
        tree = h.render(`policy:${locale}:${colorScheme}:quota:weekly-changed`);

        const loopTitle = m.settings_loop_title({}, lo);
        const loopCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === loopTitle, "Loop Collapsible");
        const loopInputs = findNodes(loopCol, (n) => n.type === "Input");
        expect(loopInputs.length).toBeGreaterThanOrEqual(2);
        h.change(loopInputs[0]!, "4");
        tree = h.render(`policy:${locale}:loop:changed`);

        const undoBtn = mustFind(
          tree,
          (n) => n.type === "Button" && collectText(n) === m.common_undo({}, lo),
          "Undo/Discard draft button",
        );
        h.press(undoBtn);
        tree = h.render(`policy:${locale}:undo`);

        const globalScopeBtn = mustFind(
          tree,
          (n) => n.type === "Button" && collectText(n) === m.settings_global_default({}, lo),
          "Global scope segment button",
        );
        h.press(globalScopeBtn);
        await h.flush();
        tree = h.render(`policy:${locale}:global:initial`);

        const delTitle = m.delegation_section_title({}, lo);
        let delCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === delTitle, "Delegation Collapsible");
        const tzSelect = mustFind(delCol, (n) => n.type === "Select", "Timezone Select");
        h.change(tzSelect, CUSTOM_TIMEZONE_OPTION);
        tree = h.render(`policy:${locale}:delegation:custom-tz`);

        delCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === delTitle, "Delegation Collapsible");
        const demoBtn = mustFind(
          delCol,
          (n) => n.type === "Button" && collectText(n) === m.delegation_demo_show({}, lo),
          "Script demo toggle button",
        );
        h.press(demoBtn);
        tree = h.render(`policy:${locale}:delegation:script-demo`);

        delCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === delTitle, "Delegation Collapsible");
        const holidayBtn = mustFind(
          delCol,
          (n) => n.type === "Button" && collectText(n) === m.delegation_demo_holiday_label({}, lo),
          "Holiday demo preset button",
        );
        h.press(holidayBtn);
        tree = h.render(`policy:${locale}:delegation:script-demo-holiday`);

        delCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === delTitle, "Delegation Collapsible");
        const fillPathBtn = mustFind(
          delCol,
          (n) => n.type === "Button" && collectText(n) === m.delegation_fill_path({}, lo),
          "Fill script demo path button",
        );
        h.press(fillPathBtn);
        tree = h.render(`policy:${locale}:delegation:demo-filled`);

        delCol = mustFind(tree, (n) => n.type === "Collapsible" && n.props["title"] === delTitle, "Delegation Collapsible");
        const testScriptBtn = mustFind(
          delCol,
          (n) => n.type === "Button" && collectText(n) === m.common_test({}, lo),
          "Test delegation script button",
        );
        h.press(testScriptBtn);
        await h.flush();
        tree = h.render(`policy:${locale}:delegation:script-tested`);

        const openLeaseBtn = mustFind(
          tree,
          (n) => n.type === "Button" && collectText(n) === m.delegation_footer_btn({}, lo),
          "Footer lease drawer toggle button",
        );
        h.press(openLeaseBtn);
        tree = h.render(`policy:${locale}:lease-drawer:open`);

        const ttlBtn = mustFind(
          tree,
          (n) => n.type === "Button" && collectText(n) === m.delegation_ttl_8h({}, lo),
          "8h TTL preset button",
        );
        h.press(ttlBtn);
        tree = h.render(`policy:${locale}:lease-drawer:ttl`);

        const leaseGlobalScopeBtn = mustFind(
          tree,
          (n) => n.type === "Button" && collectText(n) === m.delegation_scope_global({}, lo),
          "Global lease scope button",
        );
        h.press(leaseGlobalScopeBtn);
        tree = h.render(`policy:${locale}:lease-drawer:scope`);

        const grantBtn = mustFind(
          tree,
          (n) => n.type === "Button" && collectText(n) === m.delegation_grant_btn({}, lo),
          "Grant lease button",
        );
        h.press(grantBtn);
        await h.flush();
        tree = h.render(`policy:${locale}:lease-drawer:granted`);

        const revokeBtn = mustFind(
          tree,
          (n) => n.type === "Button" && collectText(n) === m.delegation_footer_revoke({}, lo),
          "Revoke lease button",
        );
        h.press(revokeBtn);
        await h.flush();
        h.render(`policy:${locale}:lease-drawer:revoked`);
      } finally {
        h.dispose();
      }

      const remoteSnap: V1PanelSnapshot = {
        ...baseSnap,
        hostId: "env:Gcp",
        connection: "Paired Gcp",
      };
        const hRemote = mountScenario(baseScenario, {
          colorScheme,
          storage: { activeHost: "env:Gcp" },
          requests: {
            "v1.workspaceHost": { hostId: "env:Gcp", workspaceId: "ws-remote", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate", branch: "main" },
            "v1.snapshot": remoteSnap,
            "v1.config.show": { ok: true, scope: "repo", policy: remoteSnap.policy, rubricsCatalog: remoteSnap.rubricsCatalog },
          },
        });
        try {
          hRemote.setup();
          await hRemote.flush();
          const remoteTree = hRemote.render(`policy:${locale}:${colorScheme}:remote-rubrics`);
          expect(collectText(remoteTree)).toContain(m.rubrics_remote_local_only({}, lo));
        } finally {
          hRemote.dispose();
        }
      });
    }
  }

  for (const locale of ["zh-CN", "en"] as const) {
    for (const colorScheme of ["dark", "light"] as const) {
      it(`validates Settings Host & System click-through (${locale}, ${colorScheme}: ping, follow, locale, badge+info, guidance, diagnostics)`, async () => {
        const lo = { locale };
        const scenarioName = locale === "zh-CN" ? "settings_system" : "settings_system_en";
        const baseScenario = scenarios[scenarioName]!;
        const baseSnap = baseScenario.requests!["v1.snapshot"] as V1PanelSnapshot;
        const remoteSnap: V1PanelSnapshot = {
          ...baseSnap,
          hostId: "env:Gcp",
          connection: "Paired Gcp",
        };

        const h = mountScenario(baseScenario, {
          colorScheme,
          storage: { activeHost: "env:Gcp" },
          requests: {
            "v1.workspaceHost": { hostId: "env:Gcp", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate", branch: "main" },
            "v1.snapshot": remoteSnap,
          },
        });
      try {
        h.setup();
        await h.flush();
        let tree = h.render(`system:${locale}:initial`);

        const pingBtn = mustFind(
          tree,
          (n) => n.type === "Button" && collectText(n) === m.system_conn_ping({}, lo),
          "Ping button",
        );
        h.press(pingBtn);
        await h.flush();
        tree = h.render(`system:${locale}:after-ping`);

        const hostSelect = mustFind(tree, (n) => n.type === "Select" && n.props["label"] === m.header_host_select_label({}, lo), "Host select");
        expect(findNodes(tree, (n) => n.type === "Switch" && String(n.props["label"]).includes("Orca"))).toHaveLength(0);
        expect(hostSelect.props["value"]).toBe("@follow");
        h.change(hostSelect, "local");
        tree = h.render(`system:${locale}:follow-off`);

        const infoBtn = mustFind(
          tree,
          (n) => n.type === "IconButton" && n.props["icon"] === "info" && typeof n.props["onPress"] === "function",
          "Worktree badge info IconButton",
        );
        h.press(infoBtn);
        tree = h.render(`system:${locale}:badge-info-open`);

        const badgeSwitch = mustFind(
          tree,
          (n) => n.type === "Switch" && n.props["label"] === m.common_on({}, lo),
          "Worktree badge Switch",
        );
        h.change(badgeSwitch, false);
        await h.flush();
        tree = h.render(`system:${locale}:badge-toggled`);

        const guidanceRefresh = findNodes(
          tree,
          (n) => n.type === "IconButton" && n.props["icon"] === "refresh" && typeof n.props["onPress"] === "function",
        )[0];
        if (guidanceRefresh) {
          h.press(guidanceRefresh);
          await h.flush();
          tree = h.render(`system:${locale}:guidance-refreshed`);
        }

        const guidanceInstall = findNodes(
          tree,
          (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === m.common_install({}, lo),
        )[0];
        if (guidanceInstall) {
          h.press(guidanceInstall);
          await h.flush();
          tree = h.render(`system:${locale}:guidance-installed`);
        }

        const diagCol = mustFind(
          tree,
          (n) => n.type === "Collapsible" && n.props["title"] === m.system_diag_title({}, lo),
          "Diagnostics Collapsible",
        );
        expect(findNodes(diagCol, (n) => n.type === "CodeView")).toHaveLength(1);

        const copyBtn = mustFind(
          diagCol,
          (n) => n.type === "Button" && collectText(n) === m.system_diag_copy({}, lo),
          "Diagnostics copy button",
        );
        h.press(copyBtn);
        await h.flush();
        tree = h.render(`system:${locale}:diag-copied`);

        const exportBtn = mustFind(
          diagCol,
          (n) => n.type === "Button" && collectText(n) === m.common_export({}, lo),
          "Diagnostics export button",
        );
        h.press(exportBtn);
        await h.flush();
        tree = h.render(`system:${locale}:diag-exported`);

        const clearBtn = mustFind(
          diagCol,
          (n) => n.type === "IconButton" && n.props["icon"] === "delete",
          "Diagnostics clear IconButton",
        );
        h.press(clearBtn);
        await h.flush();
        tree = h.render(`system:${locale}:diag-cleared`);

        const langSelect = mustFind(
          tree,
          (n) => n.type === "Select" && n.props["label"] === m.lang_label({}, lo),
          "Language Select",
        );
        h.change(langSelect, locale === "zh-CN" ? "en" : "zh-CN");
        await h.flush();
        h.render(`system:${locale}:${colorScheme}:locale-switched`);
      } finally {
        h.dispose();
      }
      });
    }
  }

  it("rejects an R-22 violation revealed only after opening an initially hidden interactive control (F4 negative integration)", async () => {
    const baseScenario = scenarios["timeline_worktree_en"]!;
    const baseSnap = baseScenario.requests!["v1.snapshot"] as V1PanelSnapshot;
    const mutatedSnap: V1PanelSnapshot = {
      ...baseSnap,
      pipelines: (baseSnap.pipelines ?? []).map((p, pIdx) =>
        pIdx !== 0
          ? p
          : {
              ...p,
              findings: p.findings.map((f, fIdx) =>
                fIdx === 1 ? { ...f, claim: "未翻译的中文阻断说明" } : f,
              ),
            },
      ),
    };
    const h = mountScenario(baseScenario, {
      colorScheme: "light",
      requests: { "v1.snapshot": () => mutatedSnap },
    });
    try {
      h.setup();
      await h.flush();
      const initialTree = h.render("f4:negative:initial-collapsed");
      const reviewR1Row = mustFind(
        initialTree,
        (n) => n.type === "ListItem" && typeof n.props["onPress"] === "function" && collectText(n).includes("Review R1"),
        "collapsed Review R1 step row",
      );
      h.press(reviewR1Row);
      await h.flush();
      expect(() => h.render("f4:negative:expanded-step")).toThrow(/locale-en-cjk-leak/);
    } finally {
      h.dispose();
    }
  });

  it("validates initial loading (Skeleton before snapshot resolves), cli_missing, and offline degraded states", async () => {
    vi.useFakeTimers();
    let resolveSnap!: (v: unknown) => void;
    const pendingSnap = new Promise((r) => {
      resolveSnap = r;
    });
    const hLoad = mountPanel({
      requests: {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo/ratfish", displayName: "ratfish", branch: "main" }),
        "v1.snapshot": (p: unknown) => ((p as { cachedOnly?: boolean } | undefined)?.cachedOnly ? null : pendingSnap),
      },
      locale: "zh-CN",
      initialStorage: { panelTab: "timeline", listScope: "worktree", activeHost: "local" },
    });
    try {
      hLoad.setup();
      await vi.advanceTimersByTimeAsync(200);
      const loadingTree = hLoad.render("edge:loading-skeleton");
      expect(findNodes(loadingTree, (n) => n.type === "Skeleton").length).toBeGreaterThan(0);
      resolveSnap(scenarios["timeline_worktree"]!.requests!["v1.snapshot"]);
      await hLoad.flush();
      hLoad.render("edge:loaded-after-skeleton");
    } finally {
      hLoad.dispose();
      vi.useRealTimers();
    }

    const hMissing = mountScenario(scenarios["cli_missing"]!);
    try {
      hMissing.setup();
      await hMissing.flush();
      const missingTree = hMissing.render("edge:cli_missing");
      expect(collectText(missingTree)).toContain("BuildPC");
      expect(collectText(missingTree)).not.toContain("owlgate policy test --explain");
    } finally {
      hMissing.dispose();
    }

    const hOffline = mountScenario(scenarios["offline"]!);
    try {
      hOffline.setup();
      await hOffline.flush();
      const offlineTree = hOffline.render("edge:offline");
      expect(collectText(offlineTree)).toContain("Gcp");
      expect(collectText(offlineTree)).not.toContain("owlgate policy test --explain");
    } finally {
      hOffline.dispose();
    }
  });

  it("renders high-contrast accent active segmented tabs, accent current badge, and bordered neutral step chips", async () => {
    const lo = { locale: "zh-CN" as const };

    const hWt = mountScenario(scenarios["timeline_worktree"]!, { colorScheme: "light" });
    try {
      hWt.setup();
      await hWt.flush();
      const wtTree = hWt.render("contrast:timeline-worktree");
      const wtTab = mustFind(wtTree, (n) => n.type === "Button" && collectText(n) === m.scope_worktree({}, lo), "active worktree tab");
      const projTab = mustFind(wtTree, (n) => n.type === "Button" && collectText(n) === m.scope_project({}, lo), "inactive project tab");
      expect(wtTab.props["variant"]).toBe("solid");
      expect(wtTab.props["tone"]).toBe("accent");
      expect(projTab.props["variant"]).toBe("ghost");
      expect(projTab.props["tone"]).toBe("neutral");

      const delegateBtn = mustFind(wtTree, (n) => n.type === "Button" && collectText(n) === m.delegation_footer_btn({}, lo), "delegate drawer button");
      hWt.press(delegateBtn);
      await hWt.flush();
      const drawerTree = hWt.render("contrast:delegation-drawer");
      const globalLeaseBtn = mustFind(drawerTree, (n) => n.type === "Button" && collectText(n) === m.delegation_scope_global({}, lo), "global lease scope");
      const repoLeaseBtn = mustFind(drawerTree, (n) => n.type === "Button" && collectText(n) === m.delegation_scope_repo({}, lo), "repo lease scope");
      expect(repoLeaseBtn.props["variant"]).toBe("solid");
      expect(repoLeaseBtn.props["tone"]).toBe("accent");
      expect(globalLeaseBtn.props["variant"]).toBe("ghost");
      expect(globalLeaseBtn.props["tone"]).toBe("neutral");
    } finally {
      hWt.dispose();
    }

    const hProj = mountScenario(scenarios["timeline_project"]!, { colorScheme: "light" });
    try {
      hProj.setup();
      await hProj.flush();
      const projTree = hProj.render("contrast:timeline-project");
      const currentBadge = mustFind(projTree, (n) => n.type === "Badge" && collectText(n) === m.common_current({}, lo), "current worktree badge");
      expect(currentBadge.props["tone"]).toBe("accent");

      const neutralStepBoxes = findNodes(
        projTree,
        (n) => n.type === "Box" && n.props["background"] === "card" && n.props["border"] === true && /R3|R2|R1/.test(collectText(n)),
      );
      expect(neutralStepBoxes.length).toBeGreaterThanOrEqual(2);
      for (const box of neutralStepBoxes) {
        const innerText = findNodes(box, (n) => n.type === "Text")[0];
        expect(innerText?.props["tone"]).toBe("neutral");
      }
      const successStepBadges = findNodes(projTree, (n) => n.type === "Badge" && n.props["tone"] === "success");
      expect(successStepBadges).toHaveLength(0);
      const successStepTexts = findNodes(projTree, (n) => n.type === "Text" && n.props["tone"] === "success" && collectText(n).includes("R3"));
      expect(successStepTexts.length).toBeGreaterThanOrEqual(1);
      expect(findNodes(projTree, (n) => n.type === "List")).toHaveLength(1);
    } finally {
      hProj.dispose();
    }

    const hSet = mountScenario(scenarios["settings_policy"]!, { colorScheme: "dark" });
    try {
      hSet.setup();
      await hSet.flush();
      const setTree = hSet.render("contrast:settings-policy");
      const policyTab = mustFind(setTree, (n) => n.type === "Button" && collectText(n) === m.settings_tab_policy({}, lo), "active policy tab");
      const systemTab = mustFind(setTree, (n) => n.type === "Button" && collectText(n) === m.settings_tab_system({}, lo), "inactive system tab");
      expect(policyTab.props["variant"]).toBe("solid");
      expect(policyTab.props["tone"]).toBe("accent");
      expect(systemTab.props["variant"]).toBe("ghost");
      expect(systemTab.props["tone"]).toBe("neutral");

      const repoScopeBtn = mustFind(setTree, (n) => n.type === "Button" && collectText(n).startsWith("本仓库"), "active repo scope");
      const globalScopeBtn = mustFind(setTree, (n) => n.type === "Button" && collectText(n) === m.settings_global_default({}, lo), "inactive global scope");
      expect(repoScopeBtn.props["variant"]).toBe("solid");
      expect(repoScopeBtn.props["tone"]).toBe("accent");
      expect(globalScopeBtn.props["variant"]).toBe("ghost");
      expect(globalScopeBtn.props["tone"]).toBe("neutral");
    } finally {
      hSet.dispose();
    }
  });

  const SNAPSHOT_CLOCK_MS = new Date(2026, 11, 11, 12, 0, 0).getTime();

  async function renderPinnedSnapshotScenario(name: string): Promise<{ readonly tree: unknown; readonly serialized: string }> {
    vi.setSystemTime(SNAPSHOT_CLOCK_MS);
    const pinnedScenarios = loadPanelCheckScenarios({ nowMs: SNAPSHOT_CLOCK_MS });
    const scenario = pinnedScenarios[name]!;
    const locale = scenario.storage?.["panel.locale"] === "en" ? "en" : "zh-CN";
    const h = mountScenario(scenario, { colorScheme: "light" });
    try {
      h.setup();
      await h.flush();
      const tree = h.render(`snapshot:${name}`);
      assertDesignSystemInvariants(tree, `snapshot:${name}`, { locale });
      return { tree, serialized: serializePanelStructure(tree) };
    } finally {
      h.dispose();
    }
  }

  it("matches deterministic structural tree snapshots and keeps populated today KPIs across core scenarios (R-22)", async () => {
    const coreNames = [
      "timeline_worktree",
      "timeline_worktree_empty_en",
      "timeline_project",
      "timeline_host_en",
      "settings_policy",
      "settings_system_en",
    ] as const;

    vi.useFakeTimers();
    try {
      for (const name of coreNames) {
        const { tree, serialized } = await renderPinnedSnapshotScenario(name);
        expect(serialized).toMatchSnapshot(name);
        if (name === "timeline_project" || name === "timeline_host_en") {
          expect(collectText(tree)).toMatch(/\d+m\d+s/);
          expect(collectText(tree)).toMatch(/\d+\.\d+M tok/);
        }
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes worktree, project, and host snapshots and keeps populated daily totals when external clock is 00:05 and midday (F2)", async () => {
    const clocks = [
      { label: "00:05", ms: new Date(2026, 11, 11, 0, 5, 0).getTime() },
      { label: "12:00", ms: new Date(2026, 11, 11, 12, 0, 0).getTime() },
    ] as const;
    const snapshotsByClock: Record<string, Record<string, string>> = {};

    vi.useFakeTimers();
    try {
      for (const clock of clocks) {
        vi.setSystemTime(clock.ms);
        const liveScenarios = loadPanelCheckScenarios();
        for (const kpiScenario of ["timeline_project", "timeline_host_en"] as const) {
          const hLive = mountScenario(liveScenarios[kpiScenario]!, { colorScheme: "light" });
          try {
            hLive.setup();
            await hLive.flush();
            const liveTree = hLive.render(`f2:${clock.label}:${kpiScenario}`);
            expect(collectText(liveTree), `${clock.label} ${kpiScenario} duration`).toMatch(/\d+m\d+s/);
            expect(collectText(liveTree), `${clock.label} ${kpiScenario} tokens`).toMatch(/\d+\.\d+M tok/);
          } finally {
            hLive.dispose();
          }
        }

        snapshotsByClock[clock.label] = {};
        for (const name of ["timeline_worktree", "timeline_project", "timeline_host_en"] as const) {
          const { tree, serialized } = await renderPinnedSnapshotScenario(name);
          snapshotsByClock[clock.label]![name] = serialized;
          if (name === "timeline_project" || name === "timeline_host_en") {
            expect(collectText(tree)).toMatch(/\d+m\d+s/);
            expect(collectText(tree)).toMatch(/\d+\.\d+M tok/);
          }
        }
      }
      expect(snapshotsByClock["00:05"]).toEqual(snapshotsByClock["12:00"]);
      expect(snapshotsByClock["00:05"]!["timeline_worktree"]).toContain('"17分钟前"');
      expect(snapshotsByClock["00:05"]!["timeline_project"]).toContain('"8分钟前"');
      expect(snapshotsByClock["00:05"]!["timeline_host_en"]).toContain('"40m ago"');
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles 40%-expanded pseudolocalized long text without layout refusals or missing truncation", async () => {
    const expand40 = (s: string) => `[${s} ${"x".repeat(Math.max(8, Math.ceil(s.length * 0.4)))}]`;
    const baseSnap = scenarios["timeline_worktree_en"]!.requests!["v1.snapshot"] as V1PanelSnapshot;
    const expandedSnap: V1PanelSnapshot = {
      ...baseSnap,
      presence: "resting",
      hosts: baseSnap.hosts.map((host) => ({ ...host, label: expand40((host.hostId === "local" ? "Local" : host.label).repeat(6)) })),
      delegation: {
        ...(scenarios["delegation_active_en"]!.requests!["v1.snapshot"] as V1PanelSnapshot).delegation!,
        remainingLeaseMs: (999 * 60 + 59) * 60_000,
      },
      pipelines: (baseSnap.pipelines ?? []).map((p) => ({
        ...p,
        branch: expand40(p.branch ?? "feature/long-branch-name"),
        steps: p.steps.map((st) => ({
          ...st,
          model: expand40(st.model ?? "gpt-6.2-astra"),
          summary: st.summary ? expand40(st.summary) : st.summary,
        })),
      })),
    };
    const h = mountPanel({
      requests: {
        ...scenarios["timeline_worktree_en"]!.requests,
        "v1.snapshot": () => expandedSnap,
      },
      initialStorage: { "panel.locale": "en", panelTab: "timeline", listScope: "worktree", activeHost: "local" },
      locale: "en",
      colorScheme: "light",
    });
    try {
      h.setup();
      await h.flush();
      const tree = h.render("pseudoloc:timeline_worktree");
      assertDesignSystemInvariants(tree, "pseudoloc:timeline_worktree", { locale: "en" });
      const truncatedTexts = findNodes(tree, (n) => n.type === "Text" && n.props["truncate"] === true);
      expect(truncatedTexts.some((n) => collectText(n) === m.header_status_delegated_rem({ rem: "999h59m" }, { locale: "en" }))).toBe(true);
      expect(truncatedTexts.length).toBeGreaterThanOrEqual(4);
    } finally {
      h.dispose();
    }
  });

  it("renders copyable owlgate why recovery, opens policy settings from empty worktree, groups settled steps into one List, and makes zero render-time policyTest calls", async () => {
    const lo = { locale: "en" as const };
    const copied: string[] = [];
    const baseEmpty = scenarios["timeline_worktree_empty_en"]!;
    const hEmpty = mountScenario(baseEmpty, {
      requests: {
        "diagnostics.copy": (p: unknown) => {
          copied.push(String((p as { text?: string })?.text ?? ""));
          return { ok: true };
        },
      },
    });
    try {
      hEmpty.setup();
      await hEmpty.flush();
      const countBeforeRender = hEmpty.requestsSent.filter((r) => r.method === "v1.policyTest").length;
      expect(countBeforeRender).toBe(1);
      const emptyTree = hEmpty.render("w2:empty:pure-render");
      hEmpty.render("w2:empty:pure-render-repeat");
      expect(hEmpty.requestsSent.filter((r) => r.method === "v1.policyTest").length).toBe(countBeforeRender);

      expect(collectText(emptyTree)).toContain(m.timeline_empty_bounds({}, lo));
      const copyPreview = mustFind(emptyTree,
        (n) => n.type === "Button" && collectText(n) === m.common_copy({}, lo), "Copy policy preview");
      const beforeCopy = hEmpty.requestsSent.length;
      hEmpty.press(copyPreview);
      await hEmpty.flush();
      expect(copied).toEqual(["owlgate policy test --explain"]);
      expect(hEmpty.requestsSent.slice(beforeCopy).map((r) => r.method)).toEqual(["diagnostics.copy"]);
      const viewPolicyBtn = mustFind(
        emptyTree,
        (n) => n.type === "Button" && collectText(n) === m.timeline_empty_open_policy({}, lo),
        "View policy button in empty worktree",
      );
      hEmpty.press(viewPolicyBtn);
      await hEmpty.flush();
      const settingsTree = hEmpty.render("w2:empty:opened-policy");
      expect(collectText(settingsTree)).toContain(m.settings_title({}, lo));
    } finally {
      hEmpty.dispose();
    }

    const baseWt = scenarios["timeline_worktree_en"]!;
    const baseSnap = baseWt.requests!["v1.snapshot"] as V1PanelSnapshot;
    const settledBlockedSnap: V1PanelSnapshot = {
      ...baseSnap,
      hostId: "env:Gcp",
      pipelines: baseSnap.pipelines.map((p, idx) =>
        idx !== 0 ? p : { ...p, state: "blocked", steps: p.steps.slice(1) },
      ),
    };
    const hBlocked = mountScenario(baseWt, {
      storage: { activeHost: "env:Gcp" },
      requests: {
        "v1.workspaceHost": { hostId: "env:Gcp", workspaceId: "ws-b", repoRoot: "/repo", worktreePath: "/repo/ratfish", displayName: "ratfish", branch: "fix/panel-host-cache" },
        "v1.snapshot": settledBlockedSnap,
        "diagnostics.copy": (p: unknown) => {
          copied.push(String((p as { text?: string })?.text ?? ""));
          return { ok: true };
        },
      },
    });
    try {
      hBlocked.setup();
      await hBlocked.flush();
      const tree = hBlocked.render("w2:blocked:collapsed");
      expect(collectText(tree)).toContain(m.timeline_why_remote_label({ host: "Gcp" }, lo));
      expect(collectText(tree)).toContain("owlgate why rev-001");
      expect(findNodes(tree, (n) => n.type === "List")).toHaveLength(2);
      const copyWhyBtn = mustFind(
        tree,
        (n) => n.type === "Button" && collectText(n) === m.common_copy({}, lo),
        "Copy owlgate why button",
      );
      hBlocked.press(copyWhyBtn);
      await hBlocked.flush();
      expect(copied).toContain("owlgate why rev-001");
    } finally {
      hBlocked.dispose();
    }
  });

  it("keeps panel.tsx modular (<1200 LOC, Panel() <400 lines) and enforces W1 status/receipt separation, alert dedup, docked Save bar, Field.error, and single accent CTA (R-22)", async () => {
    const panelSource = readFileSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), "utf8");
    const panelLines = panelSource.split(/\r?\n/);
    expect(panelLines.length).toBeLessThan(1200);
    const panelFnStart = panelLines.findIndex((line) => line.includes("export default function Panel("));
    expect(panelFnStart).toBeGreaterThanOrEqual(0);
    expect(panelLines.length - panelFnStart).toBeLessThan(400);

    const countDangerNodes = (tree: unknown) =>
      findNodes(
        tree,
        (n) =>
          (n.type === "Badge" && n.props["tone"] === "danger") ||
          (n.type === "Callout" && n.props["tone"] === "danger") ||
          (n.type === "Button" && n.props["tone"] === "danger") ||
          (n.type === "Box" && n.props["background"] === "danger"),
      ).length;

    const countNonSegmentedAccentSolidButtons = (tree: unknown): number => {
      let count = 0;
      const walk = (node: unknown, insideSegmented: boolean): void => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
          for (const item of node) walk(item, insideSegmented);
          return;
        }
        const vn = node as VNode;
        if (typeof vn.type === "function") {
          walk((vn.type as (props: Record<string, unknown>) => unknown)(vn.props ?? {}), insideSegmented);
          return;
        }
        const isSegBox = vn.type === "Box" && vn.props["background"] === "muted" && typeof vn.props["columns"] === "number";
        const nextSeg = insideSegmented || isSegBox;
        if (!nextSeg && vn.type === "Button" && vn.props["variant"] === "solid" && vn.props["tone"] === "accent") {
          count += 1;
        }
        if (vn.props?.["children"] !== undefined) walk(vn.props["children"], nextSeg);
      };
      walk(tree, false);
      return count;
    };

    for (const [name, locale] of [["cli_missing", "zh-CN"], ["cli_missing_en", "en"]] as const) {
      const h = mountScenario(scenarios[name]!);
      try {
        h.setup();
        await h.flush();
        const tree = h.render(`w1:${name}`);
        const text = collectText(tree);
        const lo = { locale };
        expect(countDangerNodes(tree)).toBeLessThanOrEqual(1);
        expect(countNonSegmentedAccentSolidButtons(tree)).toBe(1);
        expect(text).toContain(m.header_status_disconnected({}, lo));
        expect(text).toContain(m.notice_cli_missing_title({ host: "BuildPC" }, lo));
        expect(text).not.toContain(m.system_footer_cli_missing({}, lo));
      } finally {
        h.dispose();
      }
    }

    for (const [name, locale] of [["offline", "zh-CN"], ["offline_en", "en"]] as const) {
      const h = mountScenario(scenarios[name]!);
      try {
        h.setup();
        await h.flush();
        const tree = h.render(`w1:${name}`);
        const text = collectText(tree);
        const lo = { locale };
        expect(countDangerNodes(tree)).toBeLessThanOrEqual(1);
        expect(countNonSegmentedAccentSolidButtons(tree)).toBeLessThanOrEqual(1);
        expect(text).toContain(m.common_retry({}, lo));
        mustFind(tree, (n) => n.type === "Select" && (n.props["options"] as { value: string; label: string }[])
          .some((o) => o.value === n.props["value"] && o.label.startsWith("Gcp")), "host select showing Gcp");
      } finally {
        h.dispose();
      }
    }

    for (const [name, locale] of [["error_no_snapshot", "zh-CN"], ["error_no_snapshot_en", "en"], ["policy_error", "zh-CN"], ["policy_error_en", "en"]] as const) {
      const h = mountScenario(scenarios[name]!);
      try {
        h.setup();
        await h.flush();
        const tree = h.render(`w1:${name}`);
        const lo = { locale };
        expect(countDangerNodes(tree)).toBeLessThanOrEqual(1);
        expect(countNonSegmentedAccentSolidButtons(tree)).toBe(1);
        const retryBtn = mustFind(tree, (n) => n.type === "Button" && collectText(n) === m.common_retry({}, lo), `retry button on ${name}`);
        const beforeCalls = h.requestsSent.filter((r) => r.method === "v1.snapshot").length;
        h.press(retryBtn);
        await h.flush();
        expect(h.requestsSent.filter((r) => r.method === "v1.snapshot").length).toBeGreaterThan(beforeCalls);
      } finally {
        h.dispose();
      }
    }

    for (const [name, locale] of [["settings_policy_dirty", "zh-CN"], ["settings_policy_dirty_en", "en"]] as const) {
      const h = mountScenario(scenarios[name]!);
      try {
        h.setup();
        await h.flush();
        const tree = h.render(`w1:${name}`) as VNode;
        const lo = { locale };
        const rootChildren = (tree.props["children"] as readonly VNode[]).filter(Boolean);
        const scrollPane = rootChildren.find((c) => c.type === "Box" && c.props["scroll"] === "y");
        const footerPane = rootChildren[rootChildren.length - 1];
        expect(scrollPane).toBeDefined();
        expect(findNodes(scrollPane, (n) => n.type === "Button" && collectText(n) === m.common_save({}, lo))).toHaveLength(0);
        expect(findNodes(footerPane, (n) => n.type === "Button" && collectText(n) === m.common_save({}, lo))).toHaveLength(1);
        expect(findNodes(footerPane, (n) => n.type === "Button" && collectText(n) === m.common_undo({}, lo))).toHaveLength(1);
        expect(countNonSegmentedAccentSolidButtons(tree)).toBe(1);
        const errFields = findNodes(scrollPane, (n) => n.type === "Field" && typeof n.props["error"] === "string" && (n.props["error"] as string).length > 0);
        expect(errFields.length).toBeGreaterThanOrEqual(1);
        const invalidInputs = findNodes(scrollPane, (n) => n.type === "Input" && n.props["invalid"] === true);
        expect(invalidInputs.length).toBeGreaterThanOrEqual(1);
      } finally {
        h.dispose();
      }
    }

    for (const [name] of [["lease_drawer"], ["lease_drawer_en"]] as const) {
      const h = mountScenario(scenarios[name]!);
      try {
        h.setup();
        await h.flush();
        const tree = h.render(`w1:${name}`);
        expect(countNonSegmentedAccentSolidButtons(tree)).toBe(1);
        expect(findNodes(tree, (n) => n.type === "Box" && n.props["columns"] === 4)).toHaveLength(1);
      } finally {
        h.dispose();
      }
    }

    const hCoexist = mountScenario(scenarios["policy_error_en"]!, {
      requests: { "diagnostics.copy": () => ({ ok: true }) },
    });
    try {
      hCoexist.setup();
      await hCoexist.flush();
      const beforeTree = hCoexist.render("w1:coexist:before");
      expect(findNodes(beforeTree, (n) => n.type === "Callout" && n.props["tone"] === "danger")).toHaveLength(1);
      const stepRow = mustFind(beforeTree, (n) => n.type === "ListItem" && collectText(n).includes("R2"), "blocked step");
      hCoexist.press(stepRow);
      await hCoexist.flush();
      const expandedTree = hCoexist.render("w1:coexist:expanded");
      const copyBtn = mustFind(expandedTree, (n) => n.type === "Button" && collectText(n) === m.common_copy({}, { locale: "en" }), "copy why button");
      hCoexist.press(copyBtn);
      await hCoexist.flush();
      const afterCopyTree = hCoexist.render("w1:coexist:after-copy");
      expect(findNodes(afterCopyTree, (n) => n.type === "Callout" && n.props["tone"] === "danger")).toHaveLength(1);
      expect(collectText(afterCopyTree)).toContain("Copied owlgate why rev-001");
      expect(findNodes(afterCopyTree, (n) => n.type === "Callout")).toHaveLength(1);
    } finally {
      hCoexist.dispose();
    }
  });

  it("satisfies fast-check property invariants for branch labels, totals, and step pills (R-22)", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 40 }).filter((s) => !s.includes("/") && s.trim().length > 0),
        fc.constantFrom("matrix7095", "feat", "fix", "chore", "user"),
        (leaf, prefix) => {
          const short = shortBranchLabel(`${prefix}/${leaf}`);
          expect(short).not.toContain("undefined");
          expect(short).not.toContain("NaN");
          const deduped = short && short.toLowerCase() === leaf.toLowerCase() ? "" : short;
          expect(deduped.toLowerCase()).not.toBe(leaf.toLowerCase());
        },
      ),
      { numRuns: 50 },
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5_000_000 }),
        fc.integer({ min: 0, max: 50_000_000 }),
        fc.integer({ min: 0, max: 50 }),
        fc.integer({ min: 0, max: 50 }),
        fc.constantFrom("zh-CN" as const, "en" as const),
        (durationMs, tokens, open, resolved, locale) => {
          const line = formatTotalsInline(
            { durationMs, tokens, findings: open + resolved, resolved, open, blockers: open + resolved, blockersResolved: resolved, blockersOpen: open, advisories: 0 },
            [],
            [],
            locale,
          );
          expect(line).not.toContain("undefined");
          expect(line).not.toContain("NaN");
          if (locale === "en") expect(line).not.toMatch(/[\u4e00-\u9fff]/);
        },
      ),
      { numRuns: 50 },
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 12 }),
        fc.constantFrom("running" as const, "block" as const, "pass" as const, "approve" as const, "revise" as const, "human" as const),
        fc.constantFrom("zh-CN" as const, "en" as const),
        (round, verdict, locale) => {
          const step: PipelineStepView = {
            key: `rev#${round}`, caseId: "rev", role: "reviewer", kind: "review", label: `R${round}`,
            round, agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai",
            startedAt: new Date().toISOString(), endedAt: null, durationMs: 1000, tokens: 1000,
            verdict, conclusion: verdict.toUpperCase(), summary: null,
            trigger: { kind: "push", ruleIndex: null, reason: "src/** changed", headSha: null },
            raised: [], resolved: [], sessionId: null, terminalHandle: null, sessionAlive: false,
          };
          const pill = formatCompactStepPill(step, locale);
          expect(pill.label.length).toBeGreaterThan(0);
          expect(pill.label).not.toContain("undefined");
          expect(pill.label).not.toContain("NaN");
          expect(pill.tone).not.toBe("accent");
          if (verdict === "block") expect(pill.tone).toBe("neutral");
          if (locale === "en") expect(pill.label).not.toMatch(/[\u4e00-\u9fff]/);
        },
      ),
      { numRuns: 50 },
    );
  });
});
