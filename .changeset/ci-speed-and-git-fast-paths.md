---
"owlgate": patch
---

Optimize git subprocess fast paths (`resolveOriginUrl`, `resolveHeadSha`, `resolveCurrentBranch`, `localBranchExists`, `getMergeBase`, and batched `ls-tree` policy reads), expose optional `agentDebounceMs` on `PluginWorkerDeps`, guard `tools/panel-shots.ps1` `Add-Type` for reuse, and stabilize CI verification across OS runners.
