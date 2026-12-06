# owlgate

面向 [Orca](https://orca.dev) 的实证多智能体代码门禁与夜间托管系统。

> **当前版本**：`0.1.0`（MIT 公开开源）— M0（稳定性骨架）、M1（内核、4 门禁、4 托管平台适配器、工作树池、复现隔离与全部 CLI 命令）、M2（Orca 插件 worker、驾驶舱面板、`.owlgate` 裁决编辑器）与 M3（双语文档与 G1–G5 验收）均已上线，由免费 GitHub Actions 跨平台矩阵（Linux / macOS / Windows × Node 24 / 26）与 TLA+ TLC 自动校验。

## 60 秒快速开始（零必填配置）

需要 Node.js `>= 24.0.0`（直接使用内置 `node:sqlite` WAL）。

```sh
npm ci
npm run build
node bin/owlgate.mjs init --json
node bin/owlgate.mjs doctor --json
node bin/owlgate.mjs submit --json
```

完整上手步骤见 [快速开始指南](docs/guide/getting-started.md)。

## 核心能力

- **跨平台签名证明与三级防线**：用标准 Git 附注标签 `refs/tags/owlgate/attest/<head_sha>` 与 RFC 8785 规范化 HMAC-SHA256 签名，按实际探测结果自动选用 `server` / `receive` / `detect` 防线（`INV-11`）。
- **四类代码托管平台内置适配**：`github`、`gitlab`（含自部署 CE/EE）、`gitea`（含 Forgejo）与 `generic-git`（裸仓 / `pre-receive`）。
- **双工作树实证复核（`INV-15`）**：带 `repro` 的 P0/P1 阻断项由内核在 `.owlgate/pool/{a,b}` 独立工作树上对比运行 `base` 与 `head`，原有失败降级为跟进项，无法复现的直接丢弃。
- **确定性 L2 红线（`INV-02`、`INV-03`、`INV-18`）**：`policy/l2-rules.yaml` 与「放宽门禁」配置变更确定性判为 L2，模型只能升级、不能降级。
- **夜间托管与晨间 `ketchup`**：离线窗口自动代理可逆 L1 分叉并附回滚方案，L2 一律停下等人；次晨输出符合 Schema 的 `ketchup` 简报、TSV 决策记录与按 P13 层级排序的 `insights`。
- **Orca 驾驶舱插件（M2）**：右侧栏 360 px 驾驶舱（`总览` / `运行` / `记录` / `设置`）、免 SSH 远端分帧同步通道（`--frame` + SHA-256）、`agent.tool.before` 客户端提前拦截与 `.owlgate` 宽屏裁决视图。

## 文档索引

- [English README](README.md)
- [快速开始指南](docs/guide/getting-started.md)
- [托管平台与服务端防线配置](docs/guide/forges.md)
- [夜间托管与晨间摘要](docs/guide/overnight-autopilot.md)
- [扩展开发指南（1 目录 + 1 PR）](docs/guide/extending.md)
- [系统架构](ARCHITECTURE.md)
- [安全不变量（INV-01 ~ INV-22）](docs/invariants.md)
- [规则与执行者表](docs/rules.md)
- [稳定级别与平台矩阵](docs/stability.md)
- [通信协议与分帧格式](docs/protocol.md)
- [依赖白名单与选型说明](docs/dependencies.md)
- [ADR-0001](docs/adr/0001-architecture-and-decisions.md)
- [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [安全与应急流程](SECURITY.md)
