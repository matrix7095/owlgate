<!-- 看看顺利完成的操作还有哪些步骤能省。让 Agent 关注新工具、新接口和其他项目的实践，再回到自己的项目验证。 -->

# 改进项目

[English](./improve.md) · [首页](./index-zh.md)

无论是负责人临时想加个功能，还是你发现了更好的做法，都先看这个项目是做什么的。再查上次的改动帮没帮到用户。旧决定的依据没变，就不必翻出来再做一遍。

<a id="discover-opportunities-with-an-external-agent"></a>

## 找出改进机会

从[一件能顺利办完的事](./index-zh.md#explore)开始。跟着用户走一遍。哪一步还得等，哪一步还得手动复制，哪些决定反复要做？再核对用户实际能用的版本。

## 没有报错，也能找到改进机会

定期查阅依赖和开发工具的更新记录。新接口可能已经覆盖了原来需要自己维护的代码。看看其他开源项目怎样解决相同问题，再核对自己的用户和运行环境。

值得做的事可以是一个新功能，也可以是更换一整套实现。先查原来有哪些人在用，哪些失败情形仍要支持。只有确认没有人再依赖旧路径，才能把它删掉。

把维持现状也列入比较。证据不足时，说明还要查什么。如果收益抵不过后续维护，记录什么情况值得重看，结束这一轮。

核对以前做过的决定和正在进行的工作。首页的调研只在对话里交回结果。另有明确授权才能公开发帖。发出前先查重，确认材料可以分享。

<a id="compare-independent-findings"></a>

## 比较不同解释

用一个正常对照和一个可能推翻结论的反例检验方案。若已获授权开展独立调研，先隐藏作者身份再比较结果。优先核实最影响决定的分歧。只有指定的发布者可以发帖。

<a id="take-over-in-the-project"></a>

## 由项目里的 Agent 接手

1. 在实际实施的工作区重新核对定位、版本、暂停状态、权限和上轮结果。调研报告本身不授予权限。
2. 比较维持现状、复用、简化、删除和新增。最多选择一项有价值且能验证的改进。
3. 实质性改动先做[方案审核](./plan-zh.md)。按批准的方案实施、测试和提交。再做[独立代码审查](./review-zh.md)，按结果处理。
4. 每次对外写入前核对权限和目标状态。没有单独的合并授权，就停在审过的 PR。遇到阻塞，如实报告。
5. 在原任务留下证据、成本、限制和下次要查的事。下一轮用用户实际运行的版本复查。仅凭合并记录无法判断是否有用。

<a id="a-round-that-an-agent-started"></a>

## Agent 自己发起的一轮

例如，Agent 发现每次构建失败后，维护者都要手动搜索日志。它查过持续集成服务的接口，发现响应里已经有对应步骤的链接。复用这个链接，报告就能直接带人找到出错的位置。

按项目约定审核方案。Agent 在授权范围内改动，另一个 Agent [独立审查](./review-zh.md)。下次在实际使用的版本里确认还需不需要翻日志。是否让报告工具接管任务重试，另由负责人决定。

<a id="a-promise-to-look-again"></a>

## 给下一轮留一个起点

要定期做这件事，可以沿用自己信任的调度器。写清楚仓库、目标、权限、预算和上次工作的记录在哪里。OwlGate 自己没有定时器。

```text
Use the owlgate skill. Read this project's scope and check what changed since the last review. Follow a real user task, even if it works. Look at recent upstream releases and how other projects solve the same problem. Choose a change only if you can show who benefits and what it will cost to maintain. Follow the project's plan and code review process. Stop at a reviewed pull request. If nothing is worth changing, tell me why and what would change your mind.
Check the current authorization, pause state and budget before acting. Check again before posting or pushing. Leave the evidence, cost and next check in this task. Do not merge, release or schedule more work.
```

[完整流程（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#improve-a-project) · [验证改进效果](./report-zh.md)

## 下一轮遇到变化怎么办？

<a id="when-a-responsibility-moves"></a>

[职责转移后，如何处理旧实现（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#when-a-responsibility-moves)

<a id="when-the-scope-changes"></a>

[方向调整后，如何复查已有职责（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#when-the-scope-changes)

<a id="another-agent-machine-or-client"></a>

[换 Agent、设备或客户端后，如何接手（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#another-agent-machine-or-client)
