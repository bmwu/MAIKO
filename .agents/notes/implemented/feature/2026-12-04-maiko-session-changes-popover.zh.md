# Agent Note：MAIKO 会话 Changes 浮层

状态：已实现

[English](2026-12-04-maiko-session-changes-popover.md) | 中文

## 问题

MAIKO 的文档优先工作流需要所要求的 Codex 式 Changes 控件：位于当前 Session 头部、默认收起，并且能在不替换文档或对话的情况下查看改动文件。DSH 已经记录工作区改动、提供摘要与 diff、渲染轮次卡片，并拥有右侧 Sidebar 的 review 资源；缺少的只是 Session 级入口。

## 决策

扩展 `ui-deliverables`，不创建另一套改动后端。现有 Turn Definition 现在还会把通过校验的 `workspace/changes` 宣告发布到 Session view。头部 utility 选取最新宣告，通过现有摘要 store 读取，并用现有改动文件组件打开浅色的 portal 浮层列表。选择文件后关闭浮层，并在该文件上打开现有 `changes-review` 资源。

入口排序在 Session panel 控件和定时任务之间。没有宣告、摘要已不存在或摘要为空时不显示。再次点击入口、点击外部、按 Escape、释放 Session 或选择文件都会关闭浮层。

## 考虑过的替代方案

**创建 MAIKO Changes store。** 这会重复 DSH 的认证摘要、diff、缓存和 review 合约，还可能与轮次卡片不一致。

**列出成功的 write 调用。** 这会漏掉终端和其他文件系统改动，相比 DSH 已记录的工作区摘要是倒退。

**点击图标直接打开 review Sidebar。** 这会去掉所要求的快速悬浮查看，并让逐文件 review 成为查看当前改动集合的唯一方式。

## 验证

组件场景覆盖无宣告、读取中、已就绪、摘要缺失和空摘要；入口、外部点击和 Escape 关闭；以及逐文件 review 导航。View 场景覆盖完整替换、增量更新、排序与引用稳定。受影响源码达到 statements、branches、functions、lines 四项 100%。

真实测试 `cordis.yml` 通过仓库内 Loader 加载正式插件，保留一个含 `turn/start` 与 `workspace/changes` 事件的 Session，读取脚本化 Host 摘要，渲染头部入口，并通过 `ctx.sidebarRight.openResource` 打开记录文件。组装后的 Web 快照仍受已记录的 bundled Node header 阻塞 B-002 影响。

## 后果

MAIKO 在不增加平行状态模型的前提下获得了所要求的可见 Changes 工作流。浮层显示当前已加载的最新宣告，不合并多个轮次；历史轮次卡片和 review tab 继续用于查看较早轮次。Host 重启可能使旧摘要不可用，此时入口会正确消失。
