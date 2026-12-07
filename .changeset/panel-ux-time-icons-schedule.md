---
"owlgate": minor
---

Improve Orca cockpit panel usability, model icons, execution record readability, and cross-timezone scheduled autopilot:

- Render all panel timestamps in the viewing machine's local timezone with second-level precision (`MM-DD HH:mm:ss`, plus `YYYY-MM-DD HH:mm:ss (UTC±H)` in verdict details).
- Resolve primary repository names instead of linked worktree folder names when `origin` is absent, and surface decision outcome, blocking count, repository, and branch in execution record titles.
- Bundle MIT-licensed official provider/agent SVG icons (`assets/icons/`), left-align candidate model rows with their brand icon, and replace generic robot icons in the model picker list.
- Make in-progress runs in Overview always clickable to open their live detail view, with a jump-to-session button when bound to a workspace or terminal.
- Rename overnight autopilot in the UI to Scheduled Autopilot (`定时托管`), add an `overnightWindow.enabled` toggle and explicit IANA `timezone` selector (with one-click local timezone sync) persisted in user settings and evaluated consistently across remote hosts.
