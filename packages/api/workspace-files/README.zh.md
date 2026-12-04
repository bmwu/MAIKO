---
description: "面向 Web GUI 的工作区文件服务：有界文件读取、受保护的精确路径与自动命名文本新建、替换、重命名、跨目录移动与永久删除、按目标监听文件系统变化，以及工作区根内的目录列举和搜索。"
kind: "package-reference"
---

# @deepseek-ai/dsh-api-workspace-files

[English](README.md) | 中文

## 概述

预览 Session 可读文件，并安全新建、替换、重命名、移动或永久删除工作区 UTF-8 文件。服务读取文本分页与字节窗口、解析关联路径、报告元数据、监听直接变化，并按名称或相对路径搜索。受保护的变更使用观察版本且不覆盖已有目标；移动关闭的目录树条目时使用 Host 刚检查到的当前版本。所有变更都限制在 Session 工作区内。文件读取与文件监听可指向工作区外路径；目录列举、目录监听、搜索和变更仍从工作区根出发，但列举可跟随解析到工作区外的链接。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

把本包与 `dsh-fs`、`dsh-sandbox-policy`、Session store 和 Typert Gateway 一起挂载；bundle 把它紧随 Session Controller 之后挂载。每个方法都在线路上携带 Session 身份，Client 调用 `remote.workspaceFiles.read(sessionId, path, range, signal)`、`stat(sessionId, path, signal)`、`createText(sessionId, path, request, signal)`、`writeText(sessionId, path, request, signal)`、`renameText(sessionId, path, request, signal)`、`moveText(sessionId, path, request, signal)`、`deleteText(sessionId, path, request, signal)`、`readBytes(sessionId, path, options, signal)`、`list(sessionId, path, signal)`、`search(sessionId, request, signal)` 或 `changes(sessionId, path, signal)`，从不自己指定根。Host 对 live Session 使用沙箱策略解析出的工作区根，cold Session 则读取持久化 header 旁投影缓存中记录的目录，再回退到 header 目录；它不会激活 Agent、读取事件正文或借用父 Session 的根。`workspaceFiles.scopeOf(sessionId, signal)` 把这一解析提供给打开同一种 `session/<id>/<path>` 地址的其他 Host 服务。live 操作不要求挂载 Session persistence；未挂载时 cold Session 无法解析，Gateway 返回 `gateway/lookup-not-found`。

| 方法 | 返回 | 用途 |
|---|---|---|
| `stat(path)` | `WorkspaceFileStat { absolutePath, version, bytes? }` | 一个普通文件的身份、版本与大小，不含内容 |
| `read(path, { offset?, limit? })` | `WorkspaceFileText` = stat + `{ offset, text, lines, eof }` | UTF-8 文本文件的一个行窗口；`lines` 计行数，使单个空行与越过文件末尾的页可区分 |
| `createText(path, { text })` | `WorkspaceFileCreateResult` = stat + `{ operation: 'create' }` | 仅在路径不存在时原子新建工作区内 UTF-8 文件 |
| `createUntitledText({ directory, text })` | `WorkspaceFileCreateUntitledResult` = 创建结果 + `{ relativePath }` | 在已有工作区目录中创建自动命名的 Markdown 文件，且不覆盖并发创建者 |
| `writeText(path, { text, version })` | `WorkspaceFileWriteResult` = stat + `{ operation: 'update' }` | 仅当观察到的版本仍为当前版本时，原子替换工作区内已存在的文本文件 |
| `renameText(path, { name, version })` | `WorkspaceFileRenameResult` = stat + `{ operation: 'rename', previousAbsolutePath }` | 仅当同目录目标不存在时，重命名已观察的普通文件 |
| `moveText(path, { directory, version? })` | `WorkspaceFileMoveResult` = stat + `{ operation: 'move', previousAbsolutePath }` | 保留文件名，把普通文件移动到工作区内已存在的目录 |
| `deleteText(path, { version })` | `WorkspaceFileDeleteResult { operation: 'delete', absolutePath }` | 只永久删除工作区内已观察的普通文件 |
| `readBytes(path, { range?, baseFile? })` | `WorkspaceFileBytes` = stat + `{ offset, data, eof }` | 以 `Uint8Array` 返回完整文件或有界字节范围；可从另一个文件所在目录解析目标 |
| `list(path)` | `WorkspaceDirectoryListing { path, entries, truncated }` | 一个目录的直接子项 |
| `search({ query, excludedPaths, includeHidden, respectGitignore })` | `WorkspaceFileSearchResult { matches, truncated, incomplete }` | 工作区任意位置中名称或相对路径包含查询的条目 |
| `changes(path)` | `WorkspaceFileWatchFrame` 流 | 订阅就绪确认，随后为单个文件或目录直接子项的失效通知 |

