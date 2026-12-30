<!-- 有些功能几天就能写完，项目却要维护好几年。看看怎么用 AGENTS.md 写下项目该管的事，什么时候要由负责人决定。 -->

# 项目定位

[English](./scope.md) · [首页](./index-zh.md)

项目定位写清楚三件事。谁在用，想解决什么问题，哪些责任已经交给其他工具。它给每一轮改进提供同一个判断依据。

## 把项目该管的事写下来

从用户已经在做的事写起。假设仓库里的工具负责汇总构建结果，可以在根目录 `AGENTS.md` 里这样写。

```md
## Project Scope

Help maintainers understand build failures from existing logs. Leave job execution and retries to the CI service.
```

让报告直接指向失败的那一步，符合这个目标。替用户重新运行失败的任务，就要接管原本属于持续集成服务的职责。即使负责人提出过一次重试请求，也要分清那次授权和长期接管之间的区别。

我们希望下一个 Agent 即使头一回见这个仓库，也能读懂这些取舍。换个模型、换套工具，项目的定位依然有效。调研、写入、合并和发版分别看任务授权。只有明确要求时才[接入项目](./setup-zh.md)。

<a id="scope-sources-and-limits"></a>

## 定位从哪里读取？

新判断使用本地跟踪的默认分支，通常是 `origin/HEAD`。缺少该引用时，可以使用唯一的 `origin/main` 或 `origin/master`。旧引用会带来旧定位。合并定位变更后，先拉取再使用。

保留一个 `## Project Scope` 段落，也可以在其中放一个相对链接，指向专门的 Markdown 文件。不要写入凭据。缺少基线或存在歧义时查看 `owlgate doctor --json`。普通任务没有定位时，依据原始需求和可观察行为继续。

<a id="scope-lock"></a>

## 方向变了怎么办？

待审的新定位不能用来批准自身。已有可信定位时，修改它需要负责人对当前内容明确表态。内容再次改变，需要重新确认。一次例外只适用于指定的对象、动作和期限。确认新方向时，也要用它核对已有职责。

[查看 OwlGate 自身定位（英文）](https://github.com/matrix7095/owlgate/blob/main/AGENTS.md#project-scope) · [审核方案](./plan-zh.md)
