---
description: "为 MAIKO 接入 Hindsight 原生的工作区级召回、对话留存与知识页面工具。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-hindsight-memory

[English](README.md) | 中文

## 概述

为 MAIKO 接入 Hindsight 原生的工作区级召回、对话留存与知识页面工具，不替换 DSH 的 Agent 或 Session 运行时。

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

在插件中启用 **Hindsight 记忆**，也可以从 AI → 记忆进入。该 Bundle 挂载 `@vectorize-io/hindsight-coding-agents` 的 DeepSeek Harness 原生适配器，不安装 hook 桥、不替换 Agent loop，也不会让 DSH 再经过第二套聊天运行时。

首次使用时，如果既没有 `~/.hindsight/coding-agent.json`，也没有设置 Hindsight 端点、token、运行模式或禁用环境变量，MAIKO 会为当前进程选择 Hindsight 本地 daemon 模式。该选择不会写文件。已有配置文件或任何明确的运行时选择始终优先，本 Bundle 不读取也不改写其内容。禁用 Bundle 后，其生命周期与工具会从当前 Profile 中移除。

本地 daemon 模式需要 `uvx`、macOS 上可用的最新 Rust 工具链，以及一个用于事实抽取的模型。Hindsight 可以使用受支持 Provider 的 API key，也可以使用已安装的 Claude Code CLI。Cloud 与 self-hosted 模式继续使用 Hindsight 自己的 `~/.hindsight/coding-agent.json` 和环境变量契约。

一个 DSH Web 进程可以服务多个目录下的会话。上游适配器按 Session 工作区解析独立记忆库，跳过子智能体，只在出现新的人类输入时召回，把注入内容标记为 DSH 的 `recall` 内容，并在 turn-stopping 边界回写完整交流。分叉会话只留存分叉后新增的轮次。页面工具让 Agent 搜索、列出和读取 Hindsight 维护的知识页面。

如需在本机仅查历史，在受信任的插件配置里设置 `localRecall: { workspace: "/absolute/wiki", bank: "existing-bank" }`，将示例替换为工作区绝对路径和已有库名。此配置独占当前插件实例，仅对目录完全匹配的顶层会话生效。绑定无效或设置 `HINDSIGHT_DISABLED=true` 时不查询。未设置 `localRecall` 时使用上述原生模式。

只读模式只向 `127.0.0.1:8888` 查询含明确主题的历史问题，默认查工作文档，个人生活问题需有明确提示。无主题的追问沿用当前上下文。最多等两秒，最多返回四条、合计 1,500 字符以内。只保留有本地 Markdown 来源且标题匹配的线索，跳过已迁移、失效或旧规则记录。检索结果会进入正常会话记录和当前模型上下文。此模式不挂载原生写回、反思、建库或页面工具。

桌面插件按会话保留最近的主题，最多 10 分钟，连续追问最多沿用 3 次。例如追问“那之前为什么这么定？”时，已定位的 Wiki 文件会直接重读。切换话题、明确跳过召回或更换目录时清除旧主题。插件只读取绑定目录中可核对、大小不超过 512 KiB 的 Markdown 文件，优先引用正式正文，再考虑草稿或本地项目经验。节选没写原因时，可从记忆入口打开原文核对。

“之前说错了，改成周五下午三点”需要能唯一定位到原记录和待替换的时间。相似的新偏好会展示原记录和新内容，点击“确认替换”才生效。“以后不要再这么做了”会先请你核对要忘记的内容。匹配不唯一时，在“记忆 → 管理”选择原记录。会话中的纠错在本机生效，插件可核对并停用旧事实，不重新提交已被替换的内容。操作仅更新记忆，定时任务和 Wiki 原文保持原样。

桌面插件让当前会话模型在正常回答时判断长期要求。例如「以后写方案先给结论」可以按原话自动保存，结果显示在回复底部。需要结合上下文或改写的内容会显示「记忆 · 建议记住」，可在下一轮前点开确认或忽略。会话卸载时，未确认的建议会失效。插件过滤临时要求、引用和敏感内容。模型未给出有效判断时，记忆保持原样。

自动记忆会在同一次请求里增加少量提示词和输出，不另发模型请求。自动保存或确认建议产生的项目经验仅保存在本机，编辑和撤销时也留在本机。手动新增的项目经验沿用 Hindsight 提取流程。

桌面插件从首次启用增量索引起，监听绑定工作区的 `工作/02-wiki` 和 `生活/02-wiki`。在「记忆 → 管理」点击刷新可查看本地增量篇数和监听状态。启动时核对目录和文件元数据，补查离线变更，跳过未改动的旧文档正文。运行中合并 600 毫秒内的事件，按路径增删，最多每 16 条变更提交一次。监听丢失时重新核对元数据，读写失败时保留待处理路径并退避重试。无需设置 Claude 启停钩子。

