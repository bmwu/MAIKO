# Agent Note: 工作台成为显式导航目的地

状态：已实现

[English](2026-12-04-maiko-workbench-navigation.md) | 中文

## 问题

Conversation 和 Workspace 浏览器过去只能通过“未选中任何全局面板”的状态到达。用户可以通过具名行打开插件或自动化任务，但回到主要的文档与对话工作区时，必须选择一个 Session 或新建会话。MAIKO 在知识和 AI 面板接入前，需要先有一个稳定的一级“工作台”目的地。

## 决策

`SidebarRoot` 始终在已注册全局面板之前渲染本地化的**工作台**行。`activePanelId` 为 `null` 时它恰好处于选中态，选择它会调用已有布局 seam `selectPanel(null)`。这会复用 DSH 的 Conversation owner、当前 Session、响应式图标栏、焦点行为、Tooltip 与选中行样式，不会另造路由或新的主面板。

该行使用共享的 Layers 轮廓图标，并与已注册面板行共用展开态 16px、收起态 18px 的图标几何。它不能被取消固定，即使没有插件面板注册也始终存在，因此可选功能重载时主要目的地不会消失。

## 考虑过的替代方案

**继续让工作台保持隐式。** 保留没有可见行的 `activePanelId === null` 可以维持上游行为，但用户从全局面板返回时没有稳定入口，而且产品的主要目的地在结构上会与其他所有目的地不同。

**创建第二个工作台主面板。** 单独的 keyed 面板会重复 Conversation 与 Workspace 的所有权，把 Session 导航拆成两条路，并丢弃 `selectPanel(null)` 已提供的响应式与生命周期行为。

## 验证

侧边栏组件测试以场景描述并覆盖：无面板状态、面板延迟注册与注销、展开和收起渲染、选中语义、收起态 Tooltip、locale 切换、埋点排除、全局面板选择，以及通过 `selectPanel(null)` 返回 Conversation。已有的固定、注销与侧边栏根组件场景继续保留在聚焦测试中，渲染后的外壳快照固定展开、收起、中文与 Windows 顶栏标记。完整 GUI 测试清单已通过。组装后的 Web replay 已尝试，但根构建因受支持的本地 Node 运行时缺少 Node-API 头文件而在 Web build 之前停止；`MAIKO_BLOCKERS.md` 的 B-002 记录了准确的重跑验收条件。

## 后果

即使没有已注册的全局面板，导航 landmark 也会存在，并只包含工作台一行。功能面板在该固定行之后的排序保持不变。本次增量仍把 Workspace 与 Session 浏览器挂载在导航下方；后续 MAIKO 上下文面板可以复用侧边栏已声明的席位，不需要替换外壳。
