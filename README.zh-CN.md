# <img src="./assets/icon.png" alt="" width="44" height="44"> OwlGate

> [English README](./README.md)

**推送前，让另一个 Agent 检查你的提交。**

OwlGate 是编程 Agent 和你之间的决策关口。在 Orca 里，你已经在用的 Claude Code、Codex 和 Antigravity 互相检查，只有该由你定的事才交给你。

```sh
orca plugin install matrix7095/owlgate
```

[开始设置](#快速开始) · [插件主页](https://orca.dev/plugins/matrix7095/owlgate)

**它在本仓库拦下的一个 bug。** 在 [PR #178](https://github.com/matrix7095/owlgate/pull/178) 里，Antigravity 改了 OwlGate 解析命令参数的方式。改动之后，`--skip false` 会被当成 `--skip`，也就是跳过审查的开关。Codex 拦下提交，作者修好解析器，Codex 复审通过后才合并。

![PR #178 的真实案例。Claude 批准方案，Codex 拦下把 --skip false 当成跳过的提交，修复后通过复审。](./docs/media/review-zh.gif)

<sub>PR 正文记录了 `plan-91430eca` 和 `rev-8105e16b` 两个案例。作者所用的 Agent 和首轮拦截来自我们本地的审查记录。</sub>

| | 做什么 | 从这里开始 |
| --- | --- | --- |
| **代码审查** | 推送前由另一个 Agent 检查提交 | `owlgate review` |
| **方案审核** | 写代码前[判断范围和收益](./docs/guide/agent-workflow.zh-CN.md#一轮改进) | `owlgate oracle plan plan.md` |
| **智能托管** | 在你设定的范围内，小决定不再卡住 | `owlgate presence status` |

托管只覆盖你授权的仓库和时长，到期自动停止；高风险决定仍然等你确认：

![夜间托管示例。用户仅给当前仓库开启 8 小时托管。Oracle 选择复用现有函数，编程助手继续写测试。](./docs/media/delegation-zh.gif)

## 快速开始

需要 Node.js 24+，以及装好编程 Agent 的 Orca 1.4.292+。

1. 运行 `orca plugin install matrix7095/owlgate`。Orca 会显示来源、申请的权限和指纹。核对后如果信任，就运行 Orca 给出的批准命令。
2. 按 `Mod+Alt+G` 打开 OwlGate。面板提示时点「安装 CLI」，再到「设置 → 主机与系统 → Agent 接入」点「一键安装」。
3. 在你的仓库里对 Agent 说：*用 owlgate 技能为这个项目设置 OwlGate。* 想自己动手？运行 `owlgate init`，提交后再运行 `owlgate review`。

**不用侧栏**，只安装 CLI：

```sh
npm install -g owlgate
owlgate guidance install
```

固定版本安装：

```sh
npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v5.1.3.tar.gz
```

## 了解更多

[使用指南](./docs/guide/usage.zh-CN.md) · [文档站](https://matrix7095.github.io/owlgate/index-zh.html) · [命令索引](./docs/guide/usage.zh-CN.md#命令索引) · [Orca 侧栏](./docs/guide/usage.zh-CN.md#orca-插件面板) · [Agent 使用指引](./skills/owlgate/SKILL.md) · [参与开发](./CONTRIBUTING.md) · [安全](./SECURITY.md) · [MIT 许可证](./LICENSE)
