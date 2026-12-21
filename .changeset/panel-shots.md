---
"owlgate": patch
---

The README and docs-site panel images are now drawn from the real panel code by Orca's own renderer, and every `panel.check.ts` scenario has a committed baseline that CI compares on each pull request (`pnpm run panel:check`, `pnpm run panel:update`).
