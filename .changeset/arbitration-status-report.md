---
"owlgate": patch
---

A PASS reached by Oracle arbitration now reports whether `owlgate/review` was published, like every other PASS (`forgeStatus` in JSON, a note in text). When the commit was not on the remote yet, the note says to push and run `owlgate review`, which publishes the PASS without starting a new review. `review --sync-only` points to the same command when it refuses such a PASS.
