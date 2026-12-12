---
"owlgate": patch
---

Split the Orca panel shell into cohesive sub-modules (`panel.tsx` < 500 LOC, `Panel()` < 380 lines), separate persistent status callouts from transient one-line action receipts, deduplicate offline and CLI-missing alerts with retry actions and single accent CTAs, dock the Settings Save/Discard bar with inline `Field.error` validation, and expand `panel.check.ts` scenario coverage to 30 bilingual states.
