---
"owlgate": patch
---

Fix remote connection to Windows Orca hosts: set `ELECTRON_RUN_AS_NODE=1` in generated CLI shims so `Orca.exe` runs in Node mode instead of hitting Electron's single-instance lock, report non-zero exit codes in Windows paired-terminal commands, and support Windows OpenSSH shells for paired-server SSH matching and `serve` channels.
