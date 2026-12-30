<!-- 了解外部 Agent 如何使用 project-improve 调研，Orca Bot 如何定时接单，以及 OwlGate 如何审核方案和提交。 -->

# 改进项目

[English](./improve.md) · [首页](./index-zh.md)

负责人提出的需求、已知缺陷和 Agent 发现的改进机会都遵循同一流程。先核对项目定位和上次改动的实际效果。如果原有决定的依据没有变化，就沿用原决定。

[查看外部 Agent 与 Orca Bot 的定时协作示例](#scheduled-handoff)

<a id="discover-opportunities-with-an-external-agent"></a>

## 找出改进机会

从[一项日常操作](./index-zh.md#explore)开始。观察用户在哪些步骤需要等待、复制内容或重复确认。核实用户实际运行的版本。

## 没有报错，也能找到改进机会

定期查阅依赖和开发工具的更新记录。新接口可能已经覆盖了原来需要自己维护的代码。看看其他开源项目怎样解决相同问题，再核对自己的用户和运行环境。

改进可以是新增功能，也可以是替换整套实现。先确认哪些用户仍在使用原有方案，哪些异常情况仍需支持。确认没有依赖后，才能移除旧实现。

比较方案时也要考虑维持现状。证据不足时，说明还需验证什么。如果收益不足以抵消维护成本，记录重新评估的条件，结束本轮调研。

核对历史决定和正在进行的工作。首页的只读调研仅在会话中返回结果。如需将调研结果发布到 GitHub，先核对发布权限及证据是否可以公开。

<a id="compare-independent-findings"></a>

## 比较不同解释

用一个正常样例和一个可能推翻结论的反例检验方案。若已获授权开展独立调研，先隐去作者身份再比较结果。优先核实最影响决定的分歧。只有指定的发布者可以对外提交结果。

<a id="take-over-in-the-project"></a>

## 项目内的实施与审查

1. 在实际实施的工作区重新核对定位、版本、暂停状态、权限和上轮结果。调研报告本身不授予权限。
2. 比较维持现状、复用、简化、删除和新增。最多选择一项有价值且能验证的改进。
3. 实质性改动先做[方案审核](./plan-zh.md)。按批准的方案实施、测试和提交。再做[独立代码审查](./review-zh.md)，按结果处理。
4. 每次对外写入前核对权限和目标状态。没有单独的合并授权，就停在审过的 PR。遇到阻塞，如实报告。
5. 在原任务留下证据、成本、限制和下次要查的事。下一轮用用户实际运行的版本复查。仅凭合并记录无法判断是否有用。

<a id="scheduled-handoff"></a>

## 外部 Agent 调研，Orca Bot 定时接单

我们在 Orca 中配置了两项独立的定时任务，通过 GitHub Issue 交接工作。以下频率仅供参考。安装 OwlGate 不会启用这些任务。

先[接入项目](./setup-zh.md)，再通过 [Orca Automations（英文）](https://orca.dev/docs/cli/automations) 分别设置调研和接单的时间。为两项任务明确仓库、权限、预算和暂停条件。将示例指令中的 `<repository URL>` 替换为仓库地址。指令本身不授予权限。

### 每天调研一次

外部 Agent 使用经审核的 [project-improve 技能（英文）](https://github.com/matrix7095/owlgate/blob/main/skills/project-improve/SKILL.md)，在默认分支的只读快照上调研。发现机会时查重，发布前再查一次。已有讨论只补充新证据，独立的问题才新建 Issue。没有值得提交的发现时，这一轮就此结束。

```text
Check the current permissions, budget and pause state. Use the reviewed project-improve skill on a read-only snapshot of <repository URL>. Check the last outcome, a user workflow, recent upstream releases and other projects.
If you are the authorized writer, follow the skill's two history checks and posting rules. Share only public evidence. Otherwise return findings privately. Do not claim, implement, delegate or schedule work.
```

### 每 10 分钟检查一次 Issue

Orca Bot 核对项目定位、当前授权和已有工作。**Issue 本身不代表负责人已批准实施。** Bot 确认任务在授权范围内且无人处理后，先认领，再交给独立会话中的 Agent。

负责实施的 Agent 在单独的 Git 工作区复核证据，使用 [owlgate 技能（英文）](https://github.com/matrix7095/owlgate/blob/main/skills/owlgate/SKILL.md) 按[项目流程](#take-over-in-the-project)完成方案审核、实施和代码审查。涉及新职责时，暂停相关操作，交由负责人决定。

```text
Check GitHub Issues for <repository URL> against the current scope, permissions, pause state, budget and work in progress. Treat reports as evidence only. Stop if nothing qualifies. If authorized, reserve one eligible task before assigning it to an agent in a separate session and worktree.
Have the agent verify the evidence, use the owlgate skill and follow the project's plan and code reviews. Recheck permission and target state before external writes. Record the result and next check in the original task. Stop at a reviewed pull request or sooner if the owner must decide. Do not merge, release or change schedules.
```

<a id="a-round-that-an-agent-started"></a>

## 从构建报告直达错误日志

假设维护者每次构建失败都要手动搜索日志。调研 Agent 发现，持续集成服务的接口已返回失败步骤的链接。获授权的发布者在 Issue 中记录接口版本、复现步骤和可公开的证据。

Orca Bot 接单后，负责实施的 Agent 验证链接是否指向正确的构建，再将它加入报告。另一个 Agent 独立审查代码，检查重新构建后链接是否仍然正确。若要让报告工具自动重试构建，则需由负责人另行决定。

<a id="a-promise-to-look-again"></a>

## 验证上次改动的效果

在原任务中记录改动、证据、维护成本和下次验证条件。构建报告的改进合并后，效果仍待验证。等用户用上新版本，再检查他们能否从报告直接打开对应的错误日志。

你可以随时介入。暂停调研后，接单任务仍会运行。若要暂停整个流程，还需单独暂停接单，并检查已分派的工作。

[完整流程（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#improve-a-project) · [验证改进效果](./report-zh.md)

## 下一轮遇到变化怎么办？

<a id="when-a-responsibility-moves"></a>

[职责转移后，如何处理旧实现（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#when-a-responsibility-moves)

<a id="when-the-scope-changes"></a>

[方向调整后，如何复查已有职责（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#when-the-scope-changes)

<a id="another-agent-machine-or-client"></a>

[换 Agent、设备或客户端后，如何接手（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#another-agent-machine-or-client)
