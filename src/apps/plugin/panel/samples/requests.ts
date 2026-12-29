import type { ModelOptionView } from "../../hosts/types.js";
import type { V1PanelSnapshot } from "../../views/snapshot.js";
import { AGENT_LABELS } from "../../views/guidance.js";
import { REPO_OVERRIDE_POLICY } from "./snapshot.js";

/** What the sample host answers to each request of the panel. */
const mkModel = (agent: string, model: string, family: string, label: string, efforts: readonly ("low" | "medium" | "high" | "xhigh")[]): ModelOptionView =>
  ({ id: `${agent}/${model}`, agent, model, family, label, efforts });
const SAMPLE_MODELS: readonly ModelOptionView[] = [
  mkModel("claude", "claude-opus-5-5", "claude", "Claude Opus 5.5", ["low", "medium", "high", "xhigh"]),
  mkModel("codex", "gpt-6.2-astra", "openai", "GPT-6.2-Astra", ["low", "medium", "high", "xhigh"]),
  mkModel("antigravity", "gemini-3.5-pro", "gemini", "Gemini 3.5 Pro", ["low", "medium", "high"]),
  mkModel("opencode", "deepseek-r1", "deepseek", "DeepSeek R1", ["high"]),
  mkModel("pi", "magpie/codex/gpt-6.2-astra", "openai", "GPT-6.2 Astra", ["low", "medium", "high", "xhigh"]),
];
const mkAgent = (id: string, name: string, state: string, reason: string, actionHint: string | null, cfg?: { path: string; trusted: boolean | null }, hintCode?: string | null, skill = "ready") => ({
  id, name, supported: true, state, reason, reasonCode: state, actionHint, ...(hintCode !== undefined ? { actionHintCode: hintCode } : {}),
  configPaths: cfg ? [{ path: cfg.path, exists: true, installed: true, validJson: true, trusted: cfg.trusted }] : [],
  skill: { state: skill, path: "/home/dev/.agents/skills/owlgate" },
});
export const READY_AGENTS = Object.entries(AGENT_LABELS).map(([id, name]) => mkAgent(id, name, "active", "", null, undefined, null, "external"));
const SAMPLE_GUIDANCE_AGENTS = [
  mkAgent("claude", "Claude", "active", "已生效", null, { path: "/home/dev/.claude/settings.json", trusted: null }, null, "external"),
  mkAgent("codex", "Codex", "needs_trust", "钩子已写入，等待 Codex 信任确认", "请在 Codex 会话中运行 /hooks 启用 owlgate 钩子。", { path: "/home/dev/.codex/hooks.json", trusted: false }, "needs_trust"),
  mkAgent("opencode", "OpenCode", "not_installed", "未安装", null, undefined, "install", "missing"),
  mkAgent("pi", "Pi", "active", "已生效", null, { path: "/home/dev/.pi/agent/extensions/owlgate-guidance.js", trusted: null }, null, "missing"),
];

