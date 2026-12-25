---
"owlgate": patch
---

`owlgate status --json | head` no longer ends with a Node.js stack trace (`write EPIPE`). When the reader closes the pipe early, the command keeps its own exit code.
