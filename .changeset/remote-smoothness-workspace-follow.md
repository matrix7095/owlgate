---
"owlgate": minor
---

Improve paired remote host responsiveness and add an opt-in "跟随左侧工作区" (Follow Left Workspace) setting in Settings -> System:

- **Follow Left Workspace (`followWorkspace`, default off)**: When enabled, clicking a workspace in Orca's sidebar automatically switches to its owning host (`local` or `env:<name>`) and filters Reviewer/Oracle lists to the active worktree (cross-OS normalized), with a one-click `查看全部（N）` / `仅看当前` context bar, an empty-worktree `查看该主机全部（N）` action, Settings repo-scope sync with dirty-draft protection, and non-locking manual host dropdown switching.
- **Persistent `worktreeHostIndex:v1` lookup (`< 5 ms`)**: Indexes paired worktrees by `worktreeId`, globally unique `repoId` UUID (distinguishing colliding local vs remote paths and recognizing brand-new worktrees immediately), and unique normalized path, while guarding `local` snapshots against non-existent remote paths and removing cache-wiping `invalidatePairedEnvRepos()` on `workspace.changed`.
- **Async SWR + 600 ms auto-follow debounce + 45 s freshness TTL + visible keep-alive**: Switches hosts instantaneously from cache without flashing empty, coalesces rapid sidebar clicks to the final host, skips redundant `status` calls on same-host worktree switches or within 45 s TTL, and pauses 60 s background keep-alive when the panel is hidden.
- **Coalescing write queues & `written.hash` chaining**: Merges concurrent policy saves per `(host, scope, repo)` and chains `written.hash` to eliminate self-inflicted `POLICY_CONFLICT` errors, updates cached snapshots in-place from mutation responses (avoiding serial `status --all` refetches), adds optimistic updates with rollback and coalescing for `presence`/`pause` toggles, and offers a `用我的修改覆盖` recovery action on genuine external conflicts.
- **Underlying `orca_subprocess` fixes**: Replaces `mtimeMs:size` with a stable `environmentsConfigFingerprint()` (ignoring `lastUsedAt`/`updatedAt`), sends raw `\r` instead of `--enter` on reused terminals, and short-circuits repeated Host API `workspace.list` probes when Orca returns zero paired host workspaces.
