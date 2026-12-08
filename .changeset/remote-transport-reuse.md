---
"owlgate": patch
---

Speed up paired remote CLI transport by reusing per-environment sync terminals with automatic handle-invalidation rebuild, per-environment command serialization, staged `remote.exec` diagnostic timing logs, and async local policy dry-runs without `spawnSync`.
