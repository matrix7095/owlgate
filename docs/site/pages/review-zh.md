<!-- 推送前由另一个 Agent 审查提交。查看缺陷和复现方法，修复后复审，并核对结论对应的提交。 -->

# 让另一个 Agent 审查提交

[English](./review.md) · [首页](./index-zh.md)

方案审核判断这件事值不值得做。独立审查检查实际提交的代码。

## 怎样确认改动解决了原问题？

交给审查员原始需求、计划依据和可复现的检查。例如，报告能打开失败步骤的日志。遇到同名步骤或任务重试时，链接仍然指向这次失败吗？发现问题就写清文件位置、实际行为和修复后的验收条件。

## 检查自己的提交

先测试并提交。在 Orca 中从干净的工作区开始。审查期间保持文件和 `HEAD` 不变。

```sh
owlgate review --json
```

遇到 `BLOCK`，查看文件位置、缺陷和验证条件。修复、测试、提交后重新审查。遇到 `PASS`，核对 `data.headSha` 是否对应要交付的提交。跳过审查也可能返回零。还要区分新审查和复用已有结论。

```sh
owlgate why HEAD
```

本地推送检查只提醒。获准推送后，在 Git 平台查看 PR 的最新提交。若项目要求 `owlgate/review`，在该提交上核对状态。审查通过本身不授予合并权限。

[谁来审查](./models-zh.md) · [看懂答复](./agents-zh.md#read-the-answer)

<a id="try-a-project-specific-check"></a>

[试用项目专用检查（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#try-a-project-specific-check)

下载审查清单示例，[检查接口兼容性（英文）](../../../skills/owlgate/examples/rubrics/api-compatibility.md)或[确认编辑内容已保存（英文）](../../../skills/owlgate/examples/rubrics/editor-save.md)。使用前按项目实际情况改写。
