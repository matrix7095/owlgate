---
"owlgate": patch
---

Cockpit panel refresh: host switching reuses cached host/CLI data instead of a forced full resync; the host picker is a dropdown; footer with plugin and CLI versions stays pinned at the bottom; diagnostics log starts collapsed; settings put agent, model and effort on one line per candidate.

Run records now show status, branch, model, review token usage, duration and blocking findings. Review workers record agent, model, tokens and duration on every `settled` event, and `config show` returns them per run. From Orca (`agents.list`, `agent.listSessions`, new `history:read` capability) the panel shows the coding agent behind active runs (with a working jump to its terminal) and the coding sessions' token usage per run. "Open in editor" now only appears when the selected workspace is the run's repo, and no longer refuses when several worktrees of the same repo are open.
