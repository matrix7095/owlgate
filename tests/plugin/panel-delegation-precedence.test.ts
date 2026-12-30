import { afterEach, describe, expect, it, vi } from "vitest";
import { m } from "../../src/apps/plugin/i18n/index.js";
import { resolveDelegationSaveNotice, resolveQuietWindowOverrideHint } from "../../src/apps/plugin/panel/policy/delegation-hints.js";
import { type DelegationDraftState } from "../../src/apps/plugin/panel/policy/delegation-draft.js";
import { testRemoteDelegationScript } from "../helpers/paired-host.js";
import type { DelegationSnapshotView, V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import type { PolicySavePatch, PolicySummaryView } from "../../src/apps/plugin/views/policy.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { resolveDelegationRoute } from "../../src/kernel/delegation.js";
import { assertDesignSystemInvariants } from "./helpers/orca-layout-validator.js";
import {
  collectText,
  findNodes,
  flushMicrotasks as flush,
  mountPanel as mountSharedPanel,
} from "./helpers/panel-harness.js";

const QUIET_WINDOW = { start: "20:00", end: "09:00", timezone: "Asia/Shanghai" } as const;
const INSIDE_WINDOW_MS = Date.parse("2026-12-15T12:07:00.000Z"); // 20:07 Asia/Shanghai
const OUTSIDE_WINDOW_MS = Date.parse("2026-12-15T06:00:00.000Z"); // 14:00 Asia/Shanghai
const SCRIPT_PATH = "~/.config/owlgate/probes/work-schedule.mjs";

const BASE_POLICY: PolicySummaryView = {
  source: "global",
  path: "/home/dev/.config/owlgate/policy.yaml",
  layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null },
  fieldSources: {
    "delegation.enabled": "global",
    "delegation.quiet_window": "global",
    "delegation.script": "global",
  },
  hashes: { global: "g-1", repo: null },
  crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
  delegation: {
    enabled: true,
    quiet_window: { start: "23:00", end: "09:00", timezone: "Asia/Shanghai" },
    script: SCRIPT_PATH,
    default_lease_ttl: "8h",
    allowed_paths: null,
  },
  oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "high" }],
  reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
  rules: [{ index: 0, when: "default", then: "review", title: "Default", actionLabel: "Review", actionTone: "success" }],
};

function makeKernelPolicy(enabled = true): OwlGatePolicy {
  return {
    version: 1,
    delegation: {
      enabled,
      quiet_window: { ...QUIET_WINDOW },
      script: SCRIPT_PATH,
    },
    roles: { oracle: [], reviewer: [] },
    rules: [{ default: true, then: { action: "review" } }],
  };
}

function makeDraft(overrides: Partial<DelegationDraftState> = {}): DelegationDraftState {
  return {
    enabled: true,
    quietWindowText: "20:00-09:00",
    timezone: "Asia/Shanghai",
    script: SCRIPT_PATH,
    ...overrides,
  };
}

