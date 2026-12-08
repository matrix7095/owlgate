---
"owlgate": minor
---

Ship the combined Orca plugin upgrade:
- **System tab observability**: 20-sample per-host connection timing ring buffer, `v1.ping` latency test, `连接` / `版本` / `策略来源` / `模型目录` cards with `RelativeTime`, `Skeleton`, `版本过旧` badge + copyable manual upgrade command, and `~`-abbreviated policy layer paths.
- **Settings panel refactor**: `作用范围` grouped selector (`全局默认` vs `（有覆盖）` repos) with dirty-switch guard, `Toolbar` segmented navigation (`审查` / `规则` / `系统`), numbered `#1`/`#2` candidate fallback cards with enable toggles, availability status, and last-run attribution, independent Reviewer/Oracle `cross_family` controls, `Field` inheritance labels with `恢复继承` / `设为全局默认` actions, changed-only patches, optimistic `--expect-hash` conflict reload, and direct delegation to `policy-writer.ts`.
- **Host API in-process paired transport**: add `terminal:send` and `terminal:read` capabilities, use `orca.host.call` (`workspace.list` + fresh per-command `terminal.create`/`read`/`close` with unique nonce markers, 2000-line truncation guard, per-call timeouts, and Windows `powershell.exe -EncodedCommand` wrapping) as primary remote transport, with write-replay-safe automatic fallback to the `orca` CLI subprocess path with 2000ms Happy Eyeballs `NODE_OPTIONS` timeout and smart model-catalog cache TTLs.
