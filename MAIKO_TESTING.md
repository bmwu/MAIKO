# MAIKO 测试与提交约定

按[实施与验收清单](MAIKO_CHECKLIST.md)定位需求和待验项。本页记录测试方法和各次验证的证据。

MAIKO 继承 DSH 的测试分层，并把“功能、场景、证据、提交”绑定在一起。覆盖率是底线，不代替核心链路验证。

## 功能提交规则

每个可独立验收的功能使用一个本地 Git 提交。提交只包含该功能的实现、测试、必要文档和快照；不得混入下一个功能或无关重构。

提交前至少完成：

1. 聚焦单元或组件测试通过。
2. 新增或修改的 `packages/*/*/src` 文件达到逐文件 100% statements、branches、functions、lines。
3. 受影响的真实组合、快照、进程或浏览器核心链路通过。
4. 相关类型检查、lint、约束检查通过；至少执行 `git diff --check`。
5. 测试名称描述用户场景，而不是内部函数名。

## 测试场景写法

测试名称采用“前置状态 + 用户或系统动作 + 可观察结果”。测试正文优先验证真实世界状态，例如文件、进程结果、持久化记录、UI 或协议输出，不把模型自述当作成功证据。

推荐：

```ts
it('uses ~/.maiko by default so a first launch cannot read or overwrite DSH state', () => {
  // arrange: no MAIKO_HOME override
  // act: resolve the product data root
  // assert: MAIKO and DSH roots are different
})
```

不推荐：

```ts
it('works', () => {})
it('tests resolveMaikoHome', () => {})
```

一组测试无法从名称直接看清场景时，在测试前补充 Arrange、Act、Assert 注释；场景已经由名称和少量变量完整表达时，不重复写机械注释。

## 继承的 DSH 测试层

| 层级 | MAIKO 用途 | 默认命令或证据 |
|---|---|---|
| 单元与组件 | 业务规则、状态机、路径、编辑器行为、UI 组件 | `pnpm vitest run <spec>` |
| 覆盖率 | 所有 package 源码的逐文件硬门槛 | `pnpm run test:coverage`，100% 四指标 |
| 真实组合 | 插件必须经过真实 Loader、Profile 和应用装配 | 测试 profile + Loader/app/process |
| 录制 Session 快照 | 对话、工具、协议、模型可见或用户可见输出 | `pnpm run test:snapshot` |
| 浏览器快照 | 工作台、知识、多 Tab、Changes、定时任务交互 | `pnpm run test:web` |
| 真实 API E2E | CLI 适配器与外部服务接入 | `pnpm run test:e2e`，无密钥时自跳过 |
| 预期输出 | 由维护者确认的复杂文本和结构输出 | `pnpm run test:expected` |
| 基准 | 启动、切换、检索、长会话和大知识库性能 | `pnpm run test:bench` |

## MAIKO 核心链路

下列链路不能只靠 mocked 单元测试关闭。实现对应功能时，必须补充表中证据，并在功能提交中一并落库。

| 编号 | 核心链路 | 必需证据 |
|---|---|---|
| C01 | 桌面启动 → 独立 MAIKO home/profile → 主窗口可用 | 路径单测 + 真实桌面启动 smoke |
| C02 | 新聊天 → 选择项目 → CLI runtime 创建/恢复会话 → 流式回复 | Loader/process 组合 + Session 快照 |
| C03 | 切换项目内会话 → 文档、Changes、上下文与对话同步切换 | 浏览器交互 + 状态持久化测试 |
| C04 | 知识树 → 多 Tab Markdown 编辑 → 保存 → 重启恢复 | 浏览器交互 + 文件系统集成测试 |
| C05 | Changes 悬浮框 → 查看改动 → 定位文档 | 浏览器快照 + diff 数据契约测试 |
| C06 | 定时计划 → 触发 → 运行记录 → 结果回写 | fake clock 单测 + 真实 Scheduler/Profile 组合 |
| C07 | Claude/Codex CLI → 启动、继续、审批、取消、异常退出 | 子进程集成测试 + 录制 Session 快照 |
| C08 | Hindsight 召回 → 注入上下文 → 保留/纠正记忆 | 检索单测 + 真实组合 + Token 预算断言 |
| C09 | 微信/飞书入口 → 去重 → 映射稳定聊天会话 → 回复 | 适配器契约 + 重放 fixture + Profile 组合 |
| C10 | 两台电脑同步 → 冲突识别 → 不覆盖较新文档/会话 | 双端 fixture + 冲突恢复集成测试 |

