---
"owlgate": patch
---

Fix OwlGate sidebar panel not showing running Oracle/Reviewer records promptly on paired remote hosts:

- **Worker -> panel agent activity signal**: emit debounced `v1.agentStatus.changed` from the plugin worker when `activeHost` is a paired remote host (without triggering background remote RPCs when the panel is hidden).
- **Visibility-gated throttled remote refresh**: visible panels on paired remote hosts coalesce `v1.agentStatus.changed` bursts (1.5s debounce, 6s minimum interval, with single deferred follow-up if a refresh is already in flight) and refresh silently so newly started `owlgate oracle plan` / `review` runs appear within seconds.
- **Adaptive visibility-aware polling**: poll visible paired hosts every 15s on the Timeline tab (so remote CLI runs still appear promptly even when Orca does not emit an agent status event for the remote terminal), step up to 8s (remote) / 5s (local) while any pipeline is `running`, and keep 60s idle polling on Settings tabs.
