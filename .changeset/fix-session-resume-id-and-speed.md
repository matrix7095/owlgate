---
"owlgate": patch
---

Fix slow session resume and invalid session ID errors when clicking "恢复会话 · 会重启 agent" on paired remote hosts:

- **Provider-native session ID resolution**: stop persisting Orca's internal `orcaSessionId` into `rounds.session_id`, resolve the real provider session ID (Claude JSONL, Codex rollout, Antigravity transcript) via dispatch-needle-verified transcript matching on round completion and in `owlgate status`, and inherit session IDs across reused terminals without double-counting tokens.
- **Fast paired-host jump path**: reuse cached paired-host entries and active `workspaceId` hints in `v1.jump` instead of spawning `orca host list` / `orca environment list` CLI subprocesses on every click (while preserving cold-cache `ssh:` vs `runtime:` host isolation), skip dead-handle `terminal switch` on explicit closed-session CLI fallback, and support `antigravity` / `opencode` resume commands.
- **Immediate UI feedback & duplicate-click guard**: show a disabled `正在恢复…` / `正在打开…` state with a `Spinner` while `v1.jump` is in flight to prevent accidental repeated clicks.
