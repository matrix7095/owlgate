---
"owlgate": patch
---

`owlgate guidance install` now has Codex trust OwlGate's hooks automatically, like Orca does: it asks `codex app-server` to trust exactly the hooks it just wrote, so no manual `/hooks` step is needed. On POSIX, the Codex hook is pinned to the absolute interpreter and entry of a user-level OwlGate install (Orca plugin, managed install, or global npm). Checkouts, project-local installs and Windows keep the manual `/hooks` flow. Status now requires the exact `trusted_hash`, and it shows a hook the user explicitly disabled in Codex as `disabled_by_user` instead of `needs_trust`.
