---
"owlgate": patch
---

A review or arbitration that finishes late no longer overwrites a newer result. If you run `owlgate review --skip`, or a newer round passes, while an older run is still working, the newer result stays and the older run reports that it was replaced.
