# Security & Correctness Invariants

Every active (non-retired) invariant below maps 1:1 to `tests/invariants/INV-xx.test.ts` (enforced by `pnpm run check:invariants`).
Rows marked `v1 已废止` were formally retired in [ADR-0003](./adr/0003-oracle-reviewer-policy-layer.md) and are skipped by `check:invariants`.
Adding, removing, or modifying any invariant requires an ADR under `docs/adr/` and maintainer review.

| ID | Invariant |
|---|---|
| `INV-01` | **v1 已废止**（见 ADR-0003）：v1 取消 HMAC 证明与 `owlgate/attest` 标签，改用平台 `owlgate/review` 提交状态。 |
| `INV-02` | 命中 `policy/l2-rules.yaml` 的变更永远不会被自动决策（`kernel/risk.ts` 确定性判定 `L2` 且 `autoDecisionAllowed: false`，`oracle decide` 对全部 L2 类别确定性硬拦截；`owlgate review` 中门禁完整性、真实凭据、高危命令/变更类型及 `review_mode: block` 规则确定性输出 `action: human`，标记 `review_mode: warn` 的高风险业务代码路径永不匹配 `action: skip` 且始终派发 AI Reviewer 并透出结构化风险提醒；见 ADR-0016）。 |
| `INV-03` | 模型输出不能调低确定性分级（`kernel/risk.ts` 保持确定性 L2 上限，不接受模型降级）。 |
| `INV-04` | **v1 已废止**（见 ADR-0003）：v1 删除 `WAIVE_AND_MERGE` 与独立 `arbitrator` 角色，由 Oracle 逐条 `upheld`/`overruled` 裁决取代。 |
| `INV-05` | **v1 已废止**（见 ADR-0003）：v1 取消四元组结算模型，改用事后核验 `HEAD === head_sha` 且 `git status --porcelain` 为空（退出码 5）。 |
| `INV-06` | **v1 已废止**（见 ADR-0003）：v1 删除 `settle.ts` 租约结算，防重复派活由重试 UUID 与 `rounds` 主键保证。 |
| `INV-07` | `OWLGATE_ACTIVE=1`（防御层）或当前 `ORCA_TERMINAL_HANDLE` 命中 `owlgate.v1.sqlite` 中未超时的活跃 `running` 轮次（`rounds.terminal_handle` + `isRunningCaseFresh`）时，禁止发起新的 `review`、`oracle` 派活或 `config set|unset|promote` 变更（`kernel/review-loop.ts#canInitiateGate`、`apps/cli/commands/guidance-cmd.ts#checkGateInitiationWithDb`）。 |
| `INV-08` | **v1 已废止**（见 ADR-0003）：v1 启用全新 `owlgate.v1.sqlite`，不读取也不迁移旧版 `ledger.v1.sqlite`。 |
| `INV-09` | **v1 已废止**（见 ADR-0003）：v1 无本地签名标签与 HMAC-SHA256 校验。 |
| `INV-10` | **v1 已废止**（见 ADR-0003）：v1 不使用事件溯源 `events`/`runs` 表，直接持久化 `cases`/`rounds`/`findings`/`settings`。 |
| `INV-11` | **v1 已废止**（见 ADR-0003）：v1 取消 `server`/`receive`/`detect` 三级防线探测。 |
| `INV-12` | **v1 已废止**（见 ADR-0003）：v1 不接管 PR 合并，也取消 `strict-guard` 预设。 |
| `INV-13` | **v1 已废止**（见 ADR-0003）：v1 取消服务端 `pre-receive` 证明校验钩子，改用平台 `owlgate/review` 必需状态检查。 |
| `INV-14` | **v1 已废止**（见 ADR-0003）：v1 不签发证明，且 `reviewer_family: prefer_cross` 在无跨家族可用时允许降级同家族并显式标注。 |
| `INV-15` | **v1 已废止**（见 ADR-0003）：v1 删除 `preflight.ts` 与双副本复现，改由 Reviewer 在会话中自行按 `repro` 执行复现。 |
| `INV-16` | 主干干净同步沿用 `PASS` 必须严格失效关闭（`kernel/roles.ts#canCarryForwardCleanSync`、`kernel/roles.ts#evaluateMergeTreeCleanSync`、`kernel/roles.ts#isPureAdditiveDiff3Resolution`、`apps/shared/clean-sync.ts`，见 ADR-0005 / ADR-0006 / ADR-0014）：L2 永不沿用、基线不得回退、非生成源码补丁必须逐字节含空白一致或与 `git merge-tree --write-tree` 零冲突结果逐字节一致（二进制须 Blob 哈希一致），仅测试/文档文件在 `diff3` 基线为空且逐字节原样保留双方新增时允许纯追加冲突沿用，仅命中 `paths`+`only` 跳过规则的增量或已并入空差异允许沿用，未在信任基线 `review.generated_paths` 中声明的目录永不视为生成物，仅在原分支引用已更名消失且祖先链成立时允许 `worktreePath` 回退、异常或缺失对象一律拒绝沿用。 |
| `INV-17` | **v1 已废止**（见 ADR-0003）：v1 不执行合并，合入由代码平台完成。 |
| `INV-18` | 放宽门禁的配置变更（`.owlgate/policy.yaml`、`policy/l2-rules.yaml` 等策略文件改动）永远不会被自动决策（`kernel/risk.ts` 判为 L2）。 |
| `INV-19` | **v1 已废止**（见 ADR-0003）：v1 取消 worker `HOME` 隔离与环境变量白名单，也不存在本地签名密钥。 |
| `INV-20` | 人工跳过（`owlgate review --skip`）在 `OWLGATE_ACTIVE=1` 或缺少非空 `--reason` 时一律拒绝（退出码 2）。 |
| `INV-21` | **v1 已废止**（见 ADR-0003）：v1 取消 `receive`/`detect` 防线与主干证明认定规则。 |
| `INV-22` | **v1 已废止**（见 ADR-0003）：v1 内核不再向工作树物化 `repro.files`，工作区篡改由事后核验（退出码 5）兜底。 |
