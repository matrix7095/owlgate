---
"owlgate": patch
---

Speed up paired-host CLI auto-upgrade by streaming framed base64 chunks without `--enter` prompt-wait overhead and using platform-safe chunk sizes (32 KB POSIX, 24 KB Windows `.exe`, 6 KB Windows `.cmd`), and format chunk transfer/timeout errors cleanly without leaking raw base64 payloads.
