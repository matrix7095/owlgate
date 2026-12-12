---
id: owlgate/reviewer-new-comments
version: 1
description: Classify newly added non-docstring code comments flagged by the diff precheck into actionable advice.
roles: [reviewer]
stages: [review]
paths: ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.cts", "**/*.js", "**/*.mjs", "**/*.cjs", "**/*.py", "**/*.sh", "**/*.ps1", "**/*.yaml", "**/*.yml", "**/*.css"]
default_enforcement: advisory
precheck:
  kind: diff_new_comments
inspired_by: delete-comment
---

### New Comments Rubric
Inspect ONLY the newly added comments listed in the precheck output below (do NOT scan untouched code or modify any files):
1. Classify each flagged comment into one category:
   - `redundant`: restates what the code already shows -> advise deleting it.
   - `obsolete`: refers to outdated behavior, versions, or assumptions -> advise deleting it.
   - `excuse`: justifies a hack, workaround, `TODO`, `FIXME`, or `shortcut:` -> advise deleting the comment and tracking the debt in an issue.
   - `decision`: captures a non-obvious architectural, security, or behavioral constraint -> advise moving it to `docs/adr/` and removing the inline comment.
2. Skip legitimate docstrings, shebangs, and explicit tool directives.
3. Report concise, read-only findings with `rubric_id: "owlgate/reviewer-new-comments"`; never edit files or open issues directly.
