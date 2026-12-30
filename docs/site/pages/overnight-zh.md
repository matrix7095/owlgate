<!-- 当两种可撤销方案难分高下时，按仓库和时长委托技术取舍。改变方向或扩大授权仍由负责人决定。 -->

# 限时委托技术取舍

[English](./overnight.md) · [首页](./index-zh.md)

委托只为正在工作的 Agent 处理取舍。它不会启动编程会话。先核对证据。若已有方案能满足需求，直接复用。只有两种已获授权且可撤销的方案仍然难分高下时，才需要委托。

## 选定范围和时长

例如，可以在侧栏选择「托管 → 8 小时 → 仅当前仓库 → 开始托管」。手动委托在到期或撤销时结束。新增职责、改变产品方向、高风险动作和扩大权限仍由负责人决定。

用下面的命令检查当前状态。

```sh
owlgate presence status
```

手动委托到期后，其他已经配置的时段或脚本规则可能继续生效。行动前核对实际状态。从有次数限制的旧版升级时，留意 `lease_requires_renewal`。

## 遇到取舍时

根据当前选择改写 [options.yaml（英文）](../../../skills/owlgate/examples/options.yaml)。

在选项文件里写明共同目标、约束、影响的路径和命令。每个选项都附上证据和撤销方法。下面的命令可能启动 Oracle。请在当前会话中换成自己的文件。

```sh
owlgate oracle decide <options-file> --json
```

只有退出码为 `0`、`data.result` 为 `DECIDE` 且 `data.option_id` 属于提交过的选项时才能继续。记录选择和回滚办法。遇到 `ask_human` 或 `ESCALATE_HUMAN`，暂停相关操作。一次决定不会变成长期授权。

<a id="why-a-choice"></a>

## 早上起来，怎么看昨晚的决定？

把晨报给出的编号填进 `owlgate why <decision-id>`。已经做出且有记录的决定，可以查到选择、理由、复查状态和已记录的撤销办法。你随时可以介入。

[看懂答复](./agents-zh.md#read-the-answer) · [核对记录](./report-zh.md)
