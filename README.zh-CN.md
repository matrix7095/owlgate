# <img src="./assets/icon.png" alt="" width="44" height="44"> OwlGate

> [English README](./README.md)

**开工前审方案，推送前查代码。夜里遇到小决定，工作也能继续。**

OwlGate 是编程 Agent 和你之间的决策关口。在 Orca 里，你已经在用的 Claude Code、Codex 和 Antigravity 互相审方案、查提交，只有该由你定的事才交给你。

Reviewer 发现缓存键缺少主机 ID，作者修复，第二轮审查核实了改动：

![审查示例。Oracle 批准方案，Reviewer 拦截首次提交，作者修复后通过复审。](./docs/media/review-zh.gif)

| | 做什么 | 从这里开始 |
| --- | --- | --- |
| **方案审核** | 写代码前找出遗漏 | `owlgate oracle plan plan.md` |
| **代码审查** | 推送前由另一个 Agent 检查每次提交 | `owlgate review` |
| **智能托管** | 在你设定的范围内，小决定不再卡住 | `owlgate presence status` |

托管只覆盖你授权的仓库和时长，到期自动停止；高风险决定仍然等你确认：

![夜间托管示例。用户仅给当前仓库开启 8 小时托管。Oracle 选择复用现有函数，编程助手继续写测试。](./docs/media/delegation-zh.gif)

## 快速开始

需要 Node.js 24+，以及装好编程 Agent 的 Orca 1.4.292+。

```sh
npm install -g owlgate
owlgate guidance install
```

然后在你的仓库里对 Agent 说：*用 owlgate 技能为这个项目设置 OwlGate。* 想自己动手？运行 `owlgate init`，提交后再运行 `owlgate review`。

固定版本安装：

```sh
npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v4.12.8.tar.gz
```

## 了解更多

[使用指南](./docs/guide/usage.zh-CN.md) · [文档站](https://matrix7095.github.io/owlgate/index-zh.html) · [命令索引](./docs/guide/usage.zh-CN.md#命令索引) · [Orca 侧栏](./docs/guide/usage.zh-CN.md#orca-插件面板) · [Agent 使用指引](./skills/owlgate/SKILL.md) · [参与开发](./CONTRIBUTING.md) · [安全](./SECURITY.md) · [MIT 许可证](./LICENSE)
