# Security & Correctness Invariants

Every invariant below maps 1:1 to `tests/invariants/INV-xx.test.ts` (enforced by `npm run check:invariants`).
Adding, removing, or modifying any invariant requires an ADR under `docs/adr/` and approval from 2 maintainers.

| ID | Invariant |
|---|---|
| `INV-01` | 证明只来自三种来源：结算为 `APPROVED`/`WAIVE_AND_MERGE` 的运行、`patch-id` 相同的复用、人工签发（4.3） |
| `INV-02` | 命中 `l2-rules.yaml` 的变更永远不会被自动决策 |
| `INV-03` | 模型输出不能调低分级 |
| `INV-04` | 有未解决 P0 或高风险标记时，`WAIVE_AND_MERGE` 必改判 `ESCALATE_HUMAN` |
| `INV-05` | 四元组变化后，旧裁决不能结算 |
| `INV-06` | 同一运行并发结算只生效一次 |
| `INV-07` | `OWLGATE_ACTIVE=1` 时不能发起新门禁 |
| `INV-08` | 台账迁移不丢任何 `events` 行 |
| `INV-09` | 证明校验对标签指向、SHA、`mac` 任一不符都返回失败 |
| `INV-10` | `runs` 从 `events` 重建的结果与当前 `runs` 完全一致 |
| `INV-11` | `doctor` 报告的防线等级不高于实际探测成功的等级 |
| `INV-12` | 适配器声明 `conditionalMerge: false` 时，`strict-guard` 模板不会自动合并 |
| `INV-13` | `pre-receive` 钩子对受保护分支上没有有效证明的更新一律拒绝，钩子自身出错时也拒绝 |
| `INV-14` | 审查者会话与作者会话相同的运行，不会结算出任何证明 |
| `INV-15` | 阻断结论里的每一条带 `repro` 的问题，都在 head 上复现且在 base 上不复现（或命中"新增调用"例外） |
| `INV-16` | 复用证明时，新旧 SHA 的 `patch-id --stable` 必然相同 |
| `INV-17` | 合并只在回读状态为"已合并、目标为默认分支"后记为完成 |
| `INV-18` | 放宽门禁的配置变更不会被自动决策 |
| `INV-19` | worker 环境中不存在证明密钥和平台令牌 |
| `INV-20` | 人工签发在 `OWLGATE_ACTIVE=1`（门禁 worker 内）或缺少 `--reason` 时一律拒绝 |
| `INV-21` | `receive`/`detect` 只按 4.8 的三条规则认定主干提交有证明，不认任何其他依据 |
| `INV-22` | `repro.files` 不会覆盖已被 Git 跟踪的文件，也不会写到工作树之外 |
