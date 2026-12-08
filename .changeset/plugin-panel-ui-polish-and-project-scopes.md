---
"owlgate": patch
---

Polish Orca plugin panel UI and align project-level repo policy across linked worktrees: move Settings to a top-level tab beside Oracle, discover policy scopes at Orca project granularity (`project.list` with project-collapsed fallbacks and alias canonicalization), inherit primary checkout `.owlgate/policy.yaml` from linked git worktrees when no child override exists, use original English thinking effort values (`low`/`medium`/`high`/`xhigh`), fix typography/control sizing & truncation, and redesign Reviewer/Oracle list items with unified `StatusPill` and `KindTag` components.
