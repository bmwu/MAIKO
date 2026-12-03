# Agent Note: 全局面板拥有各自的侧栏上下文

状态：已实现

[English](2026-12-04-maiko-panel-context-sidebar.md) | 中文

## 问题

DSH 会在每一个全局面板入口下方渲染 Workspace 与 Session 浏览器。选择插件或自动化任务后，主栏已经替换，侧栏却仍保留工作台项目树。MAIKO 的知识、定时任务和 AI 入口都需要自己的上下文列表或树；如果所有入口继续共用一个项目浏览器，就会把无关导航混在一起，重复静态原型中已经发现的结构问题。

## 决策

侧栏声明一个 root 作用域的 keyed `sidebar.panel.context` 席位。功能可以使用与 `sidebar.panellist` 和布局 keyed `main` 席位相同的 id 注册上下文组件。`SidebarRoot` 读取已有的 `activePanelId`：`null` 时渲染 `sidebar.workspaces`，面板 id 则只渲染与之匹配的上下文注册项。没有注册项时，上下文区域有意保持为空。

两条上下文路径都接收已有的 `SidebarSectionOwnerProps` 与 `useSectionScroller` hook context。因此知识树或任务列表会继承相同的展开/收起状态、展开操作、有界视口与滚动交接，不需要另造侧栏，也不需要导入 Workspace 浏览器。

## 验证

apply 测试固定新的 keyed 声明，并证明它的滚动注入与工作台浏览器使用同一契约。组件场景证明工作台只渲染项目，选中面板会移除该项目树，并把面板 id、展开状态和 keyed context 传给替代组件。提交前仍需要通过完整侧栏测试、GUI 清单、类型检查、lint、locale gate 与约束；组装 Web replay 继续按 `MAIKO_BLOCKERS.md` B-002 延期。

## 后果

选择全局面板后，不会再意外保留工作台项目。现有全局面板如果没有注册侧栏上下文，下方区域会保持为空，直到 MAIKO 为其提供内容。后续知识、定时任务与 AI 包可以独立拥有自己的树或列表，同时共享外壳的宽度与滚动行为。
