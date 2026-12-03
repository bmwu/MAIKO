# Agent Note: 工作区文本编辑使用受保护替换

状态：已实现

[English](2026-12-04-workspace-text-cas-write.md) | 中文

## 问题

Workspace 文件 Remote 已提供有界读取、目录列举、搜索与变更观察，但没有修改能力。文档优先的 Client 可以显示 Markdown，却无法通过同一个 Session 权限保存编辑。如果增加无条件文件写入，过期浏览器可能覆盖较新的外部修改，还会把读取 API 可访问工作区外文件的能力扩大成写权限。

## 决策

`workspaceFiles.writeText(sessionId, path, { text, version }, signal)` 只在 `read` 或 `stat` 返回的不透明版本仍为当前版本时，替换一个已存在的普通 UTF-8 文件。Host 相对于 Session 工作区解析目标，要求解析后的目标仍在该根目录内，拒绝末端链接与非文件目标，应用完整文件字节上限，并在以同一目录为根的 `workspace-write` 策略下，以 `replaceIfVersion` 调用 `ctx.fs.writeText`。

该端点不创建、重命名、移动或删除文件。过期版本转为 `workspace-file/stale-version`，文件系统拒绝转为 `workspace-file/write-failed`。只有文件系统完成原子替换并返回新版本后，才发布成功结果。

## 考虑过的替代方案

**暴露无条件写入。** 盲替换的 API 边界更小，却会让过期 tab 擦除其他编辑器或外部程序的新修改，也无法给调用方提供明确的冲突状态。

**建立独立的知识文档存储。** 并行存储可以定义自己的修订版本，但会重复用户的 Workspace 或 Obsidian vault，引入同步与迁移问题，并阻止已有 DSH 文件查看器和变更观察共享同一事实来源。

## 验证

包级场景覆盖多字节内容成功替换、过期写入保留新内容、工作区外绝对目标、末端符号链接、字节上限、文件系统竞态映射与未分类文件系统拒绝。Workspace 文件的 281 个测试全部通过，聚焦 V8 覆盖率对 `src/index.ts` 报告语句、分支、函数与行均为 100%。Host 与 Client TypeScript 检查通过，重新生成的 Typert 产物在包构建前已暴露类型化的 `writeText` Remote 方法。

## 后果

文档编辑器可以通过与读取相同的 Session-scoped Remote 保存内容，不需要自行持有文件系统路径，也不会绕过沙箱策略。并发外部编辑会表现为冲突，而不是静默丢失数据。创建文档、移动树条目与写入附件仍是独立能力，因为它们分别需要自己的意图、包含性与冲突约定。
