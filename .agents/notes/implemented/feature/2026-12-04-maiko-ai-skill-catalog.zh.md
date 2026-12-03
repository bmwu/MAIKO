# Agent Note：MAIKO 展示当前 Session 的真实 Skill 目录

状态：已实现

[English](2026-12-04-maiko-ai-skill-catalog.md) | 中文

## 问题

AI 入口需要 Skills 界面，但 DSH 在浏览器中没有全局可编辑的 Skill 注册表。源码检查确认唯一权威的人类可见目录是 Host 的 `skills/list` Remote：它按具体 Session、该 Session 记录的 preset 与工作目录解析 Skills。`/` 菜单使用这份目录，Provider 还可以暴露 `SKILL.md` 路径用于源码预览。

## 决策

为主视图保留的会话显示只读 Skills 分区。直接读取 `skills/list`，把 `modelInvocable` 保留为 Agent 可用或仅用户调用标记，在本地搜索目录元数据，并通过现有右侧栏文件地址契约打开 Provider 提供的路径。Preset 变化、插件管理操作和连接重置都会使视图失效。没有路径的 Skills 仍保持可见，不虚构编辑或文件操作。

## 考虑过的替代方案

**构建第二套 Skill 管理器。** 不采用，因为 Client 与 Host 都没有定义同时保留 Session 和 Provider 所有权语义的安装、删除或编辑操作。

**在浏览器枚举 `.agents/skills`。** 不采用，因为文件系统 Skills 只是 Provider 之一；这样会漏掉 preset 级、连接器、上游和仅用户调用的条目，并可能与模型和 `/` 菜单看到的内容不一致。

**只链接到插件页。** 不采用，因为插件管理器负责 Bundle，不负责按 Session 解析后的 Skill 目录，无法回答当前会话可以调用哪些 Skills。

## 验证

组件场景覆盖未选择会话、目录读取成功、Agent 可用与仅用户调用标记、搜索、打开源码、失败和重试。注册测试覆盖准确的依赖服务与失效事件。真实 Client Loader 组合保留一个主视图 Session，由 `skills/list` 返回目录，渲染其中的 Skill，并观察其 `SKILL.md` 地址到达右侧栏。

## 结果

AI 页面现在报告与 DSH 相同的 Session 与 preset 级 Skill 事实，不再猜测包内容。浏览目录不消耗模型 token；调用 `/name` 仍归现有 Skill 路径所有。在 DSH 定义可识别来源的 Skill 修改契约之前，该界面有意保持只读。
