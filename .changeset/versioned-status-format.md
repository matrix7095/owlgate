---
"owlgate": minor
---

`owlgate status --json` now carries `snapshotVersion`, and the panel checks the data it gets from a paired host. If a host sends data the plugin cannot read, the panel names the problem and says which side to upgrade. It no longer shows a guessed state such as BLOCK. Hosts with an older CLI keep working.
