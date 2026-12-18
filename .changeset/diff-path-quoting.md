---
"owlgate": patch
---

File names that git quotes in diffs (non-ASCII names, tabs, quotes, backslashes) are now read back correctly, so generated-file filters and comment scans apply to them. The diff shown to the oracle during arbitration now ignores the user's colour, external-diff and prefix settings.