本地索引按工作区和记忆库隔离，位于 `~/.maiko/recall/*.wiki.sqlite`，只保存相对路径、版本信息和有限的关键词指纹。只收录不超过 512 KiB 的普通 Markdown 文件，跳过隐藏、归档、备份和规范目录、链接、受限或失效的内容。关键词取自文件名和前 256 行可用正文，达到约 512 个词时停止。提问时先按历史主题匹配并核对现行原文，再按需查已有 Hindsight 记录。排除来源、纠错和工作与生活分区同样生效。新文档仅供该桌面插件检索，索引过程不向 Hindsight 上传正文或调用模型。

独立桌面插件位于 `local-client/`。在当前工作区单独发送「记住偏好：先给结论」或「记住项目经验：样例项目每周五发布」，也可以点击回复底部的「记忆 → 管理」。支持逐条编辑、忘记，在「最近变更」撤销上次操作，以及排除和恢复 Wiki 来源。匹配多条时，请在面板中选择。只有允许写入工作区的活动主会话才能修改记忆。

插件按文件版本修改 `_memory/_preferences.md`，文件上限为 8192 字节。`~/.maiko/recall/` 下的本地记录按工作区和记忆库隔离，保存版本和待同步任务。手动新增的项目经验在本地立即生效，后台交给 Hindsight 提取事实。纠正会停用插件写入的旧事实。忘记会阻止后续插件召回，保留可恢复的历史，原文、旧会话和已发给模型的内容保持不变。检索先在本机匹配主题，历史查询有多个候选时可由 Hindsight 排序。只有匹配片段进入上下文。插件不做全库同步或整轮会话留存。Hindsight 提取事实可能消耗模型用量。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

`configureHindsightBootstrap` 先检查上游配置路径和明确的运行时变量，只有完全未配置时才设置 `HINDSIGHT_SERVER_MODE=daemon`。随后 Bundle 直接调用已发布的 DSH 原生 `apply` 入口。Session 事件监听、工作区到记忆库的解析、daemon 启动、召回去重、留存以及 `hindsight_*` 工具集都由 Hindsight 自己负责。

当前 DSH 版本会忽略注册工具时传入的可见性条件。插件对已打开和新建的会话调用上游 `hasMemory`，对未启用记忆的工作区和子智能体隐藏记忆工具。工作台 CLI 只提供搜索、列出和读取页面三个操作。自动召回和留存仍由原生适配器负责。

已发布的 Hindsight 0.9.1 包没有为 `./dsh` export 映射 TypeScript 声明。本包只为这个已公开的 Cordis 入口补充一条窄声明，不复制 Hindsight 的实现类型。

</details>

<a id="further-exploration"></a>
## 延伸阅读

- [Hindsight coding-agent 集成](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/coding-agents) — 上游运行时、配置与 DSH 适配器。
- [Agent](../../core/agent/README.zh.md) — 适配器消费的 DSH Session 生命周期。
- [插件管理器](../../boot/plugin-manager/README.zh.md) — Bundle 启停与 Profile 所有权。

<a id="model-experience"></a>
## 模型体验

### 召回的项目记忆

#### 模型看到什么

出现新的人类输入时，相关召回材料会以有来源的 `recall` 消息进入上下文。仅原生模式会在轮次停止后留存顶层会话的完整交流，子智能体片段不会单独重复留存。

#### Token 影响

启用记忆后，召回文本会增加请求 token。相关决策可能减少重复解释与纠正轮次，但本 Bundle 不承诺固定节省量，也不把 Hindsight 描述为 KV cache。

#### KV Cache 影响

稳定的 DSH 提示词前缀不变。召回内容作为本轮上下文追加，并可能随轮次变化；召回后缀变化不会改写此前的 Session 历史。

### Hindsight 知识页面工具

#### 模型看到什么

启用记忆的工作区会以原有 `hindsight_*` 名称暴露 Hindsight 的搜索、列出、读取、摄取和 initiative 工具。只有模型调用工具后，工具结果才会进入 Session。

#### Token 影响

在工作区启用 Bundle 后，工具名称、描述和 schema 会增加稳定的请求成本。返回的页面内容只在调用后增加 token。

#### KV Cache 影响

上游工具列表和 schema 不变时，工具定义前缀保持稳定。启用、禁用或升级 Bundle 可能改变工具列表，并从变化的工具定义开始使缓存复用失效。

## 已知限制与待办

<a id="known-limitations-and-deferred-work"></a>

- AI 与插件页目前可以启用、禁用和打开 Bundle，但尚不能在应用内编辑 Hindsight 端点、记忆库或留存设置；这些设置继续归 Hindsight 配置契约所有。
- 本地 daemon 只有在平台依赖和事实抽取模型就绪后才能运行。生命周期失败对 DSH 当前轮次保持 fail-open，并由 Hindsight 诊断记录。
- Hindsight 提供项目记忆，本身不是跨设备同步。共享 self-hosted 服务或其存储需要单独的部署决策。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
