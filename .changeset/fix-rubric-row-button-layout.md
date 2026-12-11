---
"owlgate": patch
---

Fix Orca 1.4.304 declarative panel refusal on v3.4.0 rubric rows by replacing the nested `<Stack>` inside `<Button>` with `<List>` + `<ListItem>` (matching the candidate row pattern), and synchronize/tighten `src/apps/plugin/orca-types.d.ts` against Orca 1.4.304 catalog v4 typings with compile-time JSX prop and text-only child enforcement.
