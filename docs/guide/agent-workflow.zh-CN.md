# Agent 如何使用 OwlGate

[English](./agent-workflow.md) · [安装](../../README.zh-CN.md#快速开始) · [Agent 使用指引](../../skills/owlgate/SKILL.md) · [JSON 字段与退出码](../protocol.md)

负责人定方向。Agent 找到值得改的地方，动手改，自己测。OwlGate 在写代码前判断方案，提交后请另一个 Agent 审查。会话由 Orca 运行，能不能合并由代码平台决定。

## 从这里开始

| 你要做的事 | 做到什么算完 |
| --- | --- |
| [接入一个项目](./agent-workflow.zh-CN.md#接入一个项目)：以前没见过的项目 | 负责人认可了定位，交接也写好了。没得到答复，就什么都没改。 |
| [改进一个项目](./agent-workflow.zh-CN.md#改进一个项目)：负责人的需求、缺陷，或自己的发现 | 结果已写下：已交付、无需改动、失败、漏跑或无法核实。 |
| 检查[方案](./agent-workflow.zh-CN.md#1-方案审核)或[提交](./agent-workflow.zh-CN.md#2-推送前代码审查) | 已按下表处理答复。 |
| 负责人不在时，定[一个小选择](./agent-workflow.zh-CN.md#3-夜间智能托管) | 得到 `DECIDE`，或者留着等人。 |
| [试跑](./agent-workflow.zh-CN.md#从试跑开始)，看看会发生什么 | 试跑结果已给出。试跑不会启动任何审查。 |

### 看懂答复

方案看 `data.result`，提交看 `data.verdict`，出错看 `error.code`。只看退出码不够：`1` 有好几种含义，跳过审查也会返回 `0`。

| 答复 | 你该做什么 |
| --- | --- |
| `APPROVE`<br>退出码 0 | 动手改，把 `data.commitTrailer` 写进相关提交。批准的是方案，不是代码。 |
| `REVISE`<br>退出码 1 | 改掉列出的阻塞项，用同一个文件重新送审。 |
| `NO_CHANGE`<br>退出码 1 | 停手。这件事现在不值得做，这也是正常结果。汇报 `data.summary` 和 `data.revisitWhen`，不要换个说法再交。 |
| `ASK_OWNER`<br>退出码 3 | 停下，把 `data.askOwner` 里的选项给负责人看。 |
| `CONFIRM`<br>退出码 3 | 方案已通过，但负责人要先过目。连同 `data.options` 一起给负责人看，等答复。 |
| `PASS`<br>退出码 0 | 核对 `data.headSha` 是不是你的提交，再在许可范围内继续。 |
| `BLOCK`<br>退出码 1 | 修好问题，提交，再审一次。 |
| `data.status: skipped`<br>退出码 0 | 没有 Agent 看过这个提交。如实说是跳过，不能说成通过。 |
| `SCOPE_OWNER_REQUIRED`<br>退出码 3 | 提交改了项目定位或方案规则。等负责人开口。 |

### 这些事留给负责人

- **方向**：项目定位，以及对它的每一次修改。
- **长期代价**：新增永久职责、把成本转给用户，或者做了就收不回来的事。
- **许可**：能交付到哪一步，开不开托管，排不排定时任务，能不能合并，能不能跳过审查。

负责人开的一次例外，只对写明的对象、动作和期限有效，过后作废。没有答复就不改。负责人随时可以用 `owlgate pause` 停掉新的方案审核和代码审查，再用 `owlgate resume` 恢复。

方案获批后，其余的事你自己定。能比较、能撤回的工程选择，不要拿去问负责人。

## 接入一个项目

接入只有这一套步骤。有没有加载 OwlGate Skill 都适用。

1. **先看，不写。** 运行 `owlgate version` 和 `owlgate doctor --json`。没有这个命令，先问过负责人再装：`npm install -g owlgate`（需要 Node.js 24+）。读 `data.scope`、`data.checks.policy` 和 `data.checks.prePushHook`。再看 Lefthook、未提交的改动，以及可能存有旧草稿的分支和 PR。有旧草稿就接着做，不重复提问。
   - 5.0.0 之前的 `owlgate init` 可能修改托管平台的分支保护。没有 `data.scope` 的版本报告不了定位。两种情况都只读不写，说明哪些没能核对，请负责人升级。
2. **按 `data.scope.status` 处理。**
   - `present`：展示并沿用，不再起草。
   - `missing`：属于正常情况。负责人要求接入时才继续。普通任务里不提它，接着做任务。
   - `invalid`：报告 `reason` 和 `path`。原有权限内的修复可以继续，不必先有有效定位。
   - `unavailable`：原因里写明缺什么。本地文本不能当作可信定位。新仓库在根目录 `AGENTS.md` 起草，负责人同意后推送默认分支。其他仓库先拉取，再看一次。
3. **按证据起草。** 看实际入口、谁在用、出错由谁处理、以前拒绝过哪些功能。写最短的定位：谁使用、做什么、哪些归别处。标出假设。只问答案会改变方向的问题。负责人同意前，草稿只放在对话里。没有答复就不改。
4. **负责人同意后**运行 `owlgate init`。它安装 `pre-push` 提醒，保留已有配置和钩子。使用 Lefthook 时，它会在 Lefthook 文件里加一条命令。这是项目改动，要展示并提交，没有其他改动时也一样。然后用 `OwlGate-Scope-Approved: <负责人原话>` 提交定位，运行 `owlgate review`。只改 Markdown 的提交默认返回 `data.status: skipped`。这里属于正常情况，但不算通过。
5. **在原任务里写交接**：仓库和基线提交、OwlGate 版本、交付到哪一步（研究、已审查的 PR 或合入）、预算、哪些内容可以外发、通知谁、怎么停止。接入本身不带来这些许可。托管、排程和自动交付各需单独批准。

## 改进一个项目

### 让外部 Agent 探索

把 [project-improve 原文](https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md) 和目标仓库地址交给外部 Agent。先从默认分支了解项目定位。全面探索时，跟着使用者走完一件顺利办成的事，看看哪些步骤可以省掉、哪些新能力用得上。再跟着维护者看一次已经交付的普通改动，查清改起来、验起来费多少功夫。

[#412](https://github.com/matrix7095/owlgate/issues/412) 里的审查和方案审核都选对了模型。既然策略不会选用某些 Agent，为什么要等它们返回模型目录？在装有 6 个 Agent 的隔离环境中，[#425](https://github.com/matrix7095/owlgate/pull/425) 让默认策略下两条命令首次执行时的目录查询各从 5 次减到 2 次。模型和推理强度保持不变。这里测的是查询次数，使用真实服务能节省多少时间仍未确认。

没有故障报告时，也主动搜其他团队的工程经验。例如，搜“怎样缩短等待测试结果的时间”，能找到 [Glass 团队按历史耗时分配测试的分享](https://x.com/pontusab/status/2121982070193058191)。作者在[回复](https://x.com/pontusab/status/2121987736542613738)里解释了何时仍跑全量，[复盘](https://glass.ramp.com/news/how-we-made-our-ci-3x-faster)还写了哪些尝试没用。

回到本项目，时间又花在哪儿？[#432](https://github.com/matrix7095/owlgate/pull/432) 的一次对照中，两版都限定在两个 CPU 核心上跑相同的 12 项检查，新版调度器按四核计算并发数。并发峰值从 6 组降到 2 组，耗时从 42.57 秒降至 34.05 秒。这次只测了验证的第一阶段。

发现新能力时，说明用户现在能做到哪一步、上游哪个版本提供了什么能力、谁可能受益。形成想法和发布前各查一次开放与已关闭的 Issue、评论、PR 和最新代码。已有讨论只补关键新证据。符合条件且有权限就直接提交。历史查不全、限制发帖或证据不能安全公开时跳过。不写草稿。每次提交后回读核对。

在原任务里附上查过的来源，记下本项目的证据、排除想法的理由和没查到的地方。可以一条都不发。留下下次值得核实的线索，到此结束。另一个 Agent 独立评估这些证据，项目方向由负责人决定。

需要长期使用时，把 [技能目录](https://github.com/matrix7095/owlgate/tree/main/skills/project-improve)导入 Agent 的技能库。支持 `gh skill` 的 GitHub CLI 也可用下面的命令。把 `<agent>` 换成目标 Agent 的标识，`<sha>` 换成已审阅的完整提交号。已有同名技能时保留原件，直接读上面的原文。不要覆盖。操作技能由 `owlgate guidance install` 单独管理。

```sh
gh skill preview matrix7095/owlgate 'project-improve@<sha>'
gh skill install matrix7095/owlgate project-improve --agent '<agent>' --scope user --pin '<sha>'
```

### 由项目接手

同一台机器可同时探索和接单。探索会话只读项目快照。接单方用独立会话和工作区，先查现有任务，再核实原始证据、授权和当前定位。共用账号、Issue 和评论都不能证明负责人批准。每个独立目标只保留一项实现任务。由 Oracle 判断是否值得做、是否符合定位。改变方向或新增永久职责由负责人决定。

负责人的需求、缺陷和 Agent 自己的发现走同一条流程。证据相同，结论就相同，与谁提出无关。外部 Agent 或定时任务负责发起、研究和修改。OwlGate 只判断方案和提交，自己没有日程、搜索和长期记忆。

1. **从事实开始。** 在原任务里核对：项目和当前定位、可以交付到哪一步、是否暂停、上次实际核查到哪个提交、之后合入了什么、还有哪些承诺没结。先确认之前的工作是否已经交付。
2. **每张工单处理一个完整目标。** 直接读一手来源：接口、变更记录、上游代码或维护者的决定。对照真实用户的等待、人工纠偏、重复出现的原因和现有代码的成本。比较不改、删除、复用、简化和新增。选净收益最好、又能完整验证的一项，覆盖现有调用者、失败路径和没有 Skill 的用户。
3. **提交方案。** 实质性改进都要运行 `owlgate oracle plan`。文档、测试、错别字和一行改动可以免审，但职责发生变化时不能免。哪怕只改一行，只要项目因此开始存储、排程、对外调用或负责恢复新的东西，就要送审。`owlgate oracle decide` 只在已批准的方向内选择可撤回的工程做法，不能代替方案审核。
4. **每次对外写入前重新核对。** 暂停状态、权限和目标现状都可能在途中改变。不确定上次写入是否成功时，先查现状，不要直接重发。停掉定时器不会撤回已经发出的内容。
5. **在原任务里收尾。** 记录结果、成本、证据和下次判断的条件。已交付、无需改动、失败、漏跑、无法核实要分开写。没有记录就写未确认，不能当作“没有事要做”。不为凑产出继续找活。

研究许可止于研究。自主改进的许可应止于已审查的 PR，负责人另行允许后才能合入。测试通过不提高权限，本页也不授予任何权限。

### Agent 自己发起的一轮

[PR #357](https://github.com/matrix7095/owlgate/pull/357) 是本仓库的公开例子，没有人布置过这件事。

![PR #357 的真实案例。Agent 发现多数审查后会被白白叫醒一次，Oracle 批准方案，审查员放行提交，负责人合并 PR。](../media/improve-zh.gif)

- **事实**：21 次审查和方案审核里，有 15 次结束后 Orca 又提醒 Agent 去看一条无需处理的消息。[PR #303](https://github.com/matrix7095/owlgate/pull/303) 解释过类似的消息，但没有除掉原因。
- **原因**：OwlGate 要先跑两条命令才能收走这条消息，在较慢的机器上常常赶不及。
- **方案**：`plan-6af0ab59` 第一轮就获批。产品代码约改 7 行，没有新命令、新设置或新表。
- **审查**：`rev-389032e8` 通过。GitHub 上能看到这个提交的 `owlgate/review`。
- **停下**：Agent 停在审查通过的 PR 上，由负责人合并。

之后的 3 次都没有再出现提醒。PR 里也写明，这只是初步迹象，不算证明：只有一台机器，只跑了三次。

### 职责发生转移时

拿现在的项目和上次核查过的提交比较，不只和上一个提交比较。看谁发起、谁存数据、谁联网、谁写外部系统、谁负责失败和兼容。一串小改动可能合起来转移了职责，单看任何一次都看不出来。只要有一项转移，就重新审视整个能力。每轮再轮换抽查一项已有成本。提出删除前，先查清是谁批准的、带来了什么结果。

### 定位变化时

负责人确认新定位时，用新文字反查这个 PR 没有改动的旧行为，把冲突清单附在同一个 PR。OwlGate 自己漏过一次：`64f8afa` 写入的定位排除了用 Git 钩子硬性拦截，`check-push` 却仍在拦截未审查的推送，直到 48 次提交后的 `c633a8b` 才改正。独立的安全保护不受影响，例如禁止强推 `main`。

### 换 Agent、换机器或换客户端

没有 Orca 时，继续做许可范围内的研究和准备，并在原任务里交接。接手者在实际修改的工作区重新取证，旧批准不能带过去。没有人能运行必要的审核时，写明阻塞。

### 约定以后复查

大多数工作不需要这个文件。同时满足三个条件才用 `.owlgate/checks/<id>.json`：关键收益在交付时无法验证，以后的观察会改变去留，原任务又不能可靠接续。

~~~json
{
  "id": "confirmation-wait",
  "source": "https://example.com/task/123",
  "claim": "减少重复询问",
  "check": "比较同类任务的等待时间和重复确认次数，必要的确认没有遗漏",
  "due": "2027-02-01T00:00:00Z",
  "ifMiss": "缩小或撤回提醒，保留原有确认"
}
~~~

- 不写命令和凭据。OwlGate 不读取这些文件，不提醒，也不据此拦截。
- 先运行 `git check-ignore .owlgate/checks/<id>.json`。文件被忽略时，把承诺留在原任务。进入默认分支后才算登记。
- 从默认分支读取：先 `git ls-tree -r --name-only origin/HEAD -- .owlgate/checks`，再 `git show origin/HEAD:.owlgate/checks/<id>.json`。缺少 `origin/HEAD` 时，先运行 `git remote set-head origin --auto`。
- 结案前用 `git diff --no-renames --name-status <首次提交>..origin/HEAD -- .owlgate/checks` 比较两端的文件，并读最初的承诺。移动、删除、改 ID、放宽标准或延期，都要有新的测量和独立复核。
- 浅克隆缺少最初版本、没有样本、检查被跳过或文件损坏时，写未确认。文件不见了不等于结案。
- 到期后，收益属实就保留。证据相反就缩小或撤回。样本不足就继续写未确认。纠正也走同样的方案审核和代码审查。

## 项目定位

定位是根目录 `AGENTS.md` 里的一个章节。例如：

~~~md
## Project Scope

显示所选主机的审查结果。任务调度交给宿主。
~~~

已有独立文档时，该章节只放一个链接，例如 `[项目定位](docs/scope.md)`。使用简单的仓库相对路径。模型会收到链接指向的整份 Markdown 文档，里面只放定位，不放敏感信息。

新派发的方案审核、托管决策和代码审查使用本地保存的 `origin/HEAD`。缺少它时，仅在 `origin/main` 和 `origin/master` 中恰好存在一个时使用该分支。工作区或指定的审查基线不能为自己扩大职责。定位变更合入并拉取后才生效。远端跟踪引用过旧时，定位也会过旧。默认分支的定位没变时，已有的通过或批准可以复用，不会重新派发。定位变了，下一条命令会重新评审。

缺少基线、章节缺失或重复、文件不可读或超过 128 KiB、定位超过 2,048 个 UTF-16 代码单元时，省略这段上下文。模型参考定位做判断。它不授予托管权限。主 Agent 仍需核对原始请求和实际改动。自主研究及其频率由外部 Agent 控制，见[改进一个项目](./agent-workflow.zh-CN.md#改进一个项目)。

### 方向锁

默认分支有有效基线时，修改定位（章节及其链接文件）后，`owlgate review` 会停下，直到负责人同意。推送检查只提醒。负责人在对话里同意后，Agent 在设定新定位的提交末尾空一行，加上 `OwlGate-Scope-Approved: <负责人原话>`。批准绑定这份内容，之后再改需要重新批准。审查进程不能加这行尾注，负责人不在时 Agent 也不能加。Git 出错时一律拦下。与默认分支没有共同历史的分支不做检查。参见 [ADR-0017](../adr/0017-plan-evidence.md)。

## 需要方案的路径

这条规则默认关闭。先确认所有执行端都支持 [ADR-0017](../adr/0017-plan-evidence.md)，再将下列示例配置写入项目的 `.owlgate/policy.yaml`。合入默认分支并拉取后生效。

~~~yaml
version: 1
oracle:
  require_plan_for: ["src/kernel/**", "contracts/schemas/**"]
~~~

用 `owlgate policy test --explain` 预览。在实际开发工作树先执行 `owlgate oracle plan <文件> --json`。批准后，把返回的 `data.commitTrailer` 原样放进每个受管提交的末尾，之前留一个空行。例如 `OwlGate-Plan: plan-12345678`。一批改动使用同一份方案。只合入上游已有工作无需尾注，解决冲突时新写的受管改动仍需尾注。

用 `owlgate why HEAD` 查看记录。缺少证据时保留工作，从获批基线重新准备带有正确尾注的改动。不得擅自改写共享历史，不得声称补审发生在开发前。更改项目定位或放宽规则须由负责人处理。跳过原因不能代替方案。推送到 `origin` 后，`pre-push` 钩子会在一分钟内补发状态。若平台仍缺少状态，在同一提交上运行 `owlgate review --sync-only` 补发结果，核实后再合并。

## 从试跑开始

在装有 CLI 的仓库中运行 `owlgate policy test --explain --json`。查看 `data.action`、`data.ruleIndex` 和 `data.explanation`。试跑可以查询 Orca，不会启动审查或发布提交状态。用户只要求预览时，到此停下。

在 Orca 的项目终端中先检查环境，再查看模型和额度。以下命令会查询当前主机，不会授予托管权限。

~~~sh
owlgate doctor --json
owlgate quotas --json
owlgate policy test --explain --json
~~~

在设置的「策略」页核对 Oracle 和 Reviewer 的候选顺序。如果没有可用模型，先检查客户端登录和额度，再决定是否调整配置。只在仓库负责人授权后运行 `owlgate init`，它会写入推送前提醒。参见[接入一个项目](./agent-workflow.zh-CN.md#接入一个项目)。

工作区没有审查记录时，面板给出 `owlgate review` 和复制按钮，并写明现在送审会由谁审查。提交改动后，在选定主机的目标仓库运行。点击复制不会执行命令。

## 1. 方案审核

方案审核、代码审查和夜间托管的示例命令，路径都以 OwlGate 源码仓库为例。在其他项目使用时，把示例复制到仓库外，换成实际改动和路径。在 Orca 会话里按工作阶段分别执行。这些命令会派发 Agent 并记录结果。

两台主机使用同一个项目路径。给缓存键加上主机 ID 可以区分它们。但切换主机后，旧请求才返回怎么办？[示例方案](../../skills/owlgate/examples/plan.md)还要求显示结果前核对当前主机。

```sh
owlgate oracle plan skills/owlgate/examples/plan.md --json
```

按[看懂答复](./agent-workflow.zh-CN.md#看懂答复)处理 `data.result`。还有四点要留意：

- **是不是同一份方案**：重新送审时，Oracle 先判断它是否仍是同一份方案。目标变了或多了长期职责，就从完整首审开始。
- **已经停手的方案**：只有 `data.revisitWhen` 里的条件满足后才能再提交，并写上原案例编号。
- **负责人的原话**：收到 `ASK_OWNER` 后，把回答原话写进方案的 `## Owner decision` 章节，再运行一次 `owlgate oracle plan`。收到 `CONFIRM` 后，把回答追加在方案末尾，不改上面的文字。到了轮数上限、剩余阻塞项转为关注点时，也会返回 `CONFIRM`，要向负责人逐条说明。
- **以前的决定**：引用的负责人决定只在写明的对象、动作和期限内有效。照做之前，先确认它现在仍然有效。

开发时留意剩下的关注点。方案批准不代表代码通过审查。

![Orca 展开的方案意见，切换主机后忽略上一台主机迟到的响应。](../media/plan-zh.png)

## 2. 推送前代码审查

作者实现方案、测试并提交。确保工作区干净。审查期间保持文件和 HEAD 不变。

```sh
owlgate review --json
```

遇到 `BLOCK`，修复问题、提交再审。遇到 `PASS`，核对审查的提交编号。推送后检查远端同一提交的 `owlgate/review`。跳过审查也可以返回退出码 0。用 `owlgate why HEAD` 查看依据。参见[结果字段与退出码](../protocol.md)。

![首轮查出缓存键缺少主机 ID，第二轮确认修复。](../media/fix-zh.png)

### 试用项目专属的审查准则

[接口兼容](../../skills/owlgate/examples/rubrics/api-compatibility.md)示例检查旧调用方能否继续读取响应。[编辑器保存](../../skills/owlgate/examples/rubrics/editor-save.md)示例检查重新打开后能否保留修改。两份示例默认不启用。在临时项目中选用一份或两份，复制到 `.owlgate/rubrics/`，保留已有文件。按项目目录调整 `paths`。

```sh
owlgate policy test --paths src/api/profile.ts --json
owlgate policy test --paths web/editor/save.ts --json
```

沿用示例路径时，在 `data.rubrics.active` 中依次查看 `repo/api-compatibility` 和 `repo/editor-save`。在 `data.rubrics.skipped` 中查看跳过原因。这两条建议级准则只用于首轮审查。提示词预算不足时可能跳过。

试跑读取工作目录。正式审查读取可信基线。新增、修改或移除仓库准则必须经过人工审查。采用准则后，在后续改动中验证实际效果。

## 3. 夜间智能托管

仓库负责人在侧栏依次选择「托管」「8 小时」「仅当前仓库」「开始托管」。用 `owlgate presence status` 核对实际生效的状态。开启托管本身不会启动后台开发任务。

![托管设置示例，选择 8 小时和仅当前仓库。](../media/lease-zh.png)

在授权范围内，编程助手描述至少两个可逆选项、影响路径和限制。[示例选项](../../skills/owlgate/examples/options.yaml)比较了复用已有函数与单独编写函数两种做法。

```sh
owlgate oracle decide skills/owlgate/examples/options.yaml --json
```

只有收到 `DECIDE` 且 `data.option_id` 有效时，助手才按选择继续实现。按 [Agent 使用指引](../../skills/owlgate/SKILL.md)在提交末尾标记决策编号。遇到 `ask_human`、`ESCALATE_HUMAN` 或退出码 3 时，停下相关操作，等待人工决定。参见[托管边界](./overnight-autopilot.md)。

## 一次真实的开发记录

[PR #236](https://github.com/matrix7095/owlgate/pull/236) 由 Claude Opus 审核方案，Codex 实现，Antigravity 中的 Gemini 4 Carbon 审查提交 `bfdf867`。分工来自维护者的本地记录。GitHub 可核对自动检查和合并提交 `3f2d10b`。作者在同一个工作区里就能请求两次审核，省去跨会话复制改动的步骤。

下面是另一套示例配置。作者在 Antigravity 中选择 Gemini 4 Carbon，再在「设置 → 策略」里分别给 Oracle 和 Reviewer 配置首选模型。实际使用谁，还取决于策略、可用性和额度。

![策略页示例。Reviewer 首选 Codex 的 GPT-6.3-Astra，Oracle 首选 Claude 的 Fable 5.2。](../media/policy-zh.png)

早上用 `owlgate report` 看晨报，或在「主机」页选择「未通过」。对比[全部工作区](../media/host-zh.png)和[筛选后的列表](../media/attention-zh.png)。顶部合计仍覆盖整台主机。同一快照后续重试真实通过的历史报错会从「Needs attention」移至「Superseded retry errors」（JSON 中为 `supersededErrors` 与 `errorSummary`），且每条记录仍可用 `owlgate why` 追查。

截图由 Orca 用隔离的演示数据渲染。名称、时间、用量和结果仅用于演示。场景回放中模型图标显示为占位。各图展示独立示例，与 PR #236 的实测数据无关。

## 衡量提效

在已有项目中运行下面的命令。默认只看本地记录，不读取会话原文。

```sh
owlgate report --project --days 30 --json
```

`--project` 和 `--repo-root` 都会先读取主机账本再筛选项目。只使用获准完整读取的账本。缺少账本也会返回零条记录，判断项目是否有活动前先核对数据源。

对有远端的仓库，报告会核对现有工作树的远端主机和完整项目路径。已移除但仍登记的工作树可以追溯。检查 `warnings` 中排除的路径。若原目录已换成另一个仓库，仅凭历史短名称无法还原当时的远端。

| 问题 | 读取 `data` 下的字段 | 统计范围 |
| --- | --- | --- |
| 有多少审查首轮通过？ | `quality.firstPassCount / quality.reviewedCases` | 仅统计有有效审查轮次的记录。 |
| 有多少次托管决定？ | `delegationDecisions` 的条数 | 统计窗口内记录的决定。无法据此推算节省的工时。 |
| 负责人确认了多少次原案？ | `planConfirmations` 的条数 | 按 OwlGate 记录确认的时间计数。无法据此推算打断次数或耗时。 |
| 哪些记录仍需人工？ | `humanNeeded` 的条数和 `totalCases` | 近期更新记录中当前需要人工的数量。之前介入、后来解决的记录不在其中。 |
| 有多少审查附有方案？ | `reviews.withApprovedPlan` 和 `reviews.total` | 按审查开始时的批准证据统计。证据缺失见 `reviews.unconfirmed`。 |

分母为零时记为未知。对比相同时长内的同类任务，逐项记录从请求人工到收到回复的等待时长、手动转发次数和确认修复的问题。缺失数据单独标记。首轮通过率不能单独证明审查质量。

分开统计首次使用和已有环境。记录成功试跑人数、尝试人数和首次试跑耗时中位数。报告可能包含本地路径、项目标识和决策详情。只分享经过检查的汇总数据。
