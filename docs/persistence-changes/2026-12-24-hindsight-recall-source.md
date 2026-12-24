---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-24-hindsight-recall-source

English | [中文](2026-12-24-hindsight-recall-source.zh.md)

## Summary

Document the Hindsight recall source in queued inputs, developer and user messages, and title requests.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

The plugin adds a source with kind plugin:hindsight, form recall and optional elapsedMs. The V4 reader accepts unfamiliar nonempty source kinds and preserves their metadata, so readers following that contract can retain recalled text without attributing it to the user. Current readers still accept the earlier sources. No session format change or migration is needed.

<a id="verification"></a>
## Verification

All 93 tests passed in the attribution, message-sources, native-source-admission, native-developer-admission, local-recall and turn-memory suites. They cover message attribution, persistence of extension sources and Hindsight recall.

<a id="dev-note"></a>
## Dev Note

None.