export const baseRequests = (snap: V1PanelSnapshot, en = false, extra: Record<string, unknown> = {}) => {
  const act = (message: string, withPol = false) => ({ ok: true, message, ...(withPol ? { policy: snap.policy } : {}), snapshot: snap });
  return {
    "v1.workspaceHost": { hostId: snap.hostId, workspaceId: "repo-1::/repo/ratfish", repoRoot: "/repo", worktreePath: "/repo/ratfish", displayName: "ratfish", branch: "fix/panel-host-cache" },
    "v1.snapshot": snap,
    "v1.models.list": { ok: true, hostId: snap.hostId, models: SAMPLE_MODELS },
    "v1.quotas.list": {
      ok: true, hostId: snap.hostId,
      agents: [
        { agent: "claude", status: "ok", session: { remainingPct: 96, usedPercent: 4, windowMinutes: 300 }, weekly: { remainingPct: 13, usedPercent: 87, windowMinutes: 10080 } },
        { agent: "codex", status: "ok", session: null, weekly: { remainingPct: 100, usedPercent: 0, windowMinutes: 10080 } },
        {
          agent: "antigravity", status: "ok",
          pools: [
            { poolId: "gemini", label: "Gemini", session: { remainingPct: 97, usedPercent: 3, windowMinutes: 300 }, weekly: { remainingPct: 53, usedPercent: 47, windowMinutes: 10080 } },
            { poolId: "3p", label: "Claude/GPT", session: { remainingPct: 100, usedPercent: 0, windowMinutes: 300 }, weekly: { remainingPct: 100, usedPercent: 0, windowMinutes: 10080 } },
          ],
        },
        { agent: "opencode", status: "unavailable" },
      ],
    },
    "v1.config.show": { ok: true, scope: "repo", policy: REPO_OVERRIDE_POLICY },
    "v1.config.save": act(en ? "Policy saved" : "策略配置已保存", true),
    "v1.config.unset": act(en ? "Restored global inheritance" : "已恢复继承全局设置", true),
    "v1.config.promote": act(en ? "Promoted to global default" : "已设为全局默认并清理仓库覆盖", true),
    "v1.ping": { ok: true, roundTripMs: 42 },
    "v2.delegation.grantLease": act(en ? "Delegation started" : "已开始托管"),
    "v1.delegation.revokeLease": act(en ? "Delegation ended" : "已结束托管"),
    "v1.delegation.testScript": { ok: true, script: "~/.config/owlgate/probes/holiday-cn.mjs", state: "default", reason: "normal workday", durationMs: 28 },
    "v1.delegation.reviewDecision": act(en ? "Decision accepted" : "已确认采纳该决策"),
    "v1.pause.set": act(en ? "Dispatch state updated" : "已更新派发状态"),
    "v1.worktreeBadge.set": act(en ? "Worktree badge updated" : "已更新工作区状态图标"),
    "v1.installCli": act(en ? "CLI updated" : "CLI 已更新"),
    "v1.cliAutoUpdate.set": act(en ? "CLI auto-update updated" : "已更新自动更新 CLI 开关"),
    "v1.updatePlugin": { ok: true, status: "updated", pluginKey: "owlgate", command: "orca plugin update owlgate", message: en ? "Plugin update finished; reloading OwlGate…" : "插件更新完成，正在重载 OwlGate…" },
    "v1.checkUpdate": { ...act(en ? "Already up to date" : "当前已是最新版本"), latestVersion: snap.pluginVersion, currentVersion: snap.cliVersion, updateAvailable: snap.cliUpdateAvailable },
    "diagnostics.list": {
      entries: [
        { at: "2026-12-08T02:29:10.000Z", level: "info", source: "worker", event: "v1.snapshot", hostId: snap.hostId, durationMs: 42, detail: "pipelines=3" },
        { at: "2026-12-08T02:29:11.000Z", level: "warn", source: "worker", event: "v1.models.list", hostId: snap.hostId, durationMs: 185, detail: "warnings=1" },
      ],
      reportText: "=== OwlGate Diagnostics ===\n",
    },
    "diagnostics.copy": { ok: true },
    "diagnostics.export": { ok: true, path: "/home/dev/.local/state/owlgate/logs/owlgate-diag.log" },
    "diagnostics.clear": { ok: true },
    "v1.jump": { ok: true, mode: "focused" },
    "v1.openFile": { ok: true },
    "v1.setLocale": { ok: true },
    "v1.guidance.status": { ok: true, hostId: snap.hostId, status: { enabled: true, agents: SAMPLE_GUIDANCE_AGENTS } },
    "v1.guidance.action": { ok: true, hostId: snap.hostId, message: en ? "Agent setup updated" : "已更新 Agent 接入", status: { enabled: true, agents: SAMPLE_GUIDANCE_AGENTS } },
    "v1.policyTest": { ok: true, action: "review", ruleIndex: 2, reason: en ? "src/** changed" : "src/** 有改动", agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai", crossFamily: true },
    ...extra,
  };
};
