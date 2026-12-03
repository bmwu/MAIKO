---
description: "在 AI 入口管理 Agent preset、查看当前会话 Skills 与运行时路由、路由 Hindsight 记忆，并进入原生 Claude Code 与 Codex CLI Provider。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-agent-preset

[English](README.md) | 中文

## 概述

在同一个有源码依据的 AI 入口中管理 Agent preset、查看当前会话的真实 Skill 目录与运行时路由、路由 Hindsight 记忆，并进入 MAIKO 原生的 Claude Code 与 Codex CLI Provider。Preset 创建与修改引导至创造模式。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

MAIKO 全局侧栏中的 **AI** 入口渲染本包规范的 `agent-presets` 设置分区。它不是复制页面，也不拥有第二份状态：两个入口共用同一个列表控制器、Host Remote 命名空间、默认值写入、只读组合查看器和 Creator 入口。从 AI 入口关闭 Creator 流程时，通过共享布局服务返回工作台。

同一页面把 **Claude Code** 和 **Codex** 列为 AI CLI Provider。每个管理操作都会打开该 Provider 的真实插件管理详情；安装、启停、重启要求、包内 CLI 载荷、原生认证、权限模式和失败状态仍由现有官方 Bundle 负责。如果插件管理导航服务尚未挂载，操作会打开插件面板，而不会虚构一份本地状态。启用 Provider 后，它的一次性委派工具会加入 Agent；AI 页面本身不会启动进程或登录账号。

**记忆**分区暴露可选的 [Hindsight 记忆 Bundle](../../extensions/hindsight-memory/README.zh.md)。操作会打开真实插件管理详情，因此启停、运行时错误和包所有权仍只有一处。启用后，Hindsight 的 DSH 原生适配器负责工作区级召回、已完成轮次留存和知识页面工具；本页不持有记忆状态，也不会把记忆描述成缓存。

**Skills** 分区为主视图保留的会话读取 `skills/list`。这与 `/` 菜单使用的是同一份按 Session 与 preset 限定的目录，其中包括只能由用户明确调用的 Skills。搜索匹配名称、描述和额外路由说明，不加载 Skill 正文。Provider 暴露绝对 `SKILL.md` 路径时，该项提供**打开源码**，把规范的 Session 文件地址交给现有右侧栏；没有路径的条目仍然可见且可调用，但不会虚构文件操作。切换会话会重新读取目录；preset 变化、插件管理操作或连接重置会使目录失效；读取失败会保留错误和明确的重试入口。

**运行时**分区解析会话 `/model` 弹层和输入区模型入口共同使用的同一个 `ModelDirectory`。它显示已保存的 Provider／模型路由、当前是否可路由、保留的推理强度、本机 Host 公布的 Provider 与模型数量，以及局部 Provider 目录失败。已经从当前目录消失的已保存路由仍会明确显示为不可用，不会被静默替换。该分区保持只读，并返回当前会话完成模型切换；它不会照搬 Multica 的 daemon 注册表，也不会为 DSH 的本地插件 Host 虚构机器健康状态。

分区标题与说明在预设列表上方组成一组；内置与自定义列表之间的距离大于各列表内部的卡片间距。

设置页显示内置与自定义卡片分组、默认项高亮和点击卡片选择；没有 preset 的分组不显示，但自定义分组会保留其创造入口。粗指针设备完整显示卡片描述；其他设备最多显示四行描述，悬停可查看全文。每张卡片都提供「查看配置」，以只读 YAML 打开该 preset 声明的插件列表，使用 Loader 自己的方言（含 `!!js` 条件）；加载失败的 preset 同样可读，因为其诊断信息正指向这份 YAML。Escape 只关闭查看器并将焦点还给卡片；离开设置页会清空查看器，迟到的读取结果不会重新打开它。本页不编辑任何内容：创造入口启动一个创造模式任务，以 bundle 形式创建或覆盖 preset；当 `cordis` preset 在列表中且存在会话流程时提供。

关闭通用设置中的代码工作工具后，新会话选择器和设置页列表提供标准、创造和自定义预设；开启后还提供 PTC 和极简模式。两种状态下均保留默认值选择和创造入口。选择健康定义作为默认值也会同步当前新任务页面的空白会话。Creator 入口开启一个使用 `cordis` preset 的新任务。

关闭代码工作工具时，沿用现有 Developer tools 订阅清空所有尚未应用的选择。关闭状态被接受后，每个已认证浏览器都会将已保存的内置 PTC 或极简默认值回退为标准模式。已保存的标准、创造和自定义默认值（包括有名称的 PTC 或极简覆盖项）保持不变。关闭后用户仍可重新选择可用预设。已有会话保留所选模式；新会话使用当前默认值。即使已有会话的模式不在菜单中，其标签仍会显示。重新开启代码工作工具不会恢复原默认值或已清除的选择。标准模式缺失或损坏时，默认值保持不变，并显示错误。

已知的内置预设提供只读的模式说明与使用示例对话框。极简模式指南介绍图片读取、自动历史压缩以及会话空闲时的 `/compact` 命令。各页签保留各自的滚动位置；关闭后焦点回到打开它的操作。帮助不会改变新任务默认值。默认徽标取代卡片的分组徽标，预设 id 显示在标题旁。指南文案与示例归本包所有。

插件页**添加插件**箭头菜单中的**让 Agent 创建插件**进入与设置页相同的创造流程，不发送消息，并保留未发送的草稿。读取预设列表或创造模式不可用时，菜单项禁用并说明原因。Host 拒绝切换预设时，两处入口均通过 Toast 显示原因。

