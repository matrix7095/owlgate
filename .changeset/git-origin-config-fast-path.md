---
"owlgate": patch
---

Read the `origin` remote the same way Git does. The fast path that reads `.git/config` now defers to Git for a key on the header line, a legacy `[remote.origin]` header or a partly quoted value, treats `#` and `;` as comments as Git does, and matches the remote name case-sensitively. A remote URL that ends in `.git/` now gives the right `owner/repo`, and `OWLGATE_GIT_TIMEOUT_MS` also applies to the branch and pre-push hook lookups.
