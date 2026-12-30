import { readFileSync } from "node:fs";

// README and docs-site images use the baseline scenarios at 2x with the presses that open each view.
// The introductory question has its own sample data in both themes. `pnpm run panel:update` redraws them.
// They are not compared in CI, so a release (which bumps the version they show) never fails the check.
const view = (out, scenario, press) => ({ out, scenario, acts: press ? [{ press }] : [] });
const step = (label) => ({ type: "ListItem", text: { re: `^●\\s*${label}` } });

// Views whose rows are full. CI draws them, in both languages, at 360 px as well.
export const NARROW_VIEWS = [
  "timeline_worktree", "timeline_worktree_empty", "timeline_project", "timeline_host", "timeline_owner",
  "delegation_active", "lease_drawer", "review_drawer", "settings_policy", "settings_system", "settings_system_ready", "settings_system_outdated", "settings_policy_dirty", "timeline_step_open", "settings_rubric_open",
];

export const README_VIEWS = [
  ...["light", "dark"].flatMap((theme) => ["en", "zh"].map((lang) => ({
    ...view(`docs/media/decision-${lang}-${theme}.png`, lang === "en" ? "timeline_owner_en" : "timeline_owner"),
    theme, sampleQuestion: true, clipHeight: 362,
  }))),
  view("docs/media/host.png", "timeline_host_en"),
  view("docs/media/host-zh.png", "timeline_host"),
  view("docs/media/attention.png", "timeline_host_en", { type: "Button", text: { re: "^Not passed" } }),
  view("docs/media/attention-zh.png", "timeline_host", { type: "Button", text: { re: "^未通过" } }),
  view("docs/media/plan.png", "timeline_worktree_en", step("Plan")),
  view("docs/media/plan-zh.png", "timeline_worktree", step("方案")),
  view("docs/media/fix.png", "timeline_worktree_en", step("Review R2")),
  view("docs/media/fix-zh.png", "timeline_worktree", step("审查 R2")),
  view("docs/media/lease.png", "lease_drawer_en", { type: "Button", text: "8h" }),
  view("docs/media/lease-zh.png", "lease_drawer", { type: "Button", text: "8 小时" }),
  view("docs/media/policy.png", "settings_policy_en"),
  view("docs/media/policy-zh.png", "settings_policy"),
];

// The showcase shows the current release and the demo model names that the README and the guides use.
const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
export const SHOWCASE_NAMES = {
  "claude-opus-5-5": "fable-5-2",
  "opus-5-5": "fable-5-2",
  "Claude Opus 5.5": "Fable 5.2",
  "gpt-6.2-astra": "gpt-6.3-astra",
  "GPT-6.2-Astra": "GPT-6.3-Astra",
  "v1.10.5": `v${version}`,
};
