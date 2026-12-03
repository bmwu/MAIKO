# Agent Note：知识图片在 Session 工作区上复刻 Hylo 画廊

Status: implemented

[English](2026-12-04-maiko-knowledge-images.md) | 中文

## 问题

MAIKO 的知识目的地已经提供文件与派生标签，但用户要求的图片整理仍然缺失。文档预览可以渲染 Markdown 已经引用的图片，但用户不能浏览工作区图片集合、独立查看图片，也不能从图片回到使用它的文档。

Hylo 源码表明，图片界面是派生 vault 目录，不是装饰性的文件筛选。它扫描可识别图片文件、保存元数据、把 Markdown 与 Obsidian 图片嵌入提取到 `note_assets`、显示缩略图与灯箱，并解析关联笔记。DSH 已经有认证 Host 路由、Session 工作区解析、文件系统 seam 与不可变版本文件范式，但此包没有 Hylo 图片数据库，也没有受保护的二进制创建/删除 API。

## 决策

现有 Session 作用域知识目录现在会同时返回真实图片文件与标签。它识别 JPEG、PNG、GIF、WebP、AVIF 与 SVG，跳过隐藏目录、依赖目录、构建目录和覆盖率目录，最多纳入 2,000 张图片，并排除已知超过 10 MiB 展示上限的文件。任何遗漏都会把目录标为不完整，并增加独立的界面可见图片遗漏数。

有界扫描器本来就会为标签读取 Markdown，现在同时提取标准 Markdown 图片目标与 Obsidian `![[image]]` 嵌入。它移除 frontmatter 和 fenced code，排除远程及非图片目标，在每篇文档内去重，并按 basename 建立关联，匹配 Hylo 的 vault 范围图片链接语义。因此，同名图片会有意获得相同的关联文档列表。

认证 `api/knowledge.image` Host 路由会再次解析请求的 Session，只接受具有已知扩展名且经过归一化的相对图片路径，检查普通文件类型与字节大小，并把无版本或过期请求重定向到当前不可变文件系统版本。响应包含 `nosniff`、严格 CSP、私有缓存、固定图片 Content-Type，以及有界 GET/HEAD 行为。失败只暴露稳定的公开消息。

侧栏统一切换现在包含“目录”“标签”和“图片”。“图片”以两列懒加载缩略图网格展示。选择卡片会在 document body portal 灯箱中显示图片、路径、大小与关联文档；Escape、关闭按钮或背景都可以关闭灯箱。选择关联文档会调用现有知识控制器，因此仍在同一套受保护多 Tab Markdown 编辑器中打开。成功目录会在视图切换间缓存，并提供显式“刷新图片”操作。

## 源码确认

- Hylo 的 `internal/storage/image.go` 定义可识别格式、有界上传、vault 扫描、图片元数据、Markdown/wiki 图片解析，以及基于 basename 的关联笔记查询。
- Hylo 的 `internal/plugins/assets/plugin.go` 维护正文图片链接；`internal/server/view/images.go` 与 `home_images_section.html` 构造缩略图网格、链接数、元数据、分页和灯箱输入。
- Hylo 的 `internal/server/handler/vault_image.go` 确认展示响应头、支持类型、上传上限、路径检查与删除边界。
- DSH 的 `packages/api/session-controller/src/media-references.ts` 提供认证、有界、按版本重定向的文件展示范式。`workspaceFiles.scopeOf` 继续作为 Session 到工作区映射的权威。
- DSH Workspace files 当前提供受保护文本替换与有界二进制读取，但没有安全复刻 Hylo 上传或批量删除所需的受保护二进制创建与删除契约。

## 考虑过的替代方案

**只在浏览器文件树中筛选图片。**这只能列路径，无法提供有界缩略图、灯箱、关联文档，也不能与标签共用一个目录；结果还会取决于用户展开过哪些目录。

**在目录 JSON 内返回图片字节。**这样单个响应会随整个画廊增长，失去懒加载和不可变浏览器缓存，还可能一次缓冲很多个 10 MiB 文件。

**复用 `/api/file` 并向浏览器返回绝对路径。**该路由可以安全展示认证文件引用，但暴露 Host 工作区绝对路径会削弱 Session 作用域线协议，还会使目录依赖某个后端的路径写法。独立路由让浏览器地址保持相对于当前 Session。

**调用原始文件系统服务实现上传与删除。**这会绕过 DSH 现有 Workspace 修改契约、审批行为、版本保护与变更报告。画廊明确保持只读，直到存在受保护的二进制修改/删除 seam。

**立即嵌入 Hylo 的 SQLite 图片表与 watcher。**这会在产品行为得到验证之前引入第二套持久存储、迁移、watcher 生命周期和同步问题。未来可以让持久索引支撑同一按需线协议，而无需改变 UI。

## 验证

Host 测试使用真实 DSH 本地文件系统，覆盖图片发现、隐藏/生成目录排除、格式与大小上限、重复 basename、Markdown 与 wiki 嵌入、frontmatter/fenced/远程排除、确定性路径、Session 解析、认证路由注册与释放、GET/HEAD 版本重定向、Content-Type、安全响应头、字节上限、缺失与非文件目标、文件系统错误映射、取消和失败信息脱敏。线协议测试拒绝格式错误的图片元数据。侧栏测试覆盖图片数量、所有大小展示分支、缩略图 URL、不完整提示、灯箱、关闭按钮、背景、Escape、非 Escape 按键、无关联文档、打开关联文档、显式刷新、缓存与空状态。

7 个知识测试文件包含 32 个通过测试。知识包源码达到语句、分支、函数与行 100% 覆盖。5 项类型检查、针对改动文件的类型感知 lint、包 bundle 与依赖边界、43 项文档门禁，以及包含 15,210 个通过测试的完整 Client/Host GUI 清单均已通过。仓库级 lint 仍被 B-007 记录的无关既有 Agent preset 断言阻塞，完整组装浏览器回放仍受 B-002 阻塞。

## 后果

“目录”“标签”和“图片”现在描述同一个当前 Session 工作区。图片字节按需加载并可按版本缓存；关联派生复用有界 Markdown 扫描，不会为每篇文档增加一次请求。画廊有意保持只读与快照语义：外部修改会在显式刷新或 Session 切换后出现；上传/删除与持久 watcher 索引继续作为清晰的延后工作。
