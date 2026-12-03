---
description: "把当前 Session 工作区作为知识目录树浏览，并在受保护的标签页中编辑 Markdown 文件，避免覆盖并发修改。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-knowledge

[English](README.md) | 中文

## 概述

把当前 Session 的工作区作为知识目录树浏览，并在可编辑、可预览的标签页中打开 Markdown 文件。保存只替换编辑器加载过的版本，因此外部修改会被报告，而不会被覆盖。MAIKO 的文档优先工作流应选择此界面；需要浏览非 Markdown 资源时，使用现有文件页。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

MAIKO Web bundle 无配置字段地挂载此客户端插件。知识目的地跟随主视图保留的 Session，并在导航行下显示其工作区。

### 打开和编辑文档

目录每次展开一层。Markdown 文件（`.md` 与 `.markdown`，不区分大小写）在独立标签页中打开；其他条目仍然可见，但不能在此编辑器中打开。文档打开后直接进入编辑态，Command/Ctrl+S 或“保存”按钮会写入完整 UTF-8 文本。“预览”使用 DSH 共享的安全 Markdown 渲染器直接渲染当前草稿，不要求先保存。每个标签页独立保留编辑/预览选择，切换标签不会丢失。Markdown 相对图片按源文档所在目录解析，并通过已有认证文件路由加载；不支持或格式错误的地址不会被重写。

编辑器加载准确的文件字节及其不透明版本。保存时把完整替换文本与该版本一并发送给受保护的 Workspace Remote。版本过期时，草稿保留在标签页中并报告冲突。关闭脏标签页需要确认。关闭正在加载的标签页或卸载插件会取消待读取。

### 挂载插件

```yaml
- name: '@deepseek-ai/dsh-client-ui-knowledge'
```

组合还必须挂载包清单列出的 Slot renderer、locale、Session UI、sidebar、可复用文件树 Factory 与 Workspace Remote provider。随 MAIKO 交付的 Web bundle 提供这些 provider。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

一个控制器在插件生命周期内管理标签页状态和每个标签页的编辑/预览选择。侧边栏上下文通过 `workspaceFiles.list` 读取直接子级，并把展示委托给 `sidebar.files.tree`。打开 Markdown 行会通过 `readBytes` 读取准确字节；主面板编辑解码后的文本，通过 `MarkdownText` 预览草稿，并通过带比较并交换版本保护的 `writeText` 保存。[控制器](src/client/controller.ts)、[目录树](src/client/KnowledgeContext.tsx)、[编辑器与预览](src/client/KnowledgePanel.tsx)和[注册](src/client/index.ts)分别拥有准确行为。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [工作区文件 API](../../api/workspace-files/README.zh.md) — 授权读取、列目录与受保护替换。
- [可复用文件树](../ui-sidebar-files/README.zh.md#tree-factory) — 行排序与目录展示。
- [侧边栏导航](../ui-sidebar/README.zh.md) — 全局面板注册与选择。
- [Web 客户端子系统](../../../docs/subsystems/web-client.zh.md) — 客户端组装与渲染边界。

-----

<a id="model-experience"></a>
## 模型体验

无，因为浏览器侧文档浏览与编辑不会构造模型输入。

#### KV 缓存影响

无；打开和保存文档不会改变模型请求。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- **仅编辑 Markdown。**非 Markdown 文件仍显示在目录树中，但需要使用已有预览与文件界面。
- **一个 Session 工作区。**目录树跟随主视图保留的 Session；它不能选择独立 vault，也不能浏览该工作区之上。
- **源码编辑加预览。**界面不提供富文本原位编辑、标签、图片目录、重命名、创建、删除或移动操作。本地图片可以在文档预览中显示，但不会作为独立集合建立索引。
- **不自动合并。**版本过期的保存会保留草稿并要求用户重新打开；它不会合并外部修改。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景 — 点击展开</summary>

无。

</details>
