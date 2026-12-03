# Agent Note：知识界面原位重命名已观察的 Markdown 文件

状态：已实现

[English](2026-12-04-maiko-knowledge-document-rename.md) | 中文

## 问题

MAIKO 已经可以新建、编辑、预览和监听 Markdown 文档，但用户无法在“知识”内纠正文档名称。Hylo 已经在源码中定义了有价值的交互：原位编辑当前笔记标题、保留所在目录、移动文件前先保存脏内容、拒绝冲突，并在成功后更新当前标签页。

DSH 当时没有该动作的 Workspace Remote，但文件系统已经拥有所需修改规则。`moveFile` 锁定规范源与目标，保护已观察的源版本，拒绝已占用目标，发布目标，然后删除源文件。最后删除是独立效果，因此消费方必须区分完整重命名与目标已发布但源仍保留的结果。

## 决策

Workspace files 现在提供 `renameText(path, { name, version })`。它只接受文件名，从规范源路径派生同级目标，要求两个路径都位于所选 Session 工作区内，拒绝末端链接或已占用目标，并把已观察源版本和 `createIfAbsent` 目标意图传给 `ctx.fs.moveFile`。名称与当前文件名完全相同时执行带版本保护的空操作。

如果目标已经发布但源删除失败，Remote 返回带两个路径的 `workspace-file/rename-incomplete`。Client 必须假设两个文件都可能存在，不能像重命名完成一样更新标签页。其他文件系统失败会映射到稳定的重命名、冲突、过期、不存在或类型错误代码。

知识工具栏提供“重命名”，双击当前路径也会打开同一个行内控件。控件预选不带 `.md` 或 `.markdown` 的基础名称；输入裸名称时保留该扩展名。Enter 或失焦提交，Escape 取消，非法分隔符留在本地提示。控制器在操作期间冻结编辑，先保存脏草稿，再使用返回版本执行重命名，最后更新同一个标签页的身份、路径、标题与版本。

## 源码确认

- Hylo `internal/server/view/assets/content_pane.html` 与 `content_pane.js` 定义当前标题双击和菜单入口、预选基础名称、Enter、Escape、失焦、防重复提交、脏内容保存，以及成功后更新标签页路径。
- Hylo `internal/server/handler/vault_rename.go`、`internal/storage/vault.go` 与 `internal/storage/rename_test.go` 保持目录、校验文件名、拒绝冲突，并排队执行后续 vault 范围引用改写。
- DSH `packages/fs/fs/src/index.ts` 记录双效果移动结果；`packages/fs/fs-local/src/index.ts` 实现规范双路径锁、已观察源与缺失目标保护、目标发布，以及明确的 `sourceDeleted: false`。

## 验证

Workspace 集成测试使用真实本地文件系统覆盖内容不变的重命名、同名空操作、过期源、非法文件名、已占用同级目标、工作区外路径、末端链接、取消和文件系统错误映射。强制部分完成结果验证 Remote 会报告两个路径，而不是返回成功。

控制器测试覆盖干净文件重命名、脏草稿保存顺序、编辑冻结、返回版本传递、保存与重命名拒绝、目标已在另一标签页打开，以及关闭时取消。组件测试覆盖可见按钮和双击入口、预填名称、Enter、失焦、Escape、客户端校验、进行中状态、冲突、部分完成、已打开标签冲突和普通失败。真实 Loader 组合仍在 Knowledge 套件内，完整组装浏览器重放继续由 B-002 跟踪。

Workspace files 与 Knowledge 组合运行包含 25 个测试文件、366 个场景。变更的 Host 与 Client 源码保持 statements、branches、functions、lines 四项 100%。

## 考虑过的替代方案

**从浏览器直接调用本地文件系统。**这会绕过 Session 工作区解析、沙箱策略、版本保护、类型化失败，以及文件系统的规范双路径锁。

**把 `moveFile` 展示为原子重命名。**DSH 契约明确分别报告目标发布与源删除。隐藏部分完成状态可能留下两篇用户文档，而界面只显示一次已完成重命名。

**立即复制 Hylo 的 vault 范围名称唯一与链接改写。**MAIKO 还不拥有 Hylo 的 SQLite 笔记索引、wikilink resolver 或 rename job。本功能保证同目录冲突安全，并把更宽的索引支持行为记录为独立工作。

## 结果

用户可以不离开编辑标签页就重命名当前 Markdown 文档，未保存内容会先写入受保护文件版本，再改变名称。操作不会主动替换已有同级条目，并会让文件系统的部分完成结果可见。跨目录移动、vault 范围唯一、`[[wikilink]]` 改写，以及在两个写法解析到同一目标的文件系统上只改变大小写的重命名仍不支持。
