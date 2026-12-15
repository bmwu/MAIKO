# Agent Note：知识搜索当前工作区

状态：已实现

[English](2026-12-04-maiko-knowledge-search.md) | 中文

## 问题

“知识”入口已经提供目录、标签和图片，但没有搜索框；既定的文档优先布局与 Hylo 都把笔记发现作为主操作。另建索引会重复 DSH 现有的有界工作区文件搜索，并在 Session 工作区之外形成第二个权威来源。

## 决策

“知识”现在针对主视图选中的 Session 调用 `workspaceFiles.search`。经过 trim 的非空查询会立即替换并中止上一请求。请求排除隐藏条目和生成的依赖目录，但不启用 Git ignore，以保留被忽略的知识文件；Client 只接纳 `.md` 与 `.markdown` 文件结果。

结果会替换当前目录、标签或图片正文，但不改变所选视图。方向键移动活动行，Enter 或点击通过共享多 Tab Controller 打开文档，Escape 或清除按钮返回所选视图。搜索失败可重试。Host 返回截断或部分结果时保持可见，不把列表冒充为完整结果。

## 源码确认

- Hylo `internal/server/view/assets/search_overlay.js` 立即发送每个查询，中止上一请求，阻止过期响应替换当前列表，并支持键盘选择与清空。
- Hylo `internal/server/view/search.go` 对空查询执行 trim、限制结果数量、提高文件名命中的排序，并返回笔记路径，而不是打开另一套文档界面。
- DSH `packages/api/workspace-files/src/search.ts` 负责有界工作区枚举、取消、排除规则、部分结果报告与类型化失败。
- DSH `packages/client/ui-sidebar-files/src/client/face.ts` 会中止被替换的工作区搜索，并把截断与不完整结果作为不同的用户可见事实。

## 验证

组件场景覆盖请求参数、Markdown 过滤、根目录与嵌套目录标签、鼠标打开、键盘边界、输入法输入、过期请求成功与拒绝、Remote 能力缺失、类型化和意外失败、重试、清空、空结果，以及两种有界结果提示。真实 Loader + Slot 组合通过脚本化 Workspace Remote 搜索，并证明所选结果出现在既有主 Markdown 编辑器。改动后的知识组件与 locale 源码保持 statements、branches、functions、lines 四项 100%。

## 考虑过的替代方案

**增加知识专用索引。**不采用，因为 DSH 已经拥有安全的工作区搜索边界；第二套索引还要另行处理同步、排除、取消与损坏。

**在 Client 搜索正文。**不采用，因为这需要下载文档正文，还会绕过 Host 资源限制。当前 Workspace API 只搜索条目名称与路径。

## 结果

用户无需展开目录树即可发现 Markdown 文档，并在同一多 Tab 编辑器中打开。Host 会先应用结果上限，Client 再移除非 Markdown 条目，因此代码文件很多的工作区执行宽泛查询时可能需要更具体的文件名。全文搜索和 Hylo 风格持久索引仍是独立的后续能力。
