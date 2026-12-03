# Agent Note：知识目录复用 Workspace 的监听所有权

状态：已实现

[English](2026-12-04-maiko-knowledge-directory-watch.md) | 中文

## 问题

MAIKO 的知识目录树只会在 Session 变化、用户展开目录或新建文档手动刷新根目录时读取目录。在当前浏览器之外新建、删除、重命名或同步的文件，因此会让可见目录树过期。DSH 标准 Files 目录树已经解决同一套生命周期，另写 watcher 会重复实现，并与它的取消和重读规则逐渐偏离。

## 决策

共享 Workspace files API client 现在拥有已有的 `createDirectoryWatch` 适配器和 `DirectoryNode` 生命周期所有者。Files 与知识界面都请求该 API 运行时行，不从另一个功能插件导入运行时值。知识界面为所选 Session 工作区创建一个根节点，并为每个已展开目录创建一个子节点。监听 ready 会执行首次列举；后续变化会与进行中的读取合并。折叠目录、刷新后的父目录移除它、切换 Session 或卸载界面时，会关闭对应子树并取消其读取与事件流。

知识界面仍拥有自己的扁平目录树状态和渲染契约。父目录刷新后会删除已不存在的后代缓存和展开偏好。监听传输失败会成为该目录可见的重试状态；DSH 明确返回 `workspace-file/watch-unsupported` 时，则回退到首次列举，不展示虚假失败。标签和图片仍是显式派生快照；本次只监听文件树。

## 源码确认

- DSH `ui-sidebar-files` 已经在 `workspaceFiles.changes` 之上构造目录监听，并使用 `DirectoryNode` 持有根目录和已展开目录的事件流；这两项行为现在由 Files 与知识界面共享的静态 API owner 统一拥有。
- `DirectoryNode` 已经定义 ready、重读合并、展开恢复、折叠、过期子节点关闭、取消和不支持监听时的回退。
- Workspace files Host 监听直接条目，而不是递归监听。因此必须为每个已展开目录创建独立节点，才能保持可见后代为最新状态。

## 验证

知识组件测试覆盖根目录与嵌套目录 ready、外部根目录与子目录变化、过期子树与展开态清理、折叠和卸载后的旧回调安全、支持与不支持监听时的失败、传输失败，以及新建触发刷新。已有 Files watcher 与 `DirectoryNode` 套件进入同一次覆盖率运行，避免被复用的生命周期独立回归。

Knowledge 与 Files 组合套件包含 26 个测试文件、412 个场景，并保持 statements、branches、functions、lines 四项 100%。该提交还必须通过 typecheck、type-aware lint、两个 client bundle、依赖校验、文档门和完整 GUI 清单。完整组装浏览器重放继续由 B-002 跟踪。

## 考虑过的替代方案

**轮询每个目录。**DSH 已经提供直接条目变化和重连行为，轮询只会增加延迟与后台工作。

**从 Files 功能插件导入运行时值。**DSH 客户端 bundle 图会拒绝跨功能运行时值导入。把传输和生命周期辅助项移到 Workspace files API 后，可以在受允许的静态 owner 下保留一份实现。

**把 Files 页面的 store 复制到知识界面。**该 store 还拥有搜索、隐藏条目偏好、pane 与预览导航。复制会让知识界面耦合无关 UI 状态，并产生第二套监听实现。

**先构建 Hylo 的持久化 SQLite watcher 索引。**Hylo 索引有利于工作区范围标签和反向链接，但它是更大的持久化边界。复用 DSH 的实时目录 seam 可以先修复可见目录树，又不会假装派生目录已经持久化。

## 结果

知识目录树现在会在可见期间跟随外部和同步文件系统变化，并使用与 DSH Files 相同的所有权规则。监听只存在于根目录和已展开目录，并会确定性释放。“标签”和“图片”仍会说明何时需要显式刷新；持久化 Hylo 式派生索引仍是独立工作。
