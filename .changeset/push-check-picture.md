---
"owlgate": patch
---

The usage guide now shows what the push check does since 5.0 in one picture: a reviewed commit pushes quietly, an unreviewed one pushes with a reminder, and an agent's force push to `main` or `master` is denied. It also no longer says that a project scope change "cannot be pushed"; `owlgate review` stops on it and the push check reminds.
