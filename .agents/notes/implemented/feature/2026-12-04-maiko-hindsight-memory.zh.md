# Agent Note：MAIKO 通过 Hindsight 的 DSH 原生适配器接入记忆

状态：已实现

[English](2026-12-04-maiko-hindsight-memory.md) | 中文

## 问题

MAIKO 需要持久的项目记忆，但 DSH 的通用 MCP 记忆指南覆盖的是工具调用，不是完整的召回与留存生命周期。源码检查确认 Hindsight 0.9.1 已经提供专门的 DeepSeek Harness 适配器。它绑定 DSH 的 session-start、pre-step、turn-stopping 与 disposal 事件；按工作区解析记忆库；以 DSH 原生 `recall` 形式注入召回材料；留存顶层会话的完整交流；处理分叉；并且无需 MCP 桥就能注册知识页面工具。

## 决策

把 Hindsight 作为 MAIKO 可选 Bundle 交付，并原样挂载已发布的 DSH 原生入口。从 AI → 记忆暴露该 Bundle，启停仍归插件管理器所有。如果不存在 Hindsight 配置文件，也没有明确的端点、token、运行模式或禁用选择，则仅为当前进程默认选择 Hindsight 本地 daemon，不写入用户配置。任何明确的 Hindsight 选择始终优先。

## 考虑过的替代方案

**把 Hindsight 配置成通用 MCP Server。** 这只能暴露工具，却会失去上游已经实现的自动轮前召回、有来源注入、已完成轮次留存、分叉处理和 DSH 工作区路由。

**把 Hindsight 代码复制进 MAIKO。** Vendor 记忆引擎或适配器会产生第二套实现，也会让上游生命周期修复难以持续合入。

**在所有 Profile 中默认启用记忆。** 本地 daemon 有平台与模型依赖，Cloud 与 self-hosted 模式也需要明确的端点选择。可选 Bundle 让安装和发现保持简单，同时不会为每个人静默启动记忆。

## 验证

Bootstrap 场景覆盖首次运行选择本地 daemon、所有明确的环境变量选择，以及已有或重定向的配置文件。真实 Cordis Loader 组合会挂载 MAIKO Bundle、执行 Hindsight 已发布的 DSH 适配器，并在 Host 工具注册表中观察其原生知识页面工具。AI 组件与真实 Client Loader 组合证明可见的记忆操作打开准确的 Bundle。类型、locale、包、文档、覆盖率和 GUI 门槛保护周边完整链路。

当前机器无法证明 macOS daemon 冷启动，因为 Homebrew 的 `cargo` 二进制在运行前就因缺失 libgit2 dylib 失败。`MAIKO_BLOCKERS.md` 单独记录了机器级验收；这不改变已经实现和单元验证的集成结论。

## 结果

MAIKO 现在拥有一条有源码依据的项目记忆路径：DSH 继续负责 Agent 与文档工作台，Hindsight 负责记忆存储和召回语义。Hindsight 设置仍位于其配置契约中；应用内端点与记忆库编辑器留待后续。记忆会增加相关上下文和工具 schema，因此可能减少重复纠正，但不会被描述为 KV cache 或保证节省 token。
