---
"owlgate": patch
---

Adopt shipped Orca Host API 1.10 / Manifest v2 capabilities in the OwlGate plugin without requiring new manifest permissions or raising `engines.orca`:

- **Live status bar state**: keep the `owlgate` status bar item synchronized via guarded, deduplicated `statusBar.update` calls using design-system semantic tones (`未连接`/`需人工` danger, `已离线`/`已暂停` warning, `进行中`/`托管中`/idle neutral).
- **Clickable finding file links**: add `v1.openFile` backed by guarded `editor.open({ workspaceId, path })` (strict 2-field payload, worktree traversal validation, optional `workspace.open` when unfocused) and render finding `file:line` labels in the Timeline detail view as clickable ghost accent buttons.
- **Structured event subscriptions**: subscribe to `workspace.created` and `workspace.removed` to invalidate Host API workspace caches and coalesce workspace index refreshes; parse structured `agent.status.changed` payloads to filter cross-host noise, forward metadata on paired hosts, and maintain a host-scoped `liveTerminalBySessionId` fallback for `v1.jump`.
- **Host API 1.10 typing & guards**: sync `src/apps/plugin/orca-types.d.ts` with Host API 1.10 / Declarative UI Catalog 4, unify `hasHostMethod` checks, and gate `agents.list({ workspaceId })` on Host API `>= 1.10`.
