---
"owlgate": patch
---

Cache compiled L2 globs, transcript token/directory metadata, and built-in rubrics/policies, and batch repository ref rubric reads into a single `git cat-file --batch` call.
