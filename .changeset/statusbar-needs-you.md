---
"owlgate": patch
---

Orca plugin: a status bar item shows "Needs You N" while escalations wait for a decision and "OwlGate · N running" during reviews; it and the new `Mod+Alt+G` shortcut toggle the right sidebar. A new escalation now raises a desktop notification (setting "Desktop notification for Needs You", on by default; escalations already pending when Orca starts are not replayed). The panel polls only while a review runs and otherwise follows the worker's pushes. The manifest drops the deprecated `publisher` field and the unused `secrets:own` capability. `npm run plugin:check` runs Orca's validator and renders the panel scenarios in `src/apps/plugin/panel.check.ts`.
