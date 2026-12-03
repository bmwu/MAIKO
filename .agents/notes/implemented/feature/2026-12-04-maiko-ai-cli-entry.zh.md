# Agent Note：MAIKO 暴露原生 AI CLI Provider

状态：已实现

[English](2026-12-04-maiko-ai-cli-entry.md) | 中文

## 问题

MAIKO 应把 Claude Code 和 Codex 当作 AI CLI，但 AI 入口此前只显示 Agent preset。源码检查确认 DSH 已经提供两套官方一次性 Provider：Claude Code 使用固定版本的 Agent SDK，Codex 使用固定版本的 app-server 协议；两者已经拥有进程隔离、原生认证、权限配置、结果选择、取消、安装和插件管理生命周期。现有卡片只在插件页的次级列表中可发现。

## 决策

在现有 AI 面板增加 AI CLI 分区，提供 Claude Code 与 Codex 卡片。每张卡片通过共享的 `pluginNavigation.openBundle` 契约进入官方 Bundle 的真实详情页。安装状态、启停、错误和配置继续只由插件管理器持有。导航服务暂时不存在时，安全回退到插件面板。

## 考虑过的替代方案

**新建 Claude 与 Codex 进程适配器。** 这会重复两套完整且已有测试的 Provider，并可能偏离它们固定版本的原生协议。

**把插件管理控件复制进 AI。** 这会为安装和启停状态增加第二个所有者，并把错误和重启行为拆散到不同页面。

**默认启用两个体积较大的 Provider。** 它们有意按需安装，并依赖原生账号状态。未经用户选择就向所有 Profile 加入平台载荷与工具，会增加成本和能力范围。

## 验证

面板组件场景渲染两个 CLI 卡片，并验证 Codex 操作发送准确的官方包名。插件注册场景覆盖真实导航服务和插件面板回退。Loader 组合场景加载正式 Agent preset 插件，通过生产 Slot 渲染器显示 AI 面板，并证明可见的 Codex 操作到达 Bundle 导航。国际化、类型、覆盖率、包、文档和 GUI 门槛保护完整链路。

## 结果

Claude Code 与 Codex 现在成为 AI 中的一等可发现能力，而既有 Bundle 实现仍是唯一操作所有者。页面准确地把它们表达为隔离的一次性 CLI 委派，而不是 MAIKO 的替代聊天引擎；启用和认证仍在真实插件管理详情中完成。
