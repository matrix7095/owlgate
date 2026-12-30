<!-- 先只读检查仓库。复用已有定位，或和负责人起草并确认定位。单独记录允许交付到哪一步。 -->

# 接入项目

[English](./setup.md) · [首页](./index-zh.md)

第一次接触一个项目，先看看维护者已经做过哪些决定。进入仓库，先做两项只读检查。

```sh
owlgate version
owlgate doctor --json
```

缺少命令行工具时，先取得安装许可。读取 `data.scope`、`data.checks.policy` 和 `data.checks.prePushHook`。查看未提交改动、Lefthook、已有 PR 和旧草稿。已有工作能接续时，沿用它。

## 诊断发现了什么？

| `data.scope.status` | 下一步 |
| --- | --- |
| `present` | 展示并沿用已有定位。 |
| `missing` | 仅在明确要求接入时起草。普通任务照常进行。 |
| `invalid` | 报告 `path` 和 `reason`。能在授权内修复的继续处理。 |
| `unavailable` | 检查默认分支，必要时拉取。不要用工作区草稿代替。 |

若 CLI 低于 5.0.0，或答复缺少 `data.scope`，保持只读并说明哪些检查需要升级。

## 确认后再写入

需要起草[项目定位](./scope-zh.md)时，跟着用户走一遍，看看出了问题谁负责，以前哪些需求被拒绝过。只问会改变方向的问题。负责人同意前，草稿留在对话里。

得到同意后，`owlgate init` 会安装本地推送提醒。检查对 Lefthook 的改动。提交项目定位时，用 `OwlGate-Scope-Approved:` 记录负责人原话，再申请审查。仅改 Markdown 可能跳过审查，应如实说明。

记录仓库、基线提交、版本、预算、交付上限、可分享内容、通知对象和停止条件。接入本身不授予定时运行、委托、合并或发布权限。

[完整接入流程（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#set-up-a-project) · [把日常改进交给 Agent](./start-zh.md#give-your-agent-a-starting-point)