### 寻址与路径

`read`、`readBytes`、`stat`、`writeText`、`renameText`、`moveText` 与 `deleteText` 接受绝对路径或相对于所选 Session 工作区根的路径。组合文件系统决定路径是否可读；本服务不额外要求文件读取限定于工作区。变更始终要求目标位于工作区内。`renameText` 接受文件名而不是路径，并从规范源路径派生同级目标。`moveText` 接受工作区相对的已有目录并保留源文件名。`readBytes` 携带 `options.baseFile` 时，从基准文件所在目录解析相对目标 `path`，基准文件或目标文件位于工作区外时同样适用。基准文件本身接受绝对路径或工作区相对路径。两个文件执行相同的普通文件检查；目标为空、绝对路径、URL 或含 NUL 时拒绝。文件结果报告文件系统执行环境中的绝对路径。`list` 接受通过“文件读取与目录检查”一节所述工作区检查的目录，并以相对于该根的路径报告它。`changes` 使用相同的路径解析：文件监听沿用文件读取权限，目录监听通过同一工作区检查。

### 分页

`read` 返回一个行窗口，绝不返回整个文件。`range.offset` 是 1 起算的首行，缺省为 1；`range.limit` 是该页最多的行数，缺省为 `maxLines` 且不得超过它——更大的 limit，或不是正整数的 offset / limit，都是 `gateway/bad-request`。行以 `\n` 结束，末尾的 `\n` 是最后一行的终止符而不是再起一空行，所以两行文件就是两行。页的 `text` 以 `\n` 连接各行，最后一行之后不带终止符；`eof` 在该页含文件最后一行时为 true，offset 越过末尾则返回空页且 `eof` 为 true。每页还带上前置 stat 得到的文件 `version`，消费方据此分辨新页与旧页，以及 `bytes`——后端能报告时的整文件大小。服务只把文件读到该页之后的第一个字符为止，所以再大的文件每次请求也只占一页内存。

### 二进制读取

`read` 按行分页，绝不按字节；字节窗口走 `readBytes(path, { range: { offset?, length? } })`。`options.range.offset` 是 0 起算的首字节，缺省为 0；`options.range.length` 是窗口最多的字节数，缺省为 `maxBytes` 且不得超过它——更长的窗口以 `too-large` 失败而不是被截短，不是整数或越界的 offset / length 则是 `gateway/bad-request`。窗口以 `Uint8Array` 类型的 `data` 返回，到文件末尾时短于 `length`，位于或越过末尾时为空；窗口含文件最后一个字节时 `eof` 为 true。不做任何解码，也不按二进制拒绝，因此图片或含 NUL 的文件在 `read` 以 `not-text` 失败之处仍可读出。与页一样附带同一 `version` 与 `bytes`。

必填的选项对象传 `{}` 时，在 `maxFileBytes` 上限内读取完整文件；传 `{ range: {} }` 时，在 `maxBytes` 上限内读取默认字节窗口。超大完整文件失败，不截断。`baseFile` 与 `range` 可以组合，窗口始终不受完整文件上限约束。二进制 Remote 使用 Connection 的 multipart 响应传递 JSON 元数据与原始字节；生成的 Client 直接返回 `Uint8Array<ArrayBuffer>`，无需 base64 解码。调用方取消会传到文件系统。端点返回数据，不提供可导航的文档。

### 受版本保护的文本替换

`writeText(path, { text, version })` 通过带 `replaceIfVersion` 的 `ctx.fs.writeText` 替换完整 UTF-8 文件。`version` 是 `read` 或 `stat` 返回的不透明标记；文件在发布前发生变化时，调用以 `workspace-file/stale-version` 失败，并保留较新的内容。替换文本不得超过 `maxFileBytes`。端点不会创建文件、跟随末端符号链接、写入目录或写入解析到 Session 工作区外的目标。它使用以该工作区为根的 `workspace-write` 策略，仅在原子发布成功后返回新版本和 UTF-8 字节数。

### 受保护的文本新建

