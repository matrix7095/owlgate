---
"owlgate": patch
---

The Orca push reminder now checks the worktree that the command pushes. When an agent runs `git -C ../other push` or `cd ../other && git push`, the notification is about that worktree's commit, not the commit of the worktree where the agent runs. A line that pushes several worktrees gets one check for each.
