---
"owlgate": major
---

Push checks now remind instead of block. `owlgate check-push` and the pre-push hook print a reminder for each unreviewed commit and exit 0. The Orca plugin shows a notification and lets the command run. An agent's force push to `main` or `master` stays blocked. `owlgate init` no longer changes branch protection. To make reviews mandatory, require `owlgate/review` on your Git host.
