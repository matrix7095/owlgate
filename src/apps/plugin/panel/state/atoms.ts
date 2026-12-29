import { atom } from "orca";
import type { OrcaAgentQuotaSnapshot } from "../../../../ports/orca.js";
import type { GuidanceStatusPayload } from "../../../../kernel/guidance-types.js";
import type { ModelOptionView } from "../../hosts/types.js";
import type { LocalePreference } from "../../i18n/index.js";
import type { PolicySavePatch, PolicySummaryView, PolicyTestView } from "../../views/policy.js";
import type { HostOptionView, V1PanelSnapshot } from "../../views/snapshot.js";
import type { DelegationScriptDemoId } from "../delegation-demos.js";
import type { NoticeView } from "../format/status.js";
import type { LeaseTtlPresetId, PolicyLayer } from "../policy/delegation-draft.js";
import { type DraftState, EMPTY_DRAFT, GLOBAL_SCOPE, type RoleKey, type ScopedPolicyEntry } from "../policy/draft.js";
import type { RubricGroup } from "../policy/rubrics.js";
import type { TimelineScope } from "../timeline/scope.js";

/** What the panel knows. Only this file makes atoms. The names are where Orca stores a value, so they cannot change. */

export interface ActiveWorktreeView { readonly hostId: string; readonly workspaceId?: string | null; readonly path: string; readonly repoRoot?: string | null; readonly displayName: string; readonly branch?: string | null }
export interface PanelCheckSeed { readonly leaseDrawerOpen?: boolean; readonly reviewDrawerOpen?: boolean; /** Draws the versions open, as after a press of the owner. */ readonly versionOpen?: boolean; /** Draws this step open, as after a press. */ readonly stepOpen?: string; /** Draws the rubrics open, with the details of this one. */ readonly rubricOpen?: string; readonly draftPatch?: Partial<Pick<DraftState, "arbitrateAfter" | "maxRounds" | "rotateRounds" | "rotateTokens">> }
const storage = { persist: "storage" } as const, plugin = { persist: "plugin" } as const;

export const tabAtom = atom<string>("panelTab", "timeline", storage);
export const settingsTabAtom = atom<string>("settingsTab", "review", storage);
export const settingsScopeAtom = atom<string>("settingsScope", GLOBAL_SCOPE, storage);
export const followWorkspaceAtom = atom<boolean>("followWorkspace", true, storage);
export const localePrefAtom = atom<LocalePreference>("panel.locale", "auto", storage);
export const checkSeedAtom = atom<PanelCheckSeed | null>("panel.checkSeed", null, storage);
export const selectedHostAtom = atom<string>("activeHost", "local", storage);
export const timelineScopeAtom = atom<string>("listScope", "worktree", storage);
export const activeWorktreeAtom = atom<ActiveWorktreeView | null>("panel.activeWorktree", null, plugin);

/** Null until the first write. Then the stored snapshot is no longer needed. */
export const snapshotAtom = atom<{ readonly value: V1PanelSnapshot | null } | null>(null);
export const storedSnapshotAtom = atom<V1PanelSnapshot | null>("panel.snapshot", null, plugin);
/** A snapshot of another project of the host, shown until the right one arrives. */
export const overlaySnapshotAtom = atom<V1PanelSnapshot | null>(null);
export const previewAtom = atom<{ readonly id: number; readonly preview: V1PanelSnapshot } | null>(null);
export const loadingAtom = atom(false);
export const refreshingAtom = atom(false);
export const staleSnapshotAtom = atom(false);
export const liveSnapshotAtom = atom(false);
export const fetchErrorAtom = atom<string | null>(null);
export const selectedRepoAtom = atom("");
/** The editor can remain on its old target while the status bar follows Orca. */
export const followStateAtom = atom<"ready" | "paused" | "unresolved">("ready");
export const knownHostsAtom = atom<readonly HostOptionView[]>([{ hostId: "local", label: "Local", kind: "local", reachable: true, stale: false }]);
/** Changes when the time that is left has to be drawn again. */
export const clockAtom = atom(0);

export const attentionFilterAtom = atom<{ readonly host: string; readonly scope: TimelineScope } | null>(null);
export const returnScopeAtom = atom<TimelineScope | null>(null);
export const expandedStepAtom = atom<string | null>(null);
export const selectedWorktreeAtom = atom<string | null>(null);
export const emptyPreviewAtom = atom<{ readonly key: string; readonly preview: PolicyTestView | null }>({ key: "", preview: null });
export const jumpingStepAtom = atom<string | null>(null);
export const reviewingCaseAtom = atom<string | null>(null);