`createUntitledText({ directory, text })` 由 Host 负责命名。它按 Host 本地时间生成 `Untitled YYYY-MM-DD HH-mm-ss.md`，名称被占用时依次尝试 `(2)`、`(3)` 等数字后缀。目标必须是已有的工作区相对目录、解析后仍位于 Session 工作区内，且末端不能是链接。每个候选都沿用 `createText` 的 `createIfAbsent` 发布，因此并发调用仍能得到唯一名称；内容与完整文件字节上限也完全相同。

`createText(path, { text })` 通过带 `createIfAbsent` 的 `ctx.fs.writeText` 发布完整 UTF-8 文件。已有文件、目录或链接，以及初次缺失检查后抢先成功的并发创建者，都会以 `workspace-file/already-exists` 拒绝且保持原内容。请求路径与解析后的每级祖先必须留在 Session 工作区内；文件系统后端可以补齐缺失的父目录。初始文本不得超过 `maxFileBytes`。调用沿用替换操作的 `workspace-write` 策略，仅在原子发布成功后返回规范路径、新版本与字节数。

### 受保护的文本删除

`deleteText(path, { version })` 通过 `ctx.fs.deleteFile` 永久删除一个已存在的普通文件。它会在删除前应用不透明的比较并交换版本保护，因此较新的文件会保留，并以 `workspace-file/stale-version` 报告。请求路径必须留在 Session 工作区内；末端链接、目录、不存在的路径或工作区外目标都会被拒绝。成功时返回已删除文件的规范路径。这不是回收站操作，API 也不提供恢复命令。

### 受保护的文本重命名

`renameText(path, { name, version })` 只修改已观察普通文件的末级名称。它裁剪 `name`，拒绝空名称、路径分隔符、NUL、`.` 与 `..`，在规范源目录内派生目标，并把任何已有同级条目拒绝为 `workspace-file/already-exists`。源与目标都必须留在 Session 工作区内。源版本使用与 `writeText` 相同的不透明比较并交换保护；名称与当前文件名完全相同时执行受保护空操作。

文件系统在同一个双路径锁内先发布不存在的目标，再删除源文件。这两个效果不是一次原子重命名。目标发布成功但源删除失败时，服务返回带两个路径的 `workspace-file/rename-incomplete`；调用方必须假设两个文件都可能存在，不能把操作展示为完成。只改变大小写且解析到同一文件系统目标的名称会报告为目标已存在。服务不强制 vault 范围文件名唯一，也不重写 Markdown 链接。

### 受保护的文本移动

`moveText(path, { directory, version? })` 保留源文件的 basename，并把目标指向一个已有的工作区相对目录；空目录表示工作区根。源、目录与目标都必须解析在 Session 工作区内，目标必须不存在，末端链接不能充当目录目标。已打开的编辑器会先保存脏草稿，再提供观察版本。关闭的目录树条目省略版本，由 Host 使用文件系统移动前刚检查到的版本保护操作。

与重命名相同，目标发布与源删除是在文件系统规范双路径锁下完成的两个效果。源文件残留时返回 `workspace-file/move-incomplete`；其他失败继续按版本过期、不存在、类型错误、目标占用或 `workspace-file/move-failed` 分类。同目录请求是受保护空操作。

### 文件读取与目录检查

每个带路径的操作都先通过 `lstat` 拒绝不存在的路径或错误的文件类型；读取文件的操作还拒绝末端符号链接，包括指回工作区内的链接。`list` 改为跟随末端链接——任何平台上的目录符号链接，包括 Windows 目录联接——要求它解析为目录，因此被链接的目录与其目标一样可列举。该目录随后以两种方式之一通过工作区检查：它解析到工作区根内，或文件系统后端所解析的路径由工作区根逐级经子项名称向下写出。第二种方式接受工作区内解析到工作区外的链接及其下的目录。它比较后端对根的写法与对目录的写法，两者都是绝对路径，已展开主目录前缀且未跟随链接，因此从不解析请求字符串本身。含 `..` 段的写法不符合，因为链接之后的 `..` 段指向链接目标的父目录。工作区根外的绝对路径、`~`，以及解析到工作区根外的 `..` 路径是 `workspace-file/outside-workspace`。列举结果以解析后的位置命名工作区根内的目录，以其在根下的子项名称命名工作区根外的目录。`changes` 对被监听的目录执行同一检查。文件操作随后通过组合文件系统解析和读取，不做额外的工作区包含检查。配置的分页、窗口、完整文件和目录列举上限仍然适用。文本页还拒绝无效 UTF-8 与 NUL 字节；字节读取不解码内容。读取或列举的空路径是 `gateway/bad-request`。

<a id="search"></a>
### 搜索

