---
"owlgate": patch
---

Review all unpushed commits on a known default branch even when the remote has another name. If a remote exists and the review base is unknown, review stops before dispatch. Fetch the default branch and restore the remote HEAD, or supply a verified `--base`. A review covering only part of a push no longer suppresses its reminder.
