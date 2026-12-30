<!-- 查询 OwlGate 命令和退出码，预览策略，区分新审查、复用已有结论和跳过审查。 -->

# 命令行参考

[English](./cli.md) · [首页](./index-zh.md)

一次查询一条命令。方案审核或代码审查可能启动 Orca 会话。有些命令会改变本地状态。不要整表复制到终端。

```sh
owlgate --help
owlgate <command> --help
owlgate <command> <subcommand> --help
```

## 接入、方案和审查

| 命令或示例 | 用途 |
| --- | --- |
| `owlgate version` | 查看 CLI 版本及协议范围。 |
| `owlgate doctor --json` | 只读检查 Orca、项目定位、策略和提醒。 |
| `owlgate policy test --explain` | 预览匹配的规则与候选，不启动审查。 |
| `owlgate guidance status` | 检查哪些 Agent 已接入操作技能和提醒。 |
| `owlgate init` | 得到负责人同意后，安装本地推送提醒。 |
| `owlgate oracle plan <file>` | 写代码前审核方案。 |
| `owlgate oracle decide <file>` | 在当前授权内比较符合条件的可撤销方案。 |
| `owlgate oracle arbitrate <case_id>` | 逐条裁决有争议的审查意见。 |
| `owlgate review --json` | 在干净工作区审查已提交的改动，或返回仍适用的已有结果。 |
| `owlgate dispute <case_id> <finding_id> --reason <text>` | 记录对具体审查意见的异议和证据。 |

### 状态、托管与日常维护

| 命令或示例 | 用途 |
| --- | --- |
| `owlgate why HEAD` | 查看当前提交的结果和规则。使用案例编号查看当前案例状态。 |
| `owlgate status --all --attention` | 查看近期需要处理的工作树。先核对主机和可见范围。 |
| `owlgate report --project --days 30 --json` | 查看项目摘要。仅在有权读取完整记录时使用。 |
| `owlgate presence status` | 查看实际托管状态和有效授权。 |
| `owlgate decide-review --help` | 查看如何复核受托决定。 |
| `owlgate pause` | 暂停新任务的派发。已运行的工作可以继续完成。 |
| `owlgate resume` | 允许重新派发任务。 |
| `owlgate check-push --stdin` | Git 本地提醒入口。必需检查由 Git 平台管理。 |
| `owlgate config show` | 修改策略前先检查配置。 |
| `owlgate badge status` | 查看工作树角标设置。 |
| `owlgate quotas --json` | 读取 Orca 中各 Agent 的当前订阅配额。 |
| `owlgate remind` | 实验性的 Agent 提醒入口，不强制拦截。 |
| `owlgate upgrade --check` | 检查配对主机的 CLI 是否有可用更新。 |

<a id="unified-exit-codes"></a>

## 退出码

| 退出码 | 含义 |
| --- | --- |
| `0` | 操作成功。跳过也可能返回零，仍要看结果字段。 |
| `1` | `BLOCK`、`REVISE`、`NO_CHANGE`，或未知的顶层命令。 |
| `2` | 前置条件、子命令或参数未通过检查。 |
| `3` | 需要人工决定。 |
| `4` | 没有可用的候选模型。 |
| `5` | 审查期间工作区或提交发生变化，本轮无效。 |
| `10` | 内部错误或 Orca 派发失败。 |

<a id="progress-preconditions-and-recovery"></a>

## 出错时先看什么？

检查 `error.code`，以及答复中的 `error.details.recovery` 或 `error.next_command`。阻塞时读 `data.findings` 和 `data.recovery`。预览不能代替实际审查。跳过审查必须先获明确授权。

[看懂答复](./agents-zh.md#read-the-answer) · [协议和退出码（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/protocol.md#unified-cli-exit-codes)

## 详细示例

<a id="preview-a-review"></a>

[预览审查并理解 JSON 输出（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#preview-a-review)

<a id="reading-the-morning-report"></a>

[阅读昨晚的取舍记录（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#reading-the-morning-report)

<a id="check-what-needs-attention"></a>

[查看需要你处理的工作（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#check-what-needs-attention)

<a id="two-roles"></a>

[选择方案与代码审查员（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#two-roles)

<a id="composable-rubrics"></a>

[添加项目专用审查标准（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#composable-rubrics)