## Mock 边界

只 mock 昂贵、不可控或非确定性的边界，例如真实模型、远端 IM、系统时钟和发布服务器。边界以内尽量运行真实 Loader、Profile、持久化、文件系统和状态机。产品插件仅用 `ctx.plugin(...)` 的测试不算核心链路证据。

## 当前功能记录

| 功能 | 场景 | 覆盖与链路 | 状态 |
|---|---|---|---|
| MAIKO 独立数据目录 | 默认 `~/.maiko`；显式路径优先；`MAIKO_HOME` 生效；空值回退；子路径拼接；安全展示 | home-paths 聚焦单测与逐文件覆盖；C01 的路径部分 | 已实现，桌面启动 smoke 随桌面接线补齐 |
| 工作台项目默认收起 | 当前项目与树祖先默认不展开；点击项目后显示所属会话；显式展开/收起持久化且优先于产品默认；搜索仍可揭示目标会话 | 披露策略逐文件 100% 四项覆盖；Workspace 组件、Host Config、Client 注入和正式 Web patch 场景；C03 项目与会话归属部分 | 已实现；C03 的文档、Changes 与对话同步浏览器快照仍受 B-002 阻塞 |
| 知识 Markdown 编辑与预览 | 每篇文档默认编辑；按标签页保留编辑/预览选择；直接预览未保存草稿；相对图片按文档目录走认证路由；预览态仍可保存 | Controller、组件、路径工具逐文件 100% 四项覆盖；真实 Loader + Slot + Workspace Remote 编辑、预览、保存组合；C04 文档打开和编辑部分 | 已实现；完整浏览器快照仍受 B-002 阻塞 |
| 知识多 Tab 重启恢复 | 按 Session 保存已落盘文档的顺序、活动项和编辑/预览模式；最多保留最新 10 个；空白“未命名”、正文、版本与失败状态不入库；重启后从 Workspace Remote 重读最新字节；损坏存储清理，存储不可用降级；缺失文档成为可见失败 Tab | Persistence 与 Controller 逐文件 100% 四项覆盖；Context 自动恢复组件场景；真实 Loader + Slot + Workspace Remote 从存储恢复并重读文件；C04 重启恢复部分 | 已实现同一设备浏览器存储恢复；未保存正文不跨重启恢复，完整浏览器快照仍受 B-002 阻塞 |
| 知识 Markdown 搜索 | 按当前 Session 搜索工作区文件名；上一请求在新输入时取消；只显示 Markdown；方向键选择、Enter/点击打开、Escape/按钮清空；失败可重试；截断与部分扫描可见 | Context 请求状态与键盘交互逐文件 100% 四项覆盖；真实 Loader + Slot + Workspace Remote 搜索并打开右侧编辑器；C04 文档发现部分 | 已实现有界文件名搜索；Host 上限先于 Markdown 过滤，内容搜索与持久全文索引延后，完整浏览器快照仍受 B-002 阻塞 |
| 知识标签目录 | Host 从当前 Session 工作区派生 frontmatter 与正文标签；目录/标签统一切换；标签计数与文档下钻；点击回到同一多 Tab 编辑器；显式刷新；有界扫描遗漏可见 | Host 真实文件系统与认证路由、标签语法、线协议、侧栏交互逐文件 100% 四项覆盖；C04 知识整理部分 | 已实现；持久索引与文件监听延后，完整浏览器快照仍受 B-002 阻塞 |
| 知识图片画廊 | Host 扫描当前 Session 工作区真实图片；派生 Markdown/Obsidian 图片引用；缩略图、灯箱、元数据与关联文档跳转；版本化认证图片响应；有界扫描遗漏可见 | Host 真实文件系统与认证路由、图片引用语法、线协议、侧栏与 portal 灯箱交互逐文件 100% 四项覆盖；C04 知识整理部分 | 已实现只读画廊；上传/删除等待 DSH 受保护二进制 seam，完整浏览器快照仍受 B-002 阻塞 |
| 知识 Markdown 新建 | 主加号立即打开内存中的“未命名”编辑 Tab，空草稿不落盘，首次非空输入由 Host 生成时间戳文件；创建期间继续输入会在新版本上补写；失败保留草稿并可重试；次级操作仍可输入工作区相对路径精确创建；并发创建者不覆盖 | Workspace files 真实文件系统原子创建、并发命名、Controller 状态机、侧栏与主面板交互逐文件 100% 四项覆盖；真实 Loader + Slot + Workspace Remote 首次输入、并发编辑、补写组合；C04 文档创建部分 | 已实现；空草稿不跨重启恢复，完整浏览器快照仍受 B-002 阻塞 |
| 知识目录自动刷新 | 根目录和已展开目录监听外部新建、删除、重命名与同步结果；读取期间变化合并重读；删除父目录清理后代与展开态；折叠和卸载释放监听；不支持监听时回退首次列举 | 复用 Workspace files API 的 `createDirectoryWatch` + `DirectoryNode`；Knowledge、Files 与 API 组合覆盖率及 C04 知识树外部变化部分 | 已实现；标签与图片派生快照仍需显式刷新，完整浏览器快照仍受 B-002 阻塞 |
| 知识 Markdown 重命名 | 工具栏按钮或双击当前路径进入行内重命名；预填基础名称；Enter/失焦提交、Escape 取消；脏草稿先保存；版本过期与同级冲突不覆盖；部分移动明确提示两个路径 | Workspace files 真实文件系统、Remote 错误映射、Controller 保存到重命名顺序、组件交互与 Loader 组合；C04 文档身份变更部分 | 已实现同目录文件名修改；全库名称唯一、wikilink 改写与大小写专用改名延后，完整浏览器快照仍受 B-002 阻塞 |
| 知识 Markdown 跨目录移动 | Markdown 行拖到已有文件夹；嵌套文件拖回根目录；同目录空操作；打开的脏文档先保存并保留原 Tab；关闭文档直接移动；碰撞、版本过期、部分发布和越界拒绝不覆盖；待处理期间冻结重复操作 | Workspace files 真实文件系统规范双路径移动、Remote 错误映射、通用文件树拖放透传、Controller 保存到移动顺序、侧栏与主面板组件交互；相关 46 个测试文件 782 个场景，改动源码 100% 四项覆盖；C04 文档身份变更部分 | 已实现单 Markdown 文件在已有目录之间移动；目录树移动、全库名称唯一与 wikilink 改写延后，完整浏览器快照仍受 B-002 阻塞 |
| 知识 Markdown 永久删除 | 工具栏删除打开统一警告对话框；明确不可恢复与未保存草稿丢失；仅删除已观察版本；成功关闭当前 Tab 并选择相邻 Tab；冲突或失败保留草稿和对话框 | Workspace files 真实文件系统版本删除、Remote 错误映射、Controller 取消/冻结/Tab 选择、组件交互与 Loader 组合；C04 文档生命周期部分 | 已实现单文档永久删除；回收站恢复、目录/批量删除延后，完整浏览器快照仍受 B-002 阻塞 |
| 工作台会话作用域切换 | 点击会话替换 `mainView`；Conversation、Changes 和右侧文档布局按同一 Session 切换；返回时保留该 Session 的文档 Tab 与对话状态 | Workspace 真实 Session runtime、Conversation assembly、SidebarRight 双 Session 与持久化套件；Deliverables 双真实 Session Loader 场景；C03 非浏览器链路 | 已实现；组装浏览器快照仍受 B-002 阻塞 |
| MAIKO 桌面身份接线 | 首次启动先设置 MAIKO 应用名；所有 Desktop 路径位于 `MAIKO_HOME`；Host 兼容映射；`maiko://open`；MAIKO 安装包、发布载荷、八种语言文案 | 路径、启动、欢迎页、签名配置与发布器聚焦测试；C01 的进程内启动链路 | 已实现；真实打包应用启动和 Windows 卸载保护仍见 `MAIKO_BLOCKERS.md` |
| 会话 Changes 浮层 | 最新改动数量；默认收起；点击浮层；外部点击/Escape 关闭；选择文件复用右侧 review；无摘要、空摘要或过期摘要时隐藏 | 组件与事件索引逐文件 100% 四项覆盖；真实 cordis.yml + Loader + Session 事件 + Host 摘要 + Sidebar 导航；C05 diff 数据契约 | 已实现；组装浏览器快照仍受 `MAIKO_BLOCKERS.md` B-002 阻塞 |
