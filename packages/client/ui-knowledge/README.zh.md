---
description: "按目录、标签或图片浏览当前 Session 工作区，并在受保护的标签页中新建、编辑、移动、重命名或永久删除 Markdown。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-knowledge

[English](README.md) | 中文

## 概述

按知识目录树、派生标签目录或图片画廊浏览当前 Session 的工作区，并在可编辑、可预览的标签页中新建、打开、移动、重命名或永久删除 Markdown 文件。保存和破坏性操作只接受编辑器加载过的版本，因此外部修改会被报告，而不会被覆盖或删除。MAIKO 的文档优先工作流应选择此界面；需要浏览其他资源时，使用现有文件页。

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

点击知识视图旁的主加号会立即打开一个只在内存中的“未命名”编辑标签页。空草稿不会创建文件。首次输入非空内容时，Client 请求 Host 生成不会碰撞的 `Untitled YYYY-MM-DD HH-mm-ss.md` 路径；请求期间继续输入的文字会在返回版本上补写，随后标签页才变为已保存。失败会清楚显示并保留草稿，下一次编辑或点击“保存”即可重试。每个“未命名”标签页拥有自己的请求，因此多个草稿可以独立落盘。

需要在写字前确定路径时，使用旁边的次级操作。输入工作区相对路径；末级名称没有扩展名时自动补 `.md`，绝对路径、`..`、空路径段和非 Markdown 扩展名会被拒绝。精确路径和“未命名”创建都通过 Host 的原子 `createIfAbsent` 边界完成，因此已有条目或并发创建者都不会被覆盖。精确创建的空文档成功后会立即在独立编辑标签页中打开，并从工作区根刷新目录树。

目录每次展开一层。根目录和每个已展开目录都会保持 DSH 的直接条目监听，因此外部新建、删除、重命名与同步结果无需刷新页面即可更新可见目录树；折叠目录会释放整个受监听子树。后端不支持目录监听时仍会完成首次列举，并保留手动重试能力。Markdown 文件（`.md` 与 `.markdown`，不区分大小写）在独立标签页中打开；其他条目仍然可见，但不能在此编辑器中打开。文档打开后直接进入编辑态，Command/Ctrl+S 或“保存”按钮会写入完整 UTF-8 文本。“预览”使用 DSH 共享的安全 Markdown 渲染器直接渲染当前草稿，不要求先保存。每个标签页独立保留编辑/预览选择，切换标签不会丢失。Markdown 相对图片按源文档所在目录解析，并通过已有认证文件路由加载；不支持或格式错误的地址不会被重写。

把 Markdown 行拖到已有文件夹即可保留文件名并移动文档；已展开目录中的文件也可以拖回目录树根。源行与有效目标会显示移动反馈，一个待处理移动会冻结重复拖动。已打开的脏文档会先保存，路径改变后继续保留同一个标签页。关闭的目录树条目无需打开编辑器即可移动。同目录放下是空操作；名称冲突、版本过期、部分发布、链接和工作区外目标都会作为可见失败，而不会覆盖内容。

编辑器加载准确的文件字节及其不透明版本。保存时把完整替换文本与该版本一并发送给受保护的 Workspace Remote。版本过期时，草稿保留在标签页中并报告冲突。选择“重命名”或双击当前路径可以原位编辑基础名称；Enter 或失焦提交，Escape 取消，裸名称保留当前 Markdown 扩展名。重命名会先保存脏草稿，拒绝已占用的同级名称或过期源文件，并只在 Host 完成移动后更新同一个标签页的路径。移动只完成一部分时，界面会提示两个路径可能同时存在，而不会隐藏失败。

选择“删除”会打开 DSH 的警告对话框。对话框会标明文档、说明删除不可恢复，并在确认前特别提示未保存草稿。确认后会有意丢弃本地草稿，并要求 Host 只删除最初加载的版本；磁盘文件较新时会保留并报告版本冲突。成功后关闭已删除标签页、激活相邻标签页，受监听目录树随后移除条目。拒绝时保留标签页、草稿与对话框，便于检查或重试。关闭脏标签页另行确认。关闭正在加载或变更的标签页，或卸载插件，都会取消待处理请求。

### 按标签浏览

使用“目录”查看目录树，使用“标签”查看整个工作区的标签目录。目录会合并 YAML frontmatter 的 `tags` 与 Obsidian 风格正文 `#标签`，统一大小写与 Unicode，并保证同一标签在每篇文档中最多计数一次。代码块、行内代码、HTML 标记、Wiki 链接、转义井号、纯数字值和无效斜杠序列不会产生标签。选择标签后会列出对应 Markdown 文档；选择文档后仍在同一套编辑标签页中打开。

认证 Host 路由从当前 Session 工作区派生目录。它跳过隐藏目录、生成目录和依赖目录，把所有读取限制在该工作区内；文件数或字节上限遗漏文档时会明确报告，不会把不完整扫描伪装成完整结果。浏览器在“目录”和“标签”之间切换时保留成功结果；“刷新标签”会显式重新派生。

