---
"owlgate": patch
---

Policy writes now wait briefly between retries when Windows still holds the new file, clean up their temp file when a write fails, and no longer leave a blank lock file behind that blocks the next write for 30 seconds.
