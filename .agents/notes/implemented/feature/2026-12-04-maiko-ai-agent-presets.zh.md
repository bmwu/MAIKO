# Agent Note：MAIKO AI 复用 Agent Preset

状态：已实现

[English](2026-12-04-maiko-ai-agent-presets.md) | 中文

## 问题

MAIKO 需要在插件之后提供全局 AI 入口。DSH 源码已经有完整的人工 Agent preset 管理器；Skills 和 Agent Team 目前提供的是模型或运行时能力，而不是同等的管理页面，Hindsight 则是独立服务。虚构四个同等完整的页签会错误表达产品现有能力。

## 决策

由 `ui-agent-preset` 注册全局 `AI` 主面板和侧栏入口。面板通过生产环境的设置分区 Factory 渲染现有 `agent-presets` 分区，使设置页与 AI 入口共享一个控制器和同一批 Host 后端操作。首个增量只保留有源码依据的 Agent preset 能力。从面板关闭时返回工作台。

## 考虑过的替代方案

**把 Agent preset 界面复制到新页面。** 这会围绕同一批 Remote API 产生重复的渲染、状态和生命周期行为。

**为 Agent、Team、Skills 和记忆增加占位页签。** 表面上覆盖范围更广，但其中三个领域没有对应的 DSH 管理契约。

**只在设置页保留 Agent preset。** 功能依然可用，但 MAIKO 会缺少要求的全局 AI 入口，并把主要 AI 配置界面藏在设置中。

## 验证

真实组合场景通过仓库内 Loader 加载正式客户端插件，经生产 Slot 渲染器和设置分区 Factory 渲染 AI 面板，观察 Host 后端返回的 Agent preset 行，调用关闭契约，并验证卸载会移除两个面板注册。聚焦的注册与组件场景覆盖名称、顺序、注入和 Factory 转发。包级测试、目标文件覆盖率、客户端类型检查、包图检查、国际化检查、文档检查和完整 GUI 测试是发布门槛。

## 结果

MAIKO 现在拥有可工作的 AI 入口，而没有引入平行数据模型。在 Skills、Team 或记忆具备可集成、可测试的真实服务与交互契约前，本入口有意只提供 Agent preset 管理。
