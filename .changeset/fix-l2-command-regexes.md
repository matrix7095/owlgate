---
"owlgate": patch
---

Harden `L2-CMD-FORCE-PUSH-DEFAULT` and `L2-CMD-RM-ROOT` command patterns in `policy/l2-rules.yaml` to catch flag-after-branch, refspec/`+` force pushes, and alternative recursive/force `rm` flag orderings (`-fr`, `-r -f`, `--recursive --force`, `--no-preserve-root`) without false-positiving on feature branches or safe subdirectory removals.