### 浏览图片

使用“图片”查看基于 Hylo 设计、由 Session 工作区真实图片文件构成的画廊。每张卡片通过认证且带版本的 Host 路由加载有界缩略图。选择卡片会在 portal 灯箱中显示完整图片、工作区路径、字节大小，以及嵌入该图片的 Markdown 文档。选择关联文档后，仍在同一套受保护编辑标签页中打开。反向链接同时识别标准 Markdown 图片和 Obsidian `![[image]]` 嵌入，忽略远程 URL 与 fenced code，并遵循 Hylo 的 vault 范围 basename 语义；因此同名图片会显示相同的关联文档。

画廊识别 JPEG、PNG、GIF、WebP、AVIF 与 SVG，跳过隐藏目录、生成目录和依赖目录，并报告因条目数、图片数或 10 MiB 展示上限而遗漏的图片。它与“标签”共用成功的目录快照，并提供独立的“刷新图片”操作。SVG 和其他图片响应都带有 `nosniff`、源站 sandbox 策略、私有缓存，以及不可变版本 URL。

### 挂载插件

```yaml
- name: '@deepseek-ai/dsh-client-ui-knowledge'
```

组合还必须挂载包清单列出的 Host Connection、文件系统与 Workspace 服务，以及 Slot renderer、locale、Session UI、sidebar、可复用文件树 Factory 与 Workspace Remote provider。随 MAIKO 交付的 Web bundle 提供这些 provider。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

“未命名”标签页在首次输入内容前只存在于 Client，随后通过 `workspaceFiles.createUntitledText` 落盘；精确路径继续通过 `workspaceFiles.createText` 创建。

一个控制器在插件生命周期内管理标签页状态和每个标签页的编辑/预览选择。侧边栏上下文围绕 `workspaceFiles.list` 复用 Workspace files API 的 `createDirectoryWatch` 传输和 `DirectoryNode` 所有权模型：每个打开节点会把变化与进行中的读取合并、恢复已展开后代，并在刷新后的父目录不再列出子级时关闭过期监听。它通过 `workspaceFiles.createText` 新建文档，并把目录树展示委托给 `sidebar.files.tree`。“标签”和“图片”视图从 [Host 目录](src/catalog.ts)请求一个 Session 作用域快照，校验[线协议](src/catalog-types.ts)，再通过同一个控制器打开关联 Markdown 路径。Host 图片路由会再次解析选中的 Session，检查相对图片路径与字节上限，然后先重定向到当前不可变文件系统版本，再提供图片字节。打开 Markdown 行会通过 `readBytes` 读取准确字节；主面板编辑解码后的文本，通过 `MarkdownText` 预览草稿，通过 `writeText` 保存，通过 `renameText` 修改同目录文件名，通过 `moveText` 移动文件，并通过 `deleteText` 永久删除已确认的观察版本；所有操作都使用受保护的文件系统发布。[控制器](src/client/controller.ts)、[侧栏视图](src/client/KnowledgeContext.tsx)、[编辑器与预览](src/client/KnowledgePanel.tsx)和[注册](src/client/index.ts)分别拥有准确行为。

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

无，因为 Host 只派生用于展示的标签与图片，浏览器打开或编辑文档，这些路径都不会构造模型输入。

#### KV 缓存影响

无；打开和保存文档不会改变模型请求。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- **仅编辑 Markdown。**非 Markdown 文件仍显示在目录树中，但需要使用已有预览与文件界面。
- **一个 Session 工作区。**目录树跟随主视图保留的 Session；它不能选择独立 vault，也不能浏览该工作区之上。
- **源码编辑加预览。**界面不提供富文本原位编辑、目录树移动、回收站恢复或批量删除。Markdown 文件可以在已有目录之间移动，但文件夹本身不能移动，移动也不强制 Hylo 的 vault 范围名称唯一或重写 `[[wikilinks]]`。当两个名称解析到同一文件系统目标时，仍会拒绝仅改变大小写的重命名。文档删除是永久操作。图片画廊仍然只读；上传、选择与批量删除需要单独的受保护二进制修改和图片生命周期语义。
- **按需派生目录。**文件树会跟随受监听的外部变化，但标签、图片元数据与关联文档只在首次使用、显式刷新或 Session 切换时重建。它不是 Hylo 的持久化 SQLite watcher 索引，因此已经成功打开的“标签”或“图片”快照在显式刷新前不会跟随外部修改。扫描上限为 20,000 个条目、5,000 篇 Markdown、每篇 Markdown 2 MiB、总纳入 Markdown 64 MiB、2,000 张图片、每张展示图片 10 MiB；界面会报告遗漏。
- **不自动合并。**版本过期的保存会保留草稿并要求用户重新打开；它不会合并外部修改。
- **尚未恢复重启前的标签页。**空白“未命名”草稿与已打开的知识标签页只在当前插件生命周期内存在。已经落盘的文档会持久保存，但 MAIKO 重启后暂不自动重新打开其标签页。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景 — 点击展开</summary>

无。

</details>
