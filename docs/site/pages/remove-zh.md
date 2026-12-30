<!-- 分别移除 Agent 指引、Orca 插件和仓库提醒。清理前先确认保留哪些审查历史和项目设置。 -->

# 移除 OwlGate

[English](./remove.md) · [首页](./index-zh.md)

先确定要停用什么。暂停审查、移除接入和删除历史记录的影响各不相同。改动前逐一核对涉及的主机和仓库。

## 暂停新的审查

负责人可以用 `owlgate pause` 暂停派发新的方案审核和代码审查。已经运行的任务可以继续完成。`owlgate resume` 恢复派发。已有定时任务仍由外部调度器管理。

## 只移除接入

1. 在每台要断开接入的主机上，选择「Agent 接入 → 全部移除」，或执行 `owlgate guidance uninstall`。另行管理的指引要单独核对。
2. 在 Orca 中卸载插件。单独安装的 CLI 由原安装工具管理。保留其他工具管理的程序和符号链接。
3. 检查仓库 `pre-push` 配置。只移除 OwlGate 的条目，保留其他钩子。停用状态上报前，先和仓库负责人核对必需检查。
4. 默认保留审查历史。删除本地记录是单独的不可逆决定。删除前核对归属、授权和备份需要。

确认其他钩子仍能工作，保留的历史仍能读取。[清理细节（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#uninstalling--cleaning-up) · [重新接入](./setup-zh.md)
