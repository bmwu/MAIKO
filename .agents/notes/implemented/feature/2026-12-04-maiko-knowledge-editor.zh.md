# Agent Note: 知识编辑当前 Session 工作区

Status: implemented

[English](2026-12-04-maiko-knowledge-editor.md) | 中文

## 问题

MAIKO 需要一个文档优先的“知识”目的地，其中包含可见目录树与多个可编辑 Markdown 标签页。原样复用通用文件页可以保留预览和导航，但不能提供专用编辑界面或稳定的全局目的地。另建 vault 服务则会重复 DSH 已有的 Session 工作区与 Workspace Remote 边界。

## 决策

知识目的地是 MAIKO Web bundle 中的客户端插件。它的侧边栏上下文从主视图保留的 Session 推导当前工作区，通过 `workspaceFiles.list` 列目录，并渲染已有 `sidebar.files.tree` Factory。只有 `.md` 与 `.markdown` 行能在编辑器中打开。

一个插件自有控制器在侧边栏和主面板重画期间保持文档标签页。打开行时通过 `workspaceFiles.readBytes` 读取准确字节，以严格 UTF-8 解码，并直接进入编辑态。保存使用 `workspaceFiles.writeText` 与加载时的不透明版本。版本过期时绝不覆盖文件：标签页保留草稿并报告冲突。标签页关闭或插件卸载时取消待读取。

首个增量有意限定为纯文本编辑，并以当前 Session 工作区为根。此界面不暗示已经具备标签、图片整理、Markdown 渲染、文档创建或独立 vault 选择。

## 考虑过的替代方案

**嵌入已有文件页。**它的目录树与预览落位仍然有用，但该页面管理通用文件浏览和只读预览。为它加入知识专用标签页与保存状态，会耦合两个目的地并改变上游 DSH 行为。

**创建平行 vault 后端。**独立仓库索引可以选择自己的根和元数据，但在这些附加能力拥有实际使用方前，就会重复 Session 授权、路径包含、Remote 传输与同步边界。

**编写新的目录树组件。**它可以直接匹配原型，但会分叉 DSH 的行语义、排序、无障碍、图标与加载状态。知识上下文改为向已有 Factory 提供真实数据。

## 验证

控制器、目录树、面板与注册测试以场景描述并覆盖：字节保真、Markdown 过滤、目录懒展开、多标签页、默认编辑态、脏标签页关闭确认、版本保护保存、版本过期与传输失败、取消及卸载清理。包级 statements、branches、functions 与 lines 覆盖率均为 100%。REAL-composition 测试通过 vendored Loader 加载测试专用 `cordis.yml`，在生产 Slot runtime 中渲染插件，编辑可见文本，观察受保护的 Remote 调用，并验证卸载会移除面板。

## 后果

MAIKO 获得了真实文档编辑器，而没有引入第二套文件系统或复制 DSH 目录树。知识仍依赖所选主 Session 与 Workspace Remote 可用性。比较并交换保存规则避免静默覆盖，但把冲突合并留给后续具有明确产品设计的能力。