`search` 对 `query` 做 trim，结果为空时以 `gateway/bad-request` 拒绝。不含 `/` 的查询按名称匹配，含 `/` 的查询按以 `/` 连接的工作区相对路径匹配；两者都为不区分大小写的子串匹配。匹配包含文件与从文件推导并去重的祖先目录；空目录不出现。`excludedPaths` 不含 `/` 的值按任意深度的名称排除，含 `/` 的值只排除根下的精确相对路径；所有 glob 元字符均按字面处理。`includeHidden` 为 false 时跳过隐藏文件与目录；VCS 元数据始终排除。

`respectGitignore` 使用 ripgrep 原生忽略规则，包括其仓库检测、嵌套与祖先 `.gitignore`、`.git/info/exclude`、全局 Git 排除文件及 `.ignore`。关闭时传入 `--no-ignore`。本服务不解析 Git 配置，也不把 `core.ignorecase` 用于忽略匹配。`maxFileBytes` 不限制忽略文件；读取错误沿用 rg 的退出语义。

每次调用通过按需获取的 `subprocess` 运行打包的 `rg --files --sort=path`。最多处理 rg 列出的 `search.maxEntries` 个文件，在此有界文件集内按深度与路径排序并截到 `search.maxResults`；匹配数超过结果上限时置 `truncated`。额外的一条文件记录只用于检测超限，不贡献匹配。超过文件数上限会终止 rg 并置 `incomplete`，rg 退出码 2 同样表示部分结果；退出码 1 表示无结果。链接文件与目录均不返回，也不跟随。取消信号传给子进程，调用等待进程清理后以 signal 的 reason 拒绝。缺少 subprocess、启动或执行失败以及超时均以 `workspace-file/search-failed` 失败，消息说明具体原因；不回退到 JS 遍历，其他文件操作不受影响。

### 变更流

`changes` 是 `stream` 模式的 Remote，只接受目标路径。Host 从 `stat` 取得实际目标类型；只要当前类型是目录，就要求位于工作区内，目标类型变化后也执行该检查。一代流先注册观察队列、解析目标并建立 `fs.watch`，然后产出 `{ kind: 'ready' }`。随后产出 `{ kind: 'change', change }`，其中 `change` 为当前 stat 元数据 `{ absolutePath, version }` 或 `{ absolutePath, absent: true }`。本地提供方使用 Chokidar，目录仅监听直接子项。匹配目标的 `fs/observed` 也触发失效。流在初始化期间排队变化。取消会独立于消费方拉取帧的进度关闭 watcher，流或插件拆除等待关闭完成。父目录保持存在时，缺失文件仍可监听同一路径的重建。

### 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `maxBytes` | `2097152`（2 MiB） | 单页文本与单个字节窗口的字节上限（含）；更大的页或窗口失败 |
| `maxFileBytes` | `33554432`（32 MiB） | 完整文件 `readBytes`、`createText` 初始文本与 `writeText` 替换文本的字节上限（含）；更大值以 `too-large` 失败 |
| `maxLines` | `5000` | 页大小的缺省值与上限（行）；更大的 `limit` 被拒绝 |
| `maxEntries` | `2000` | 返回目录条目数上限；其余丢弃并报告截断 |
| `search.maxResults` | `512` | 返回匹配数上限；更多匹配置 `truncated` |
| `search.maxEntries` | `100000` | 处理 rg 输出的文件数上限；发现额外文件时终止进程并置 `incomplete` |
| `search.graceMs` | `3000` | 进程终止宽限期（毫秒） |
| `search.timeoutMs` | `30000` | 搜索截止时间（毫秒）；到期拒绝调用 |
| `search.stderrMaxBytes` | `65536` | 子进程 stderr 诊断保留字节上限 |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-api-workspace-files)是每个可接受字段及其 JSDoc 的完备来源。

### 失败

每种失败都是一个带类型化 details 的 `RemoteError` 代码，声明于 [`src/types.ts`](src/types.ts)：`workspace-file/not-found`、`workspace-file/outside-workspace`（目录列举、监听或变更）、`workspace-file/watch-unsupported`（监听初始化失败）、`workspace-file/too-large`（带 `limit`，即适用的页、窗口、完整文件或变更上限）、`workspace-file/not-text`、`workspace-file/not-regular-file`（`kind` 为 `directory`、`symlink` 或 `other`）、`workspace-file/not-directory`（`kind` 为 `file`、`symlink` 或 `other`）、`workspace-file/stale-version`、`workspace-file/already-exists`、`workspace-file/rename-incomplete`、`workspace-file/rename-failed`、`workspace-file/move-incomplete`、`workspace-file/move-failed`、`workspace-file/delete-failed` 以及 `workspace-file/write-failed`。调用方按代码分支，绝不按消息文本。