export interface PickerState { readonly open: { readonly role: RoleKey; readonly index: number } | null; readonly agent: string; readonly query: string }
export const CLOSED_PICKER: PickerState = { open: null, agent: "", query: "" };
export interface ScriptTestState { readonly testing: boolean; readonly script: string; readonly ok: boolean | null; readonly state?: "online" | "resting" | "default"; readonly reason?: string | null; readonly error?: string | null }
export const IDLE_SCRIPT_TEST: ScriptTestState = { testing: false, script: "", ok: null };
export interface RubricsView { readonly group: RubricGroup; readonly expandedId: string | null; readonly usageOpen: boolean; readonly helpOpen: boolean; readonly newOpen: boolean; readonly newSlug: string }
export const draftAtom = atom<DraftState>(EMPTY_DRAFT);
export const scopedPolicyAtom = atom<ScopedPolicyEntry | null>(null);
export const scopedLoadingAtom = atom(false);
/** A scope or a host that the owner chose while the draft was not saved. */
export const pendingScopeAtom = atom<string | null>(null);
export const pendingHostAtom = atom<string | null>(null);
/** A patch that lost against another change of the same file. */
export const conflictAtom = atom<{ readonly hostId: string; readonly scopeKey: string; readonly patch: PolicySavePatch } | null>(null);
export const pickerAtom = atom<PickerState>(CLOSED_PICKER);
export const scriptTestAtom = atom<ScriptTestState>(IDLE_SCRIPT_TEST);
export const scriptDemoAtom = atom<{ readonly isOpen: boolean; readonly id: DelegationScriptDemoId }>({ isOpen: false, id: "weekend" });
export const customTimezoneAtom = atom(false);
export const rubricsViewAtom = atom<{ readonly key: string; readonly view: RubricsView } | null>(null);

export interface ModelsState { readonly hostId: string | null; readonly loading: boolean; readonly models: readonly ModelOptionView[]; readonly fetchedAt: number | null; readonly warnings: readonly string[]; readonly error: string | null }
export interface QuotasState { readonly hostId: string | null; readonly loading: boolean; readonly fetchedAt: number | null; readonly agents: readonly OrcaAgentQuotaSnapshot[]; readonly installedAgents: readonly string[]; readonly error: string | null }
export interface DiagnosticsState { readonly hostId: string | null; readonly loading: boolean; readonly count: number; readonly warnCount: number; readonly reportText: string }
export interface GuidanceState { readonly issueKey?: string; readonly expanded?: boolean; readonly hostId: string | null; readonly loading: boolean; readonly status: GuidanceStatusPayload | null; readonly error: string | null }
export const NO_MODELS: ModelsState = { hostId: null, loading: false, models: [], fetchedAt: null, warnings: [], error: null };
export const NO_QUOTAS: QuotasState = { hostId: null, loading: false, fetchedAt: null, agents: [], installedAgents: [], error: null };
export const NO_DIAGNOSTICS: DiagnosticsState = { hostId: null, loading: false, count: 0, warnCount: 0, reportText: "" };
export const NO_GUIDANCE: GuidanceState = { hostId: null, loading: false, status: null, error: null };
export const modelsAtom = atom<ModelsState>(NO_MODELS);
export const quotasAtom = atom<QuotasState>(NO_QUOTAS);
export const diagnosticsAtom = atom<DiagnosticsState>(NO_DIAGNOSTICS);
export const guidanceAtom = atom<GuidanceState>(NO_GUIDANCE);

export const noticeAtom = atom<NoticeView | null>(null);
export const pendingActionAtom = atom<string | null>(null);
export const guidanceBusyAtom = atom<string | null>(null);
export const pingingAtom = atom(false);
export const checkingUpdateAtom = atom(false);
export const savesInFlightAtom = atom(0);
export const leaseDrawerAtom = atom<{ readonly isOpen: boolean; readonly preset: LeaseTtlPresetId; readonly scope: PolicyLayer }>({ isOpen: false, preset: "4h", scope: "repo" });
export const openTipAtom = atom<{ readonly badge: boolean; readonly autoUpdate: boolean; readonly guidance: boolean }>({ badge: false, autoUpdate: false, guidance: false });

export interface CachedSnapshot { readonly snapshot: V1PanelSnapshot; /** When the host itself answered. Null when that is not known. */ readonly liveAtMs: number | null }
export interface CachedPolicy { readonly policy: PolicySummaryView; readonly fetchedAtMs: number }
export type CachedModels = Omit<ModelsState, "hostId" | "loading">;
export interface CachedQuotas { readonly agents: readonly OrcaAgentQuotaSnapshot[]; readonly installedAgents: readonly string[]; readonly fetchedAt: number }
export const snapshotCacheAtom = atom<Record<string, CachedSnapshot>>({});
export const oldSnapshotCacheAtom = atom<Record<string, unknown>>("panel.hostCache", {}, plugin);
export const guidanceCacheAtom = atom<Record<string, { readonly status: GuidanceStatusPayload; readonly fetchedAtMs: number }>>("panel.guidanceCache", {}, plugin);
export const policyCacheAtom = atom<Record<string, CachedPolicy>>("panel.scopedPolicyCache", {}, plugin);
export const modelsCacheAtom = atom<Record<string, CachedModels>>("panel.modelsCache", {}, plugin);
export const quotasCacheAtom = atom<Record<string, CachedQuotas>>("panel.quotasCache", {}, plugin);
