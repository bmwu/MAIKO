# Agent Note：MAIKO 展示当前 Session 运行时

状态：已实现

[English](2026-12-04-maiko-ai-runtime-overview.md) | 中文

## 问题

AI 入口需要运行时分区，但 Multica 与 DSH 源码中的“运行时”属于不同产品模型。Multica 注册由远端 daemon 承载的执行设备，并根据心跳推导健康状态；DSH 运行插件组合的 Host，已经通过 `ModelDirectory` 按 Session 管理模型路由。复制 Multica 的机器列表会虚构 DSH 并未发布的注册与健康状态。

## 决策

从当前 Session 的权威 `ModelDirectory` 渲染只读摘要，显示已保存的 Provider／模型路由、该精确路由是否仍存在于当前 Host 目录、保留的推理强度、目录规模和 Provider 局部失败。模型切换继续使用会话已有的模型菜单，总览通过共享布局路径返回该会话。

## 考虑过的替代方案

**复制 Multica 运行时机器页面。** 不采用，因为 DSH 没有等价的 daemon 注册表、心跳、所有者可见性或远端运行时 profile 契约。

**从浏览器探测 Claude Code 与 Codex 进程。** 不采用，因为官方 Subagent Bundle 和插件管理器拥有它们的生命周期与错误；浏览器探测会绕过包所有权和原生认证。

**直接调用 `session/modelCatalog`。** 不采用，因为已有 `ModelDirectory` 会把该目录与持久化的 Session 投影、重连失效、保留的推理强度名称和不可用路由行为组合在一起，是唯一现成的权威来源。

## 验证

组件场景覆盖未选择会话、加载中、成功显示 Provider／模型、保留的推理强度、目录计数、Provider 局部失败、返回当前会话、整个目录失败与重试，以及不可用的已保存路由。注册测试验证权威 directory 查找、成功读取和取消。真实 Client Loader 组合通过注入的模型目录服务解析当前 Session，并渲染其路由和可用状态。

## 结果

AI 页面现在能够回答当前会话实际使用哪条模型路由，以及连接的 Host 是否仍能路由它。它不会声称远端机器健康状态，也不会创建第二套模型选择器。