### Client 文件资源

浏览器导出向 `ctx.resources` 注册 `file` 提供方，要求 `resources`、`remote` 和 `remote.workspaceFiles` 在场。bundle 中单个 `workspace-files` 条目供应两面；Client 没有单独配置。组件通过 `useResource<'file'>(address)` 读取 `WorkspaceFileStat { absolutePath, version, bytes? }` 元数据，文本与字节内容另经对应 Remote 读取。任何 UI（包括 Global）访问同一完整地址都共享观察。

客户端工作区目录树还可以从 `@deepseek-ai/dsh-api-workspace-files/client` 导入 `createDirectoryWatch(remote)` 与 `DirectoryNode`。适配器监督一条直接条目 `changes` 流，并产出 `ready` 或 `change`；节点持有该流及其子节点、把失效通知与读取合并、恢复指定后代，并关闭已移除或折叠的子树。目录树消费方提供列举回调，并拥有全部可见状态、失败、展开偏好与渲染。功能插件通过 `dsh.client.external` 请求该 API 运行时行，而不从另一个功能插件导入运行时值。

`session/<sessionId>/<path>` 地址携带授权 Session，以及相对或绝对路径；前导斜杠保留，例如 `dsh-resource://file/session/s//etc/hosts`。Host 原样接收路径，负责解析与权限检查；Client 不需要 Session `cwd`。`absolute/<path>` 仍可解析，但没有授权 Session，以 `workspace-file/unknown-workspace` 失败，不借用当前或 Tab Session。不支持的地址以 `workspace-file/unsupported-address` 失败。语法由 [workspace-path](../../util/workspace-path/README.zh.md) 定义；Resource 泛型层只认地址和 `signal`。

提供方等到 Host 的 `ready` 帧后才发首次 `stat`，读取期间将变更排队，随后将跟随者绑定到 `stat.absolutePath`。排队与实时变更都按该 Host 返回路径匹配。新版本或消失通知会重新 stat，同时更新路径、版本和字节大小；重复版本被忽略。stat 失败后仍跟随地址，后续目标变化可使其恢复。如果监听在 ready 前结束，包括 `watch-unsupported`，未取消的提供方仍执行一次 stat 并产出结果。帧是 `RemoteResult` 值，编程异常不被捕获。

每个 Session 加请求路径对应一条受监督的 `changes` 流，同一目标的消费方共享该流。跟随者按反斜杠归一为斜杠的绝对路径匹配。载体掉线由 Gateway 监督器重连，新 ready 帧触发重新 stat；Host 结束或终态失败的流会结束其跟随者，最后的元数据仍可读取，直到重新打开。最后一个跟随者离开时释放流，后继流等待该释放完成，插件拆除等待所有在途关闭。提供者声明 `ResourceProtocolMap.file`；文本预览声明其 Sidebar 行号导航参数。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内幕——点击展开</summary>

### 设计概念

经 `ctx.fs` 的读取使用后端的读取权限；沙箱后端限制写与编辑，而不限制读取。Typert lookup 从 live Session 的沙箱工作区根，或 stored Session 在持久层 header-only `stat` 旁缓存的目录导出 `WorkspaceFileScope`，所以 cold subagent Session 不需要激活 Agent 或读取事件正文。本服务增加普通文件检查与有界传输。目录操作执行其文档所述的工作区检查，受保护替换则要求解析后严格位于工作区内，并把同一根传给文件系统写策略。页从 `streamText` 切出，后者逐块解码并拒绝非 UTF-8：切页器对窗口之前的行只计数不保留，对窗口内的每个片段先按字节上限验收再缓冲，并在窗口之后的第一个字符处返回。流之前的一次 `stat` 给出页所报告的版本与大小。

