---
"owlgate": patch
---

Add interim OpenCode auto-reminder support (`owlgate guidance install --agent opencode` and `owlgate remind --client opencode`) by managing a self-contained zero-dependency plugin at `~/.config/opencode/plugins/owlgate-guidance.js` modeled on Orca's dual OpenCode v1/v2 plugin pattern without modifying user repositories, `opencode.json`, or `cli.json`.