进入创造模式会为接收该选择的空白 Session 选择 `cordis`，不改变新任务默认值或代码工作工具设置。尚未绑定工作区或空白 Session 时，选择等待绑定完成后应用。应用后，创造 Session 保留该预设；之后真正创建的新 Session 使用配置的默认值，例如标准模式。

在桌面端，模式选择器中的直接选择切换到另一个内置 preset 时，可选的[产品埋点](../product-analytics/README.zh.md)服务会收到 `agent_preset_switch`：未绑定 Session 的选择在暂存给下一个 Session 时计入，已绑定空白 Session 的选择在 Host 应用后计入。事件携带按 preset id 映射的来源与目标类别（`cordis` 记为 `creator`；`ptc`、`minimal`、`standard` 保持原 id；其他 id 记为 `other`），以及选择时已知的代码工作工具设置。选择自定义目标、被拒绝的选择、Host 最终落在其他 preset 的选择、默认值修改及其空白 Session 同步均不报告；来源模式或代码工作工具设置未知时做出的选择同样不报告。不采集自定义 preset 的 id 和名称。

并列预设的说明从标题下方相同距离开始。较短说明将剩余空间留在下方，卡片页尾保持对齐，不将说明单独垂直居中。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

`agentPresets/list` 提供列表并标记当前默认值，`agentPresets/read` 为查看器提供一条声明的 YAML；默认值的修改写入 `agent-preset-registry` settings 命名空间。选择器、空白会话同步和只读会话标签使用记录的 preset 标识。连接重置和设置更新会刷新列表。

AI Skill 目录以当前主视图 Session id 调用 Host 拥有的 `skills/list` Remote，不在浏览器中枚举包文件，也不推断 preset 成员关系。Provider 路径通过 `sidebarRight.openResource(fileAddressFor(...))` 打开，与对话中 Skill 引用使用同一文件地址契约。`agent-preset/selected`、`plugin-manager/changed` 与 `connection/reset` 推进本地失效版本；已挂载视图先取消上一次 Remote 调用，再读取当前目录。

运行时摘要调用 `ctx.modelDirectories.directoryFor(sessionId).load()`。已有 directory 负责组合 Host 代际的 `session/modelCatalog` 结果与 Session 持久化的 `modelSelection` 投影，并统一拥有路由可用性、保留的推理强度名称、Provider 局部失败和重连失效。AI 页面只渲染这份结果，不选择模型，也不维护平行目录。

`CreatePluginMenuItem` 使用共享的预设列表 store，向 `plugins.add.actions` 贡献菜单项。选择时先调用页面传入的 `onDismiss()`，再调用与设置页 `creatorDraft` 相同的 `startCreatorDraft` 回调。该回调通过 `AgentPresetSeatController` 暂存 `cordis`（主区空白 Session 列出其他 preset 时不暂存，因为导航会打开另一个空白 Session，原空白 Session 保持不变），再通过显式保留草稿并传入 `agentPreset: 'cordis'` 的 `uiWorkspace.startSession` 调用打开任务，由 Host 以创造模式组合被复用的空白 Session 或新 Session；没有目标工作区时，暂存选择在 Session 绑定可用时应用。暂存选择应用后即清除。代码工作工具开启或关闭时均使用同一个选择器和选择 store，`AgentPresetSeat` 通过共享的 `Toast` 组件显示拒绝原因。

`AgentPresetSeatController.select()` 与 `apply()` 返回本次尝试的结果：Host 提交暂存 preset 时为 `applied`；没有当前 Session 时为 `staged`；忙碌、没有暂存选择、Session 已开始或已使用该 preset，或 Host 最终落在其他 preset 时为 `unchanged`；Host 拒绝时为携带原始原因的 `refused`。选择器注入的 `select` 根据该结果报告 `agent_preset_switch`，并且只返回拒绝原因。

</details>

<a id="further-exploration"></a>
## 延伸阅读

- [Scope](../../core/scope/README.zh.md) — 注册隔离。
- [Agent](../../core/agent/README.zh.md) — 会话运行时。
- [Cordis](../../../docs/cordis-primer.zh.md) — 插件配置与生命周期。

<a id="model-experience"></a>
## 模型体验

通过选定的 preset、Session 自有的 Agent Team 模式、选定模型路由和已启用的 Hindsight 记忆 Bundle 间接影响模型。模型可见能力归对应插件所有。读取小队、运行时或 Skill 摘要不会增加模型输入；Team 模式、模型选择和之后的 `/name` 调用继续使用现有 Session 路径。

#### KV Cache effect

Preset 选择变更只影响之后的任务。启用或禁用 Hindsight 会改变该 Profile 下会话的生命周期与工具列表；Hindsight 的召回后缀可能随轮次变化。

## 已知限制与待办

<a id="known-limitations-and-deferred-work"></a>

- Web 不创建也不编辑 preset：配置查看器是只读的；通过创造模式安装的 bundle 声明新 preset，或按行 id 覆盖内置 preset，覆盖会替换整个子插件列表。
- AI 入口管理 Agent preset、显示当前会话的只读 Skill 目录、Agent Team 投影与模型运行时路由，并把 Hindsight、Claude Code 与 Codex 路由到各自的真实 Bundle 详情。它不安装或编辑 Skills、不选择模型，也不管理远端运行时机器。Agent Team 开关、模型选择、成员和共享任务板仍沿用已有的 Session 级界面；AI 总览只返回该会话，不创建第二条控制路径。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
