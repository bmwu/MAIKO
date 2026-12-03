---
description: "经过隐私过滤的外部聊天项目，用普通工作台对话界面打开 IM 托管 Session。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-im-workbench

[English](README.md) | 中文

## 概述

把实验性 IM Host 拥有的持久 Session 显示为普通 Workspace 之前默认收起的**聊天**项目。Host half 只发布 Session id、粗粒度平台类别和绑定数量；私密的平台身份与运行时配置仍留在 Host。选择一行会打开既有工作台 Conversation，因此本包既不引入第二套会话记录，也不会把 IM 数据库复制到浏览器。[IM 组合包](../im-bundle/README.zh.md)会将本包与 IM Host 一起挂载。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

把 [IM 组合包](../im-bundle/README.zh.md)安装到 Web profile，并配置飞书来源和默认分派器。工作台侧栏会以收起状态显示**聊天**。展开后可以看到托管 IM Session、粗粒度平台类别，以及每个 Session 绑定的外部聊天数量。选择一行会通过普通工作台导航打开真实 Session；切换 Session 时，变化的是与其他项目相同的对话与文档上下文。

已交付的默认分派器让所有已接纳聊天共享一个 Session，因此即使绑定了多个飞书群，它也只显示一行。另行安装的按聊天路由器会创建多个托管 Session，从而显示多行。本包遵循这项权威关系，不会根据标题或目录猜测聊天身份。

-----

<a id="understand-the-implementation"></a>
## 理解实现

Host service 注入 `ctx.im`，读取 `ctx.im.sessions.list()` 并跟随 `im/session/catalog-changed`。其 Typert stream 会在每次连接开始时发送完整替换，并合并后续目录变化。`workbenchSession` 将每条私密记录剥离为 `sessionId`、去重后的 `feishu`／`qq`／`other` 类别和 `chatCount`；bot id、chat id、用户、租户数据、工作目录、provider 与模型选择及 owner 元数据都不会跨越 Remote 边界。

Client 挂载生成的 Remote contribution，并向 `sidebar.workspaces.project` 注册一个条目。项目自行管理收起状态，把投影 id 与既有 Session 摘要 store 连接以取得标题、活动和更新时间顺序，再调用 owner 提供的 `openSession`。加载、空和传输失败状态只在展开后显示；替换 stream 重连时会保留最后一次已接纳的行。

-----

<a id="further-exploration"></a>
## 进一步探索

- [IM Host](../im/README.zh.md)——持久化接收、托管 Session、绑定、工具与发布。
- [IM 组合包](../im-bundle/README.zh.md)——飞书适配器与 profile 组装。
- [Workspace UI](../../client/ui-workspace/README.zh.md)——项目扩展点与 Session 导航。

-----

<a id="model-experience"></a>
## 模型体验

无，因为仅在浏览器中导航外部聊天 Session，不会注册工具、提示词区段或 Session 事件。

#### KV Cache 影响

无；展开“聊天”或打开托管 Session 都不会改变模型请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 项目只显示在宽布局的成组 Workspace 浏览器中，搜索 Workspace 时会隐藏。
- 默认分派器有意显示为一个共享行；UI 不提供按聊天隔离的历史。
- 平台显示是粗粒度的，浏览器拿不到平台标识或发送者姓名。
- IM 组合包没有个人微信入站适配器；当前受支持的入口是飞书／Lark。

<a id="dev-note"></a>
### 开发备注

隐私边界与共享行语义记录在 [MAIKO IM 工作台 Agent Note](../../../.agents/notes/implemented/feature/2026-12-04-maiko-im-chat-workbench.zh.md)中。
