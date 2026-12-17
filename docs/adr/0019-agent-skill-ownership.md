# ADR-0019: Ship the operator skill with the CLI and own only our copies

## Context

Agents need `skills/owlgate` to set up a project, but neither npm nor the plugin installed it, and copied skills went stale without notice. `npx skills` and Magpie already install skills. Both need a separate tool and a download, and neither can run from the panel or on a paired host without one. The plugin promises not to download executable code at runtime.

## Decision

The CLI bundle embeds the skill. `owlgate guidance install` and the Agent Setup card install it together with the reminder hooks. There are three targets: each Claude config directory, the shared `~/.agents/skills` for Codex, OpenCode and Pi, and `~/.gemini/config/skills` for Antigravity.

Each copy carries `.owlgate-managed.json` with the CLI version and file hashes. A copy whose hashes match is ours. A symlink, a copy without a valid manifest or an edited copy is `external`: OwlGate reports it and never changes it. An external copy counts as ready. A broken symlink also belongs to another tool and is kept.

A write builds a sibling directory and swaps it in by rename. If the swap fails, the previous copy is restored, unless another session already finished the same refresh; then the backup is dropped.

The `session_start` hook refreshes a managed copy when the CLI is the same version or newer. It never installs a missing skill and never runs in a gate worker. Pausing reminders does not pause this refresh. Uninstall keeps the shared copy while another agent with OwlGate hooks uses it.

`data.agents[].skill` (`state`, `path`) is an additive optional field. The hook `state` keeps its meaning, so older CLIs and panels stay compatible.

Installing hooks for a new agent still turns reminders on. Repairing a skill alone leaves a paused switch off.

## Consequences

OwlGate maintains three skill locations. OwlGate does not detect drift in external copies. A user who prefers another skill manager installs with it first, or removes OwlGate's copy.
