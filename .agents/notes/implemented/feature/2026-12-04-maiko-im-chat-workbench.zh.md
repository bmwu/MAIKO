# Agent Note: IM 将外部聊天 Session 投影到工作台

Status: implemented

[English](2026-12-04-maiko-im-chat-workbench.md) | 中文

## Problem

MAIKO 把飞书和未来的消息平台视为外部入口，而不是本机“新聊天”的目标。这些会话仍需显示在普通项目旁，并打开同一套文档与对话工作台。按标题或工作目录猜测 Session 身份并不可靠，而把持久化 IM 会话记录直接暴露出去，又会把平台标识、租户数据和运行时配置发送到浏览器。

## Decision

Workspace 浏览器在普通 Workspace 行之前声明 `sidebar.workspaces.project` 扩展点。项目贡献方自行管理展开状态和行，owner 只提供当前 Session id 与既有的 `openSession` 导航 callback。

独立的 `client-ui-im-workbench` 插件跟随 IM Host 目录事件，并发布完整替换式 snapshot，其中只包含托管 Session id、粗粒度平台类别和绑定数量。其浏览器 half 贡献默认收起的聊天项目，用既有 Session 摘要目录补充标题与活动状态，并通过工作台 owner 打开所选真实 Session。Bot、chat、用户与租户标识、工作目录、provider 与模型选择及任意元数据都不会进入该浏览器投影。

投影遵循实际路由模型，而不是假装每个平台聊天都是一个 Session。因此，已交付的默认分派器会把所有绑定显示为一个共享行。未来的按聊天路由器因为拥有多个托管 Session，会自然显示为多行。

## Alternatives considered

**从标题或工作目录推断外部 Session。** 这种方式依赖没有 Host 权威性的命名约定，可能把普通 Session 悄悄误分类。IM Host 已经拥有持久化关系，现在只投影浏览器确实需要的事实。

**向 client 暴露完整 IM 会话记录。** 这样渲染更方便，却会把私密平台信息和运行时配置泄露出 Host。最窄 snapshot 可避免浏览器被攻破或诊断信息泄露这些字段。

**每个已绑定的平台聊天显示一行。** 默认分派器有意让多个聊天共享一份历史和一条队列。拆分显示会暗示并不存在的隔离，而且多行最终仍会打开同一个 Session。

## Verification

Host 测试证明绑定变化会替换 snapshot，且其中不存在私密记录值。Controller 与组件测试覆盖替换、重连、销毁、默认收起、选中、排序、如实的加载与失败状态，以及真实 Session 打开。REAL-composition 测试通过测试专用 `cordis.yml` 加载浏览器插件，渲染生产 Slot，打开托管 Session，并验证卸载会移除该项目。

## Consequences

外部消息入口获得了真实的工作台入口，无需增加另一套对话存储，也无需把 IM 数据库复制到浏览器。默认分派器仍明确显示为共享。个人微信在实现经过授权的入站适配器之前仍不受支持；聊天项目不会伪造这项能力。
