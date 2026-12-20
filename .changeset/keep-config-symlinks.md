---
"owlgate": patch
---

Installing or removing guidance hooks, and changing the global policy, now write through a symlinked config file (for example one kept in a dotfiles repo) instead of replacing the link with a plain file. A repo policy symlink is still never followed.
