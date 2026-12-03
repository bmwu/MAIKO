# Agent Note：MAIKO 工作台项目默认收起

状态：已实现

[English](2026-12-04-maiko-collapsed-workspace-projects.md) | 中文

## 问题

MAIKO 工作台必须把会话放在所属项目下面，但项目初始应保持收起，点击后才展开。DSH 已经具备 Workspace 树、Session 归属、展开状态持久化、搜索揭示和 Session 打开能力。现有行为会自动展开当前 Workspace 和树祖先，仅调整 Web 布局无法满足所需默认行为。

## 决策

为 `ui-workspace` 增加易变配置 `workspaceGroupsDefaultExpanded`。上游默认值仍为 `true`，保留 DSH 的原有行为；MAIKO Web bundle 将其设为 `false`。一个独立的展开策略负责判断当前 Workspace 是否可以自动展开，以及没有保存选择时使用哪个默认值。

已保存的展开选择仍具有最高优先级。点击任一项目会记录明确选择并显示该项目的 Session。搜索导航仍会为目标的全部祖先写入明确的展开选择。打开 Session 继续使用 DSH 现有的 Session 行和 Conversation 路径；MAIKO 不增加第二套项目或聊天模型。

## 备选方案

**全局修改 DSH 默认值。** 这会改变依赖当前 Workspace 启动时可见的上游安装。

**用 MAIKO CSS 隐藏 Session 行。** 这会破坏展开状态、无障碍、搜索揭示和树语义，而且底层组件仍然处于展开状态。

**新建 MAIKO 项目列表。** 这会重复 Workspace 归属和 Session 导航，并可能与 DSH 持久化数据产生偏差。

## 验证

纯展开策略覆盖默认收起、默认展开、当前分组缺失、树祖先和保存值覆盖场景，语句、分支、函数与行覆盖率均为 100%。Workspace 组件场景让当前 Personal Agent 项目保持收起，点击后验证所属 Session 出现，并验证明确的展开选择已写入。

Host Config 测试验证上游默认值保持 `true`、MAIKO 的 `false` 覆盖可用、非法值会被拒绝，并通过真实插件 fiber 交付配置。Client apply 测试验证 hook 暴露配置值。正式 Web bundle 测试固定 MAIKO 覆盖。完整浏览器回放仍被已记录的 bundled Node header 阻塞 B-002 阻挡。

## 结果

MAIKO 首次使用时会把项目显示为收起的导航分组，同时不会分叉 DSH 的 Workspace 或 Conversation 模型。已有用户继续使用自己保存的选择。该设置只影响 Workspace 分组视图；单 Session 列表按设计保持平铺。
