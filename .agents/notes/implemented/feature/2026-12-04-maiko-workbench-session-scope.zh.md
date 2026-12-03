# Agent Note：工作台界面作为同一个 Session 作用域切换

状态：已实现

[English](2026-12-04-maiko-workbench-session-scope.md) | 中文

## 问题

MAIKO 要求每个项目下的 Session 行同时切换可见文档、Changes、上下文和对话。如果壳只改变高亮行，却继续显示另一个 Session 的内容，不仅无法使用，还可能把写入或 review 路由到错误工作区。MAIKO 增加导航状态前，必须先从源码确认 DSH 是否已经有唯一选择契约。

## 决策

复用 DSH 的 `mainView` Session reference 作为工作台唯一选择。`UiWorkspaceService.openSession` 使用 `conversation` facet 保留目标，发布为当前选择，在交接后释放前一个主 reference，并让布局返回 Conversation。MAIKO 不增加另一份“当前项目”或“当前聊天”存储。

Conversation 正文、Changes 等头部工具和右侧 Sidebar 文档正文都声明为 Session scope。SidebarRight 为每个 Session id 保存一份 surface，并随屏幕上的 Session 切换已挂载 surface。返回最近 Session 时会复用已有 binding；Conversation facet 恢复，同时右侧文档 Tab、文档状态和导航仍归该 Session 所有。

## 源码确认

- `ui-workspace` 拥有 `mainView` 的 retain/release 交接和最近视图 binding 复用。
- `ui-conversation` 把视图、Session 正文、composer 和头部子项声明在 Session 或 Session-maybe scope 下。
- `ui-sidebar-right` 把 `rightbar.session` 及其文档正文声明在 Session scope 下，并为每个 Session id 保存独立 surface。
- `ui-sidebar-documentpreview` 在该 Session 作用域的右侧 Sidebar seat 下注册文档正文。
- `ui-deliverables` 在 `conversation.session.header.utilities` 注册 Changes，因此事件投影、摘要 URL 和 review 地址使用同一个 Session binding。

## 考虑过的替代方案

**增加一份由 MAIKO 管理的“当前项目”或“当前聊天”存储。**这会在 DSH 的 `mainView` reference 之外建立第二个选择权威。交接或恢复期间，高亮行、Conversation 界面、右侧 Sidebar Tab 和 Changes 操作可能彼此不一致，恰好造成这项工作需要避免的故障。

**根据项目 id 重新挂载所有工作台界面。**每次点击行都重建 Conversation 和文档状态，会丢弃 DSH 已经保留的每 Session binding 与 SidebarRight 布局，也会让后台保留和快速返回更难实现，却没有改善所有权。

**只测试模拟出来的数量变化。**仅在组件层断言数量，不能证明摘要请求和 review 地址使用新选中的 Session。因此回归场景使用两个真实 Session binding，同时检查显示数量和打开供 review 的 resource。

## 验证

真实 Deliverables Loader 场景现在保留两个拥有不同 `workspace/changes` 日志的 Session，在它们的真实 binding 之间切换同一个已渲染头部，并证明数量、摘要请求、所选文件名和 review resource 都跟随当前 Session，切回时也正确恢复。

现有聚焦套件提供组合契约的其他证据：Workspace 测试证明 `openSession` 使用 Conversation facet 保留 `mainView` 并复用最近 binding；Conversation assembly 测试证明可见正文跟随该 reference；SidebarRight seat 与 controller 测试证明不同 Session 保留独立 Tab 布局，而且到达的 Session 会在 effect 打开文档前成为 mounted Session。完整浏览器回放仍受 B-002 阻塞。

## 结果

MAIKO 从 DSH 现有所有权获得所需同步切换，不在壳里复制状态。后台 Session 可以继续保留以便快速返回，但不能成为命令或 review 目标，因为可见操作始终通过前台 Session scope 解析。
