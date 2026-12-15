# Agent Note: Knowledge searches the selected workspace

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-search.zh.md)

## Problem

The Knowledge destination exposed files, tags, and images but no search field, although the intended document-first layout and Hylo both make note discovery a primary action. Building another index would duplicate DSH's existing bounded Workspace file search and create a second authority beside the Session workspace.

## Decision

Knowledge now calls `workspaceFiles.search` for the selected main Session. A trimmed non-empty query immediately replaces and aborts the previous request. The request excludes hidden entries and generated dependency directories, while preserving ignored knowledge files by not applying Git ignore rules. The Client admits only `.md` and `.markdown` file results.

Results replace the current tree, tag, or image body without changing the selected view. Arrow keys move the active row, Enter or click opens the document through the shared multi-tab controller, and Escape or the clear button returns to the selected view. Search failures remain retryable. Truncated and incomplete Host outcomes stay visible instead of presenting the list as exhaustive.

## Source confirmation

- Hylo `internal/server/view/assets/search_overlay.js` sends each query immediately, aborts the previous request, keeps stale responses from replacing the current list, and supports keyboard selection and clearing.
- Hylo `internal/server/view/search.go` trims empty queries, caps results, promotes filename matches, and returns note paths rather than opening a separate document surface.
- DSH `packages/api/workspace-files/src/search.ts` owns bounded workspace enumeration, cancellation, exclusions, partial-result reporting, and typed failures.
- DSH `packages/client/ui-sidebar-files/src/client/face.ts` aborts superseded Workspace searches and treats truncated and incomplete results as distinct user-visible facts.

## Verification

Component scenarios cover request shape, Markdown filtering, root and nested labels, mouse opening, keyboard bounds, IME input, stale fulfilled and rejected requests, missing Remote capability, typed and unexpected failures, retry, clearing, empty results, and both bounded-result notices. A real Loader + Slot composition searches through the scripted Workspace Remote and proves the selected result appears in the existing main Markdown editor. The changed Knowledge component and locale source retain 100% statements, branches, functions, and lines.

## Alternatives considered

**Add a Knowledge-only index.** Rejected because DSH already owns the safe workspace search boundary and a second index would need its own sync, exclusion, cancellation, and corruption behavior.

**Search document contents in the Client.** Rejected because it would require downloading document bodies and would bypass Host resource limits. The current Workspace API searches entry names and paths only.

## Consequences

Users can discover Markdown documents without expanding the tree and open them in the same multi-tab editor. The Host result cap is applied before the Client removes non-Markdown entries, so broad queries in code-heavy workspaces can require a more specific filename. Full-text search and a persistent Hylo-style index remain separate future capabilities.