完整文件读取将大小上限检查交给 `fs.readBytes`，并通过二进制 Remote 返回原始字节。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | `WorkspaceFiles`：`workspaceFiles` 服务与 Remote 命名空间、`Config`、路径检查、切页器、`read`、`readBytes`、`createText`、`writeText`、`renameText`、`moveText`、`deleteText`、`stat`、`list`、`search` |
| [`src/search.ts`](src/search.ts) | rg 参数、文件祖先推导、排序与有界搜索 |
| [`src/changes.ts`](src/changes.ts) | `WorkspaceChangeFeed`：目标监听、匹配的 `fs/observed` 通知与每代流各自的队列 |
| [`src/descent.ts`](src/descent.ts) | `workspaceDescent`：后端对目录的写法是否等于根的写法后接子项名称 |
| [`src/types.ts`](src/types.ts) | 线路类型与 `RemoteErrorDetailsMap` 错误码，以 `./types` 发布给 Client 包 |
| [`src/client/index.ts`](src/client/index.ts)、[`provider.ts`](src/client/provider.ts)、[`change-feed.ts`](src/client/change-feed.ts) | 浏览器插件、文件元数据与按目标建立的变更流 |
| [`src/client/types.ts`](src/client/types.ts)、[`remote.ts`](src/client/remote.ts) | 资源值、参数、Client 错误码与生成的 Remote 类型 |

Typert 生成 `./typert` 与 `./remote` 暴露的 Host 与 Client Remote 产物。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [文件系统能力](../../fs/fs/README.zh.md)——本服务经由读取的 `ctx.fs` 约定，含 `fs/observed` 与 `readByteRange`。
- [沙箱策略](../../sandbox/sandbox-policy/README.zh.md)——Session 工作区根的来源。
- [Remote 装配](../../api/remotes/README.zh.md)——Client 包如何触达 `workspaceFiles` 命名空间。
- [Client 资源](../../client/resources/README.zh.md)——资源模型、`useResource`、pin 与提供者生命周期。
- [工作区路径辅助](../../util/workspace-path/README.zh.md)——`fileAddressFor` 与 `parseFileAddress`，两端共享的 `dsh-resource://file/…` 地址语法。
- [Sidebar 文本预览](../../client/ui-sidebar-documentpreview/README.zh.md)——经 `file` 提供者跟随文件并读取其页的 tab 类型。

-----

<a id="model-experience"></a>
## 模型体验

无，本包不注册任何工具、不贡献提示词章节、不追加任何会话事件。

#### KV Cache 影响

无；本包既不装配也不发送提供方请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **提供方监听支持**——包括 SSH 在内的不支持后端报告 `watch-unsupported`；普通读取与手动刷新仍可用，不轮询外部变化。
- **Linux 父目录重建**——父目录删除并重建后的自动监听恢复仍延期，见 [fs-local](../../fs/fs-local/README.zh.md)。
- **目录从工作区根出发**——目录列举与监听只能经工作区根下的链接到达 Session 工作区外的目录；文件读取与监听沿用文件系统后端的读取权限。
- **变更范围较窄**——本包提供受保护的文本新建、替换、单文件重命名或跨目录移动，以及单文件永久删除。目录树移动、目录删除、回收站恢复与附件写入仍在本包范围之外。
- **不检测链接成环**——指回自身某个祖先的目录链接在每一层都会再次列出，无论它位于工作区内还是经离开工作区的链接到达。每次 `list` 调用只返回一层，每个目录监听只覆盖一层，因此没有调用会递归；路径中的链接数超过平台在一条路径内解析的上限时，以文件系统后端的错误失败。
- **没有总行数**——页只报告 `eof`，不报告后面还有多少行；需要总数的消费方要翻到末尾或按 `bytes` 估算。
- **超长单行没有页**——超过 `maxBytes` 的单行在包含它的每个窗口都以 `too-large` 失败，因为页按行而非按字节切。
- **读取不具备事务性**——结果元数据来自内容读取之前的 stat；并发写入可能使报告版本与返回内容不一致。
- **generation 队列无界**——一个 `changes` generation 会缓冲操作观察与目标失效通知直到消费方 pull；停滞的消费方会在流的生命期内持续增长 Host 内存。
- **`maxEntries` 限制的是答案，不是列举**——`list` 让 `ctx.fs.listDir` 列出全部子项后再截断数组，远超上限的目录仍让 Host 付出整个列举的代价（`fs-local` 上每个子项一次 stat）；要限制这份工作，需要文件系统 seam 的 `listDir` 支持上限。
- **搜索执行环境**——每次搜索重新运行 rg，不维护索引。子进程提供方必须能执行 Host 打包的二进制，并与文件系统共享工作区；不满足时搜索失败，包括缺少该路径的 SSH 配置。文件数上限前的路径前缀可能漏掉较浅的匹配；`incomplete` 明确报告这种不完整性。
- **失效流保留元数据**——Host 结束 `changes` 或流终态失败后，已打开的值保持最后已知状态，直到重新打开。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
