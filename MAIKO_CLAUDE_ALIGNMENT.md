# MAIKO 工作台的 Claude 会话与文档变更

2026-12-16 · 调用链核验与隔离实验 · 对应[实施清单](MAIKO_CHECKLIST.md#claude)的 U23–U30。正式适配器已接入工作台。已安装客户端需重新打包后才会使用新实现。

**[Claude Agent SDK 保持主会话](packages/api/session-controller/src/claude-chat.ts)，DSH 继续执行工作区工具。** 通过 SDK 的进程内 MCP 工具传递结构化参数。工具结果返回同一条正在等待的请求，用户只提交一次问题。DSH 每一步仍有独立的权限校验、文件版本、工具记录和取消信号。

## 问题复盘

| 现象 | 核验结果 | 对接要求 |
|---|---|---|
| 一次查资料反复启动 Claude | 一轮有 31 个模型步骤、30 次文件操作。现有适配器每次调用都启动进程并在结束时清理，恢复相同会话 ID 仍会重跑启动逻辑。 | 分别计数用户轮、模型步骤、进程和 Hook，不能把会话 ID 一致当成复用进程的证据。 |
| 两次工具请求解析失败 | 两次均有回复长度 Hook 阻止结束。第一轮返回的编辑参数本身也包含无效 JSON。第二轮先返回读请求，重写后又返回编辑请求。适配器累加文本后只解析一次。 | 工具请求通过结构化通道传递。普通正文即使含旧标记也只显示，拒绝或参数错误必须关联原调用，禁止自动重放整轮。 |
| 查历史时读取应用包失败 | DSH 的开发上下文注入了实现目录。安装版 Electron 的 fs 将 app.asar 视为目录，原生文件系统将它视为文件。文档读取工具按类型拒绝。 | 办公配置移除开发上下文。查历史走已授权的会话数据源。保留文件类型检查和开发配置。具体历史入口见 W11。 |
| 后台同步写入量大 | Claude 用户设置的启动与停止 Hook 均触发旧同步。一次同步可能多次完整改写状态文件。磁盘报告记录了大量写入，未记录系统杀进程。 | 只隔离 MAIKO 发起的 Claude 会话。保持外部 Claudian 设置不变。同步改造与召回去重分别验证。 |

## 参考实现的边界

| 来源 | 已核实的实现 | 复用范围 |
|---|---|---|
| Claudian | 本机安装版 2.3.30 的编译产物有持久会话分支。参考源码 2.3.50 的 ChatExecutionCoordinator 获取 persistent 会话，ClaudeExecutionSession 选择策略。ClaudePersistentExecutionStrategy 通过 MessageChannel 入队，用同一个 Query 消费事件。 | 复用主会话生命周期、取消清理、恢复与权限交互思路。Claudian 的 sessionToolMCP 暴露的是会话工具。将 DSH 文件工具接到 MCP 是 MAIKO 的适配。 |
| DSH 原生 [Claude 子任务](packages/subagent/subagent-claude-code/src/run.ts) | 已接入官方 SDK，每次委派创建 Query，关闭持久化，无人值守模式拒绝需要人工回答的请求。 | 复用[受管进程](packages/subagent/subagent-claude-code/src/process.ts)与退出诊断。主聊天要支持等待用户、下一轮继续以及切换会话。保留现有子任务语义。 |
| MAIKO [工作台适配器](packages/api/session-controller/src/cli-chat.ts)和[进程协议](packages/api/session-controller/src/cli-protocol.ts) | 原实现中两种 CLI 共用文字工具协议。Claude 现已改用结构化请求。Codex 仍使用 app-server 和原文字协议。 | 保留模型选择、DSH 工具范围和文件事件。分别替换两种工具的协议。Claude 切换后不自动回退到旧文字协议。 |

## 从一条消息到一份 Diff

| 阶段 | 责任与约束 | 代码依据 |
|---|---|---|
| 1. 打开与续聊 | 工作台按会话、工作区、运行时、账号配置代次与工具权限取用 Query。只在真实新输入时入队。任务切换不能串用待返回结果。配置改变时先结束旧请求，再决定能否用原生 ID 恢复。 | [工作台输入与历史](packages/api/session-controller/src/cli-chat.ts) |
| 2. 提交工具请求 | 每个 Query 独享 MCP 服务，工具取自当前可用集合。首版只开放工作台已允许的文档和记忆工具，禁用额外内置写入与命令。MCP 回调登记待处理请求，返回给模型的结果先保持等待。 | [工具注册与作用域](packages/core/tools/src/index.ts) |
| 3. 交给 DSH | 适配器把请求输出为结构化 tool-call。由现有 AgentLoop 先提交 assistant/message，再调用 tools.execute。回调内不要再直接执行一次，也不要手写孤立的 tool/call。 | [AgentLoop](packages/core/agent-loop/src/agent.ts) · [批次事件](packages/core/tools/src/batch.ts) |
| 4. 审批与版本检查 | SDK 确认能否进入受控工具。DSH 检查当前步骤的工具声明、审批策略、执行守卫和文件权限。需要用户授权时仅展示一次。读后被外部编辑时停止写入，保留人工稿并提示重新读取。 | [执行管线](packages/core/tools/src/pipeline.ts) · [文件观察策略](packages/fs/fs-observation-policy/src/index.ts) · [编辑工具](packages/fs/tool-fs/src/edit.ts) |
| 5. 捕获修改前内容 | tools/pre-execute 关联执行对象和会话。写入、编辑、删除意图携带同一个执行对象，记录器在首次修改前等待快照完成。Git 仓库另取轮前和轮后快照，普通目录依赖工具捕获。 | [工作区变更监听](packages/deliverables/workspace-changes/src/index.ts) · [快照与对比](packages/deliverables/workspace-changes/src/recorder.ts) |
| 6. 继续同一次请求 | 下一次适配器调用按会话、轮次、请求代次和调用 ID 找到 tool/result，交还等待中的 MCP 回调。继续读取原 Query，禁止将工具结果作为第二条用户消息发送。首版串行处理。并发到达时排队，重复、取消、过期请求只结算一次。 | [工具结果与元数据](packages/core/tools/src/batch.ts) |
| 7. 结束与展示 | 轮末由记录器产生 workspace/changes。按会话 ID、事件序号和文件索引请求摘要与 Diff。点完整文件打开当前文档。已完成的编辑在后续报错时仍应可见。 | [摘要和 Diff 接口](packages/client/ui-deliverables/src/present-open.ts) · [Changes 浮层](packages/client/ui-deliverables/src/client/ChangesCatalogAction.tsx) |

**直接让 Claude 自行写盘的风险**是文件操作绕开 DSH 的观察、审批与记录器。在当前实现中，记录器没有收到本轮工具结果时会跳过汇总。即使有 Git，轮前轮后比较也难区分用户、其他会话和 AI 同时写入的内容。已有摘要和对比来源跟随内存记录器，重启后历史 Diff 需要另外验证。

## 前期隔离实验结果

实验使用仓库锁定的 Claude Agent SDK 0.3.263、真实 Claude CLI 2.1.348、临时 HOME、独立的非 Git 目录以及仅监听本机的模拟模型。工具调用由模拟模型按固定次序产生，真实 SDK 和 CLI 负责工具通信。临时适配器连接 DSH AgentLoop、文件工具、文件观察策略和工作区变更记录器。没有读取个人库、调用付费模型或改写用户配置。

| 场景 | 断言与结果 |
|---|---|
| 持久会话与长文本 | 第一轮 29 次读取和 1 次编辑，写入超过 2,200 字的正文。第二轮再发起编辑。两轮共用一个 Claude 进程和一个原生会话。 |
| 策略拒绝 | 第二轮由 DSH 的 pre-execute 策略拒绝编辑，工具结果标记失败。第一轮文件内容保留，仅一条变更记录，文本 Diff 为一行删除、一行新增。没有覆盖真实审批弹窗。 |
| 外部改写 | 在第二轮读取后、编辑前模拟人工追加。旧版本写入失败，人工追加内容保留。首轮 Diff 仍可读取。 |
| Hook 对照 | 给独立测试目录设置只记录次数的 Hook。隔离配置运行两轮，三个 Hook 均为零。允许读取测试用户配置后，SessionStart 一次，UserPromptSubmit 和 Stop 各两次。只改进程复用仍会保留逐轮同步。 |
| 仓库基线 | 工作台 CLI、个人记忆、原生子任务、变更记录器与浮层共 9 个测试文件、122 个用例通过。临时适配器的实验不计入这 122 项。 |

## 工作台正式代码的回归验证

- [真实 CLI 隔离用例](packages/context/agent-instructions/tests/personal-memory.spec.ts)通过临时工作区和本机回环模型执行 29 次读取、一次长文编辑和下一轮拒绝。两轮共一个进程，三种 Hook 均未写入标记。非 Git 目录只产生一次变更，Diff 包含编辑前后内容。设置 `MAIKO_TEST_CLAUDE` 为本机 Claude 可执行文件的绝对路径，再执行 `pnpm exec vitest run packages/context/agent-instructions/tests/personal-memory.spec.ts`。
- [适配器测试](packages/api/session-controller/tests/cli-chat.host.spec.ts)使用官方 SDK 和模拟 CLI，覆盖账号轮换、取消、过期结果、会话分叉、工具范围收窄及 Codex 原有协议。测试账号为模拟值。旧文字协议的会话保留 DSH 历史，新请求只恢复经 SDK 确认且归属当前会话和目录的原生 ID。
- [浏览器测试](apps/web/tests/workbench-cli.e2e.ts)使用真实 Host 和模拟 CLI，覆盖刷新、推理等级、偏好更新、生成 Markdown、打开全文及定位同名文件。工作台默认关闭源码目录提示，调试 DSH 本身可显式开启。既有历史消息保持原样。

## 后续验收

1. **账号与规则。** 隔离用户设置可能同时丢失 CC Switch 的模型、服务配置和规则。分别验证两套 MiniMax 账号的选择、换号后的进程更新、设置继承和个人偏好。仅通过已有配置渠道传递，禁止复制凭据到工作区、会话或日志。不能为了恢复账号而重新启用全部旧 Hook。
2. **上下文与排队。** 每步保留 DSH 的审批与取消，核对中途追加消息、召回内容和压缩后的上下文不会丢失或重复注入。模型一次发出多个请求、请求超时、用户停止、切项目、进程退出、旧回调迟到都要有明确结果。
3. **变更归属。** 同一 Git 工作区中两个会话并发编辑不同文档时，检查是否把另一会话的变更一起计入。另测忽略文件、移除文件、同路径人工稿、异常退出与重启后的历史记录。页面拿不到快照时应说明原因，禁止用现有正文冒充历史 Diff。
4. **真实使用。** 在样本库复跑查找 Obsidian 会话、打开文档、允许与拒绝修改、点 Changes 和重启续聊。对照 Web 和客户端。记录进程数、Hook 次数、状态文件写入、首字延迟和额外 Token。真实 MiniMax、用户账号切换、并发与客户端尚未通过这一轮验收。