function makeSnap(overrides: Partial<V1PanelSnapshot> = {}): V1PanelSnapshot {
  return {
    hostId: "local",
    hosts: [{ hostId: "local", label: "Local", kind: "local", reachable: true, stale: false }],
    repos: [{ path: "/repo", name: "owlgate", hasOverride: false }],
    repoRoot: "/repo",
    pluginVersion: "4.5.3",
    cliVersion: "4.5.3",
    cliMissing: false,
    cliUpdateAvailable: false,
    presence: "online",
    paused: false,
    pipelines: [],
    policy: BASE_POLICY,
    globalPolicy: BASE_POLICY,
    refreshedAt: "2026-12-15T12:07:00.000Z",
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Panel delegation precedence hints and contextual save notices", () => {
  it("aligns inline override hints and save notices directly with kernel resolveDelegationRoute outputs (P2 + P3)", () => {
    const activeLease = {
      leaseId: "lease-1",
      scopeType: "global" as const,
      repo: null,
      grantedAt: "2026-12-15T11:00:00.000Z",
      expiresAt: "2026-12-15T19:00:00.000Z",
    };
    const activeOverride = {
      scopeType: "global" as const,
      repo: null,
      createdAt: "2026-12-15T12:00:00.000Z",
      expiresAt: "2026-12-15T18:00:00.000Z",
    };
    const savePatches: readonly PolicySavePatch[] = [{ delegation: { quiet_window: { ...QUIET_WINDOW } } }];

    const cases = [
      {
        name: "script_online inside quiet window",
        nowMs: INSIDE_WINDOW_MS,
        routeRes: resolveDelegationRoute({
          policy: makeKernelPolicy(true),
          nowMs: INSIDE_WINDOW_MS,
          scriptProbe: { ok: true, state: "online", reason: "2026-12-15 20:07 work hours" },
        }),
        scriptProbe: { ok: true, state: "online" as const, reason: "2026-12-15 20:07 work hours" },
        expectedHintTone: "warning" as const,
        expectedHintText: m.delegation_qw_hint_script_online_conflict({}, { locale: "zh-CN" }),
        expectedSaveTone: "warning" as const,
        expectedSaveText: m.notice_saved_quiet_window_overridden_script({}, { locale: "zh-CN" }),
      },
      {
        name: "script_online outside quiet window",
        nowMs: OUTSIDE_WINDOW_MS,
        routeRes: resolveDelegationRoute({
          policy: makeKernelPolicy(true),
          nowMs: OUTSIDE_WINDOW_MS,
          scriptProbe: { ok: true, state: "online", reason: "workday" },
        }),
        scriptProbe: { ok: true, state: "online" as const, reason: "workday" },
        expectedHintTone: "neutral" as const,
        expectedHintText: m.delegation_qw_hint_script_online({}, { locale: "zh-CN" }),
        expectedSaveTone: "success" as const,
        expectedSaveText: "ok",
      },
      {
        name: "script_resting inside quiet window",
        nowMs: INSIDE_WINDOW_MS,
        routeRes: resolveDelegationRoute({
          policy: makeKernelPolicy(true),
          nowMs: INSIDE_WINDOW_MS,
          scriptProbe: { ok: true, state: "resting", reason: "holiday" },
        }),
        scriptProbe: { ok: true, state: "resting" as const, reason: "holiday" },
        expectedHintTone: "neutral" as const,
        expectedHintText: m.delegation_qw_hint_script_resting({}, { locale: "zh-CN" }),
        expectedSaveTone: "success" as const,
        expectedSaveText: "ok",
      },
      {
        name: "online_override inside quiet window",
        nowMs: INSIDE_WINDOW_MS,
        routeRes: resolveDelegationRoute({
          policy: makeKernelPolicy(true),
          nowMs: INSIDE_WINDOW_MS,
          onlineOverride: activeOverride,
        }),
        scriptProbe: null,
        expectedHintTone: "warning" as const,
        expectedHintText: m.delegation_qw_hint_online_override_active({}, { locale: "zh-CN" }),
        expectedSaveTone: "warning" as const,
        expectedSaveText: m.notice_saved_quiet_window_overridden_online({}, { locale: "zh-CN" }),
      },
      {
        name: "active lease inside quiet window",
        nowMs: INSIDE_WINDOW_MS,
        routeRes: resolveDelegationRoute({
          policy: makeKernelPolicy(true),
          nowMs: INSIDE_WINDOW_MS,
          activeLease,
        }),
        scriptProbe: null,
        expectedHintTone: "neutral" as const,
        expectedHintText: m.delegation_qw_hint_lease({}, { locale: "zh-CN" }),
        expectedSaveTone: "success" as const,
        expectedSaveText: "ok",
      },
      {
        name: "paused inside quiet window",
        nowMs: INSIDE_WINDOW_MS,
        routeRes: resolveDelegationRoute({
          policy: makeKernelPolicy(true),
          nowMs: INSIDE_WINDOW_MS,
          paused: true,
        }),
        scriptProbe: null,
        expectedHintTone: "warning" as const,
        expectedHintText: m.delegation_qw_hint_paused({}, { locale: "zh-CN" }),
        expectedSaveTone: "warning" as const,
        expectedSaveText: m.notice_saved_quiet_window_paused({}, { locale: "zh-CN" }),
      },
      {
        name: "disabled_in_repo inside quiet window",
        nowMs: INSIDE_WINDOW_MS,
        routeRes: resolveDelegationRoute({
          policy: makeKernelPolicy(false),
          nowMs: INSIDE_WINDOW_MS,
        }),
        scriptProbe: null,
        expectedHintTone: "warning" as const,
        expectedHintText: m.delegation_qw_hint_disabled_in_repo({}, { locale: "zh-CN" }),
        expectedSaveTone: "warning" as const,
        expectedSaveText: m.notice_saved_quiet_window_repo_disabled({}, { locale: "zh-CN" }),
      },
      {
        name: "script returns default -> defers to quiet_window (no override hint)",
        nowMs: INSIDE_WINDOW_MS,
        routeRes: resolveDelegationRoute({
          policy: makeKernelPolicy(true),
          nowMs: INSIDE_WINDOW_MS,
          scriptProbe: { ok: true, state: "default", reason: "regular weekday" },
        }),
        scriptProbe: { ok: true, state: "default" as const, reason: "regular weekday" },
        expectedHintTone: null,
        expectedHintText: null,
        expectedSaveTone: "success" as const,
        expectedSaveText: "ok",
      },
    ];

    for (const tc of cases) {
      const snapDelegation: DelegationSnapshotView = {
        presence: tc.routeRes.presence,
        route: tc.routeRes.route,
        reason: tc.routeRes.reason,
        ...(tc.routeRes.reasonCode ? { reasonCode: tc.routeRes.reasonCode } : {}),
        ...(tc.routeRes.reasonParams ? { reasonParams: tc.routeRes.reasonParams } : {}),
        ...(tc.routeRes.onlineOverrideUntil ? { onlineOverrideUntil: tc.routeRes.onlineOverrideUntil } : {}),
        enabled: tc.routeRes.reasonCode !== "disabled_in_repo",
        activeLease: tc.routeRes.activeLease,
        quietWindow: { ...QUIET_WINDOW },
        script: SCRIPT_PATH,
        scriptProbe: tc.scriptProbe,
      };
      const hint = resolveQuietWindowOverrideHint({
        draft: makeDraft(),
        snapDelegation,
        savedScript: SCRIPT_PATH,
        paused: tc.routeRes.route === "paused",
        nowMs: tc.nowMs,
        locale: "zh-CN",
      });
      if (tc.expectedHintTone === null) {
        expect(hint, tc.name).toBeNull();
      } else {
        expect(hint, tc.name).toEqual({ tone: tc.expectedHintTone, text: tc.expectedHintText });
      }

      const notice = resolveDelegationSaveNotice({
        confirmedPatches: savePatches,
        snapshot: {
          paused: tc.routeRes.route === "paused",
          dataStale: false,
          cliMissing: false,
          refreshedAt: new Date(tc.nowMs).toISOString(),
          delegation: snapDelegation,
        },
        fallbackMessage: "ok",
        nowMs: tc.nowMs,
        locale: "zh-CN",
      });
      expect(notice, tc.name).toEqual({ tone: tc.expectedSaveTone, text: tc.expectedSaveText });
    }
  });

  it("hides stale script override hint when user clears script or quiet window in draft", () => {
    const snapDelegation: DelegationSnapshotView = {
      presence: "online",
      route: "script_online",
      reasonCode: "script_online",
      enabled: true,
      quietWindow: { ...QUIET_WINDOW },
      script: SCRIPT_PATH,
      scriptProbe: { ok: true, state: "online", reason: "busy" },
    };
    expect(resolveQuietWindowOverrideHint({
      draft: makeDraft({ script: "" }),
      snapDelegation,
      savedScript: SCRIPT_PATH,
      nowMs: INSIDE_WINDOW_MS,
      locale: "en",
    })).toBeNull();
    expect(resolveQuietWindowOverrideHint({
      draft: makeDraft({ quietWindowText: "" }),
      snapDelegation,
      savedScript: SCRIPT_PATH,
      nowMs: INSIDE_WINDOW_MS,
      locale: "en",
    })).toBeNull();
  });

  it("renders inline warning hint, forwards draft quietWindow in testScript, clears stale test state on window edit, and shows warning save Callout (zh-CN & en, dark & light)", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: INSIDE_WINDOW_MS });

    for (const locale of ["zh-CN", "en"] as const) {
      for (const colorScheme of ["dark", "light"] as const) {
        const lo = { locale };
        const initialSnap = makeSnap({
          delegation: {
            presence: "online",
            route: "script_online",
            reasonCode: "script_online",
            enabled: true,
            quietWindow: { start: "23:00", end: "09:00", timezone: "Asia/Shanghai" },
            script: SCRIPT_PATH,
            scriptProbe: { ok: true, state: "online", reason: "2026-12-15 20:07 online" },
          },
        });
        const savedPolicy: PolicySummaryView = {
          ...BASE_POLICY,
          hashes: { global: "g-2", repo: null },
          delegation: {
            ...BASE_POLICY.delegation!,
            quiet_window: { ...QUIET_WINDOW },
          },
        };
        const savedSnap = makeSnap({
          policy: savedPolicy,
          globalPolicy: savedPolicy,
          delegation: {
            presence: "online",
            route: "script_online",
            reasonCode: "script_online",
            enabled: true,
            quietWindow: { ...QUIET_WINDOW },
            script: SCRIPT_PATH,
            scriptProbe: { ok: true, state: "online", reason: "2026-12-15 20:07 still online" },
          },
        });

        const testPayloads: unknown[] = [];
        const h = mountSharedPanel({
          locale,
          colorScheme,
          initialStorage: {
            "panel.locale": locale,
            panelTab: "settings",
            settingsTab: "review",
            settingsScope: "__global__",
            activeHost: "local",
          },
          requests: {
            "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate" }),
            "v1.snapshot": () => initialSnap,
            "v1.config.show": () => ({ ok: true, scope: "global", policy: BASE_POLICY }),
            "v1.delegation.testScript": (req: unknown) => {
              testPayloads.push(req);
              return { ok: true, script: SCRIPT_PATH, state: "online", reason: "tested 20:07" };
            },
            "v1.config.save": () => ({
              ok: true,
              message: m.worker_config_saved_global({}, lo),
              policy: savedPolicy,
              snapshot: savedSnap,
            }),
          },
        });

        try {
          h.setup();
          await flush();
          let tree = h.render(`precedence:${locale}:${colorScheme}:init`);
          assertDesignSystemInvariants(tree, `precedence:${locale}:${colorScheme}:init`, { locale });

          const delTitle = m.delegation_section_title({}, lo);
          let delCol = findNodes(tree, (n) => n.type === "Collapsible" && n.props["title"] === delTitle)[0]!;
          expect(collectText(delCol)).toContain(m.delegation_qw_hint_script_online({}, lo));

          // Run Test first, then edit quiet window to 20:00-09:00 -> stale test output must clear and hint escalates to warning.
          const testBtn = findNodes(delCol, (n) => n.type === "Button" && collectText(n) === m.common_test({}, lo))[0]!;
          h.press(testBtn);
          await flush();
          expect(testPayloads[0]).toMatchObject({
            script: SCRIPT_PATH,
            timezone: "Asia/Shanghai",
            quietWindow: { start: "23:00", end: "09:00", timezone: "Asia/Shanghai" },
          });

          tree = h.render(`precedence:${locale}:${colorScheme}:tested`);
          delCol = findNodes(tree, (n) => n.type === "Collapsible" && n.props["title"] === delTitle)[0]!;
          expect(collectText(delCol)).toContain("tested 20:07");

          const qwInput = findNodes(delCol, (n) => n.type === "Input" && n.props["label"] === m.delegation_quiet_window_label({}, lo))[0]!;
          h.change(qwInput, "20:00-09:00");
          tree = h.render(`precedence:${locale}:${colorScheme}:edited`);
          assertDesignSystemInvariants(tree, `precedence:${locale}:${colorScheme}:edited`, { locale });
          delCol = findNodes(tree, (n) => n.type === "Collapsible" && n.props["title"] === delTitle)[0]!;
          expect(collectText(delCol)).not.toContain("tested 20:07");
          expect(collectText(delCol)).toContain(m.delegation_qw_hint_script_online_conflict({}, lo));

          // Re-run Test with edited draft -> forwards draft quietWindow 20:00-09:00.
          const testBtn2 = findNodes(delCol, (n) => n.type === "Button" && collectText(n) === m.common_test({}, lo))[0]!;
          h.press(testBtn2);
          await flush();
          expect(testPayloads[1]).toMatchObject({
            quietWindow: { start: "20:00", end: "09:00", timezone: "Asia/Shanghai" },
          });

          // Save -> warning Callout notice explains script override instead of plain success bar.
          tree = h.render(`precedence:${locale}:${colorScheme}:before-save`);
          const saveBtn = findNodes(tree, (n) => n.type === "Button" && collectText(n) === m.common_save({}, lo))[0]!;
          h.press(saveBtn);
          await flush();
          tree = h.render(`precedence:${locale}:${colorScheme}:saved`);
          assertDesignSystemInvariants(tree, `precedence:${locale}:${colorScheme}:saved`, { locale });
          const warningCallout = findNodes(
            tree,
            (n) => n.type === "Callout" && n.props["tone"] === "warning" && collectText(n).includes(m.notice_saved_quiet_window_overridden_script({}, lo)),
          );
          expect(warningCallout.length).toBe(1);
        } finally {
          h.dispose();
        }
      }
    }
  });

  it("forwards the draft window and requires confirmation that a paired script test was global", async () => {
    const calls: string[][] = [];
    let data: Record<string, unknown> = { ok: true, scope: "global", state: "default" };
    const ops = {
      locale: "en" as const,
      runRemote: async (_env: string, args: readonly string[]) => {
        calls.push([...args]);
        return {
          ok: true,
          output: { schema_version: 1 as const, protocol_version: 1 as const, ok: true, command: "presence", data },
        };
      },
    };
    await testRemoteDelegationScript("Mini", SCRIPT_PATH, ops, "Asia/Shanghai");
    await testRemoteDelegationScript("Mini", SCRIPT_PATH, ops, "Asia/Shanghai", { start: "20:00", end: "09:00", timezone: "Asia/Shanghai" });
    await testRemoteDelegationScript("Mini", SCRIPT_PATH, ops, "Asia/Shanghai", null);

    const globalTest = ["presence", "test-script", "--global", "--script", SCRIPT_PATH, "--timezone", "Asia/Shanghai"];
    expect(calls[0]).toEqual(globalTest);
    expect(calls[1]).toEqual([...globalTest, "--quiet-window", "20:00-09:00"]);
    expect(calls[2]).toEqual([...globalTest, "--quiet-window", "none"]);

    // Older CLIs can ignore --global and return a successful repository-specific result.
    data = { ok: true, state: "resting", reason: "paper/lantern" };
    expect(await testRemoteDelegationScript("Mini", SCRIPT_PATH, ops)).toEqual({
      ok: false, error: m.notice_cli_outdated_title({ host: "Mini" }, { locale: "en" }),
    });
    expect(calls).toHaveLength(4);
  });
});
