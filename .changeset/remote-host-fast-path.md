---
"owlgate": minor
---

feat(plugin,cli): faster remote hosts. `owlgate serve` keeps one SSH session open per host, and a paired Orca server whose address matches an `~/.ssh/config` host uses it automatically (about 0.5s instead of 5-7s per refresh). Actions return before the follow-up refresh. Settings → System shows how the host is reached, and the diagnostics log gains a Copy button. Fixes Windows workers that could not find `orca.exe` or start `ssh` (missing `PROGRAMDATA`).
