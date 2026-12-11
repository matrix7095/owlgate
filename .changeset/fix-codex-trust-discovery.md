---
"owlgate": patch
---

Fix macOS and POSIX Codex auto-trust executable discovery: allow known git-backed package/version manager roots (Homebrew, nvm, asdf) without weakening untrusted-repo checks, preserve invocation paths for multi-call symlink shims (`mise`, `volta`), and fall back to standard macOS/POSIX Codex locations (`Codex.app`, Homebrew, user tool bins) when `PATH` is minimal.
