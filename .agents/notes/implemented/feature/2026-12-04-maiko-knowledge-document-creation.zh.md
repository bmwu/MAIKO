# Agent Note：知识文档通过受保护的 Workspace 创建

状态：已实现

[English](2026-12-04-maiko-knowledge-document-creation.md) | 中文

## 问题

MAIKO 的“知识”已经可以浏览、编辑、预览和保存 Markdown 文档，但不能直接开始一篇文档。把用户送到无关的文件界面会打断文档优先工作流；让浏览器直接调用原始文件系统，则会绕过 DSH 已经拥有的 Session 工作区与冲突保护。

Hylo 源码确认了一项有价值的产品行为：笔记从知识界面内开始，获得不会冲突的 Markdown 路径，并直接在编辑器中打开。Hylo 的准确流程是在输入第一个字符后创建 `Untitled <timestamp>.md`，随后支持重命名。MAIKO 现在已有受保护的重命名路径，但首字符创建还需要本功能不拥有的未保存标签身份、自动保存时序与恢复规则。

## 决策

Workspace files Host 服务新增 `createText`。它解析所选 Session 工作区，拒绝空路径和逃逸路径，检查整文件字节上限，在不跟随末端条目的情况下确认缺失，再通过带 `createIfAbsent` 的 `ctx.fs.writeText` 在 `workspace-write` 策略下发布。已有文件、目录、链接与并发创建者都会保留，并报告为 `workspace-file/already-exists`。只有解析后的目标仍位于工作区内时，文件系统后端才可以补齐缺失的父目录。

“知识”侧边栏在“目录、标签、图片”旁增加一个加号。行内表单接受工作区相对 Markdown 路径。末级名称没有扩展名时自动补 `.md`；绝对路径、URL 风格前缀、遍历段、空路径段和其他扩展名会在请求前被拒绝。空文档创建成功后立即作为 ready 编辑标签页打开，并刷新工作区目录树与派生目录代次。冲突和传输错误保留在表单内展示。

这里准确借鉴的是 Hylo 的知识界面内新建与冲突安全，而不是“输入首字符后创建”或自动 Untitled 命名。受保护重命名现在已经提供一个前置条件；稳定的未保存身份、自动保存与恢复仍是独立产品决策。

## 源码确认

- Hylo 的 `internal/storage/vault.go` 实现 `CreateUntitledNote`、时间戳命名、后缀去重与首字符后创建；`internal/storage/create_untitled_test.go` 覆盖冲突、并发与非法目录。
- Hylo 的 `internal/notes/write.go` 确认 CLI 路径只创建 Markdown，并拒绝冲突。
- DSH 文件系统契约已经定义 `createIfAbsent`；本地 provider 通过 hard-link no-replace 原语发布，保留并发胜者，并报告 `FS_NOT_OBSERVED`。
- DSH Workspace files 服务已经拥有 Session 工作区解析、变更包含检查、字节上限、沙箱策略和 Remote 错误映射，因此受保护创建应与受保护替换并列，而不是放在浏览器中。

## 验证

Host 集成测试使用真实本地文件系统，覆盖 UTF-8 创建、补齐父目录、保留已有内容、拒绝工作区外与软链接逃逸、字节上限、文件系统错误映射、取消及并发创建者。控制器测试覆盖无需回读的 ready 标签页、结构化与传输失败、已有打开标签页、被替代创建及拆除取消。侧边栏测试覆盖路径规范化、非法路径、冲突与普通错误、取消、重复提交、根目录刷新及卸载后的延迟结果。

Workspace files 与 Knowledge 源码必须保持 statements、branches、functions、lines 四项 100%。功能提交前还必须通过 typecheck、聚焦 type-aware lint、包构建、依赖边界、文档门与完整 GUI 测试清单。本机缺少 Node-API headers 时，完整组装浏览器重放继续由 B-002 跟踪。

## 考虑过的替代方案

**完全照搬 Hylo，在输入第一个字符后创建 Untitled 草稿。**受保护重命名现在已经存在，但该流程仍需要稳定的未保存标签身份、冲突安全的延迟命名、自动保存时序与恢复。只复刻表面的延迟仍会让标签页与文件身份分叉。

**通过浏览器文件系统 API 创建。**这可以少一个 Remote 方法，但会绕过 Session 工作区解析、沙箱策略、原子冲突处理，以及受保护保存已经使用的错误分类。

**复用字符串替换编辑器工具。**该工具面向模型并要求绝对路径。让确定性的产品 UI 依赖模型工具，会把 Host 路径词汇泄漏到浏览器，并让功能可用性依赖 Agent 工具配置。

## 结果

用户现在可以不离开“知识”就创建并开始编辑 Markdown 文档，而且创建路径绝不会覆盖已有条目。首个版本直接来自 Host 的原子发布结果，后续保存继续使用现有 compare-and-swap 替换契约。同目录重命名与单文档永久删除现在已经可用；移动、回收站恢复、延迟 Untitled 草稿与富文本原位编辑仍是独立工作，不作为暗含能力。
