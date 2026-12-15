---
"owlgate": patch
---

Pass configured quiet-window context (`OWLGATE_QUIET_START`, `OWLGATE_QUIET_END`, `OWLGATE_IN_QUIET_WINDOW`) into delegation probe scripts, include the quiet-window signature in the probe cache key so edits and boundary crossings take effect immediately, support `--quiet-window` in `owlgate presence test-script`, and display precedence hints plus contextual save notices in the Orca panel when a quiet window is overridden by a custom script, manual online override, lease, pause, or repo toggle.
