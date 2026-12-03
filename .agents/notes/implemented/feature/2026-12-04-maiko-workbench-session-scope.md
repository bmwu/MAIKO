# Agent Note: Workbench surfaces switch as one Session scope

Status: implemented

English | [中文](2026-12-04-maiko-workbench-session-scope.zh.md)

## Problem

MAIKO requires every project Session row to switch the visible document, Changes entry, context, and Conversation together. A shell that changes only a highlighted row while retaining another Session's content would be unusable and could route a write or review to the wrong workspace. The source must establish whether DSH already has one selection contract before MAIKO adds navigation state.

## Decision

Reuse DSH's `mainView` Session reference as the single Workbench selection. `UiWorkspaceService.openSession` retains the target with the `conversation` facet, publishes it as the selection, releases the prior main reference after the handoff, and returns the layout to Conversation. MAIKO does not add another selected-project or selected-chat store.

Conversation bodies, header utilities such as Changes, and right-Sidebar document bodies are all declared with Session scope. SidebarRight keeps one surface per Session id and swaps its mounted surface with the on-screen Session. Returning to a recent Session reuses its existing binding; the Conversation facet resumes while its right-Sidebar tabs, document state, and navigation remain owned by that Session.

## Source confirmation

- `ui-workspace` owns the `mainView` retain/release handoff and recent-view binding reuse.
- `ui-conversation` declares its view, Session body, composer, and header children under Session or Session-maybe scope.
- `ui-sidebar-right` declares `rightbar.session` and its document bodies under Session scope, with one persisted surface per Session id.
- `ui-sidebar-documentpreview` registers document bodies below that Session-scoped right-Sidebar seat.
- `ui-deliverables` registers Changes in `conversation.session.header.utilities`, so its event projection, summary URL, and review address use the same Session binding.

## Alternatives considered

**Add a MAIKO-owned selected-project or selected-chat store.** This would create a second selection authority beside DSH's `mainView` reference. The highlighted row, Conversation surface, right-Sidebar tabs, and Changes action could then disagree during handoff or recovery, which is the failure this work must prevent.

**Remount all Workbench surfaces from a project id.** Rebuilding Conversation and document state on every row click would discard the per-Session retained binding and SidebarRight layout that DSH already persists. It would also make background retention and fast return harder without improving ownership.

**Test only a mocked count change.** A component-only count assertion would not prove that summary requests and review addresses use the newly selected Session. The regression scenario therefore uses two real Session bindings and checks both the displayed count and the resource opened for review.

## Verification

The real Deliverables Loader scenario now retains two Sessions with separate `workspace/changes` logs, switches one rendered header between their actual bindings, and proves the count, summary request, selected filename, and review resource all move to the selected Session and return correctly.

Existing focused suites provide the rest of the combined contract: Workspace tests prove `openSession` retains `mainView` with the Conversation facet and reuses recent bindings; Conversation assembly tests prove the visible body follows that reference; SidebarRight seat and controller tests prove different Sessions retain independent tab layouts and that the arriving Session is mounted before effects may open a document. The assembled browser replay remains blocked by B-002.

## Consequences

MAIKO gets the requested synchronized switch from existing DSH ownership instead of copying state into the shell. Background Sessions may remain retained for fast return, but they cannot become command or review targets because visible actions resolve through the foreground Session scope.
