---
"owlgate": patch
---

`owlgate dispute` now refuses to run inside an active OwlGate worker, like `owlgate oracle`, so a Reviewer or Oracle worker can no longer start a nested arbitration. `owlgate policy test --paths` now reads `./src/a.ts` and `src\a.ts` as `src/a.ts`, so the preview matches the same rules a real review would.
