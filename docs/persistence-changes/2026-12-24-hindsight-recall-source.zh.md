---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-24-hindsight-recall-source

[English](2026-12-24-hindsight-recall-source.md) | 中文

## 概述

记录排队输入、开发者消息、用户消息和标题请求中的 Hindsight 记忆召回来源。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-24-hindsight-recall-source
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-24-todo-reminder-source"
    after: "a0eb53ac9c5f1a8cd77699453d544f9029a08731222bc277841404e33f0799b0"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-24-todo-reminder-source"
    after: "a58a500d8cf7fa3dfbb17254e64eead6c8b023c361bb9262ccbfbb557444e16b"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-24-todo-reminder-source"
    after: "1a000679312c12d67f7fe4e1f20b9374c476408bc17bb8113115bfa401847291"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-24-todo-reminder-source"
    after: "1c72ea254d682f36d954d4c1e8648e46ae94916bf4d3a3aa5ea8335ada3ca588"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

插件新增的来源使用 plugin:hindsight 作为 kind，使用 recall 作为 form，可选字段 elapsedMs 记录耗时。V4 读取器接受未知的非空来源类型并保留其元数据。遵循这一约定的旧读取器能保留召回文本，并区分它和用户输入。当前读取器仍能读取已有来源，无需升级会话格式或迁移数据。

<a id="verification"></a>
## 验证

attribution、message-sources、native-source-admission、native-developer-admission、local-recall 和 turn-memory 六组测试共 93 项全部通过，覆盖消息归属、扩展来源的读写和 Hindsight 记忆召回。

<a id="dev-note"></a>
## 开发备注

无。
