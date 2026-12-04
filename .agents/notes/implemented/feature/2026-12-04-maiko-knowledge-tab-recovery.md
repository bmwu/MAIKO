# Agent Note: Knowledge restores materialized tabs after restart

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-tab-recovery.zh.md)

## Problem

Knowledge already retained tabs while switching Sessions in one live window, but an application restart discarded every open document and its Edit/Preview choice. C04 explicitly requires multi-tab editing to survive restart. Persisting the controller wholesale would be unsafe: it would treat stale text, versions, errors, and in-flight operations as current filesystem truth, and it would turn an empty Untitled thought into durable state even though no file exists.

## Decision

Knowledge now stores one validated inventory per Session under `maiko.knowledge-tabs.v1.<sessionId>`. It contains only materialized workspace-relative Markdown paths, order, active path, and each tab's Edit/Preview mode. It keeps the newest ten entries, matching Hylo's content-pane cap. Empty Untitled drafts, text, saved text, versions, absolute paths, failures, and mutation state are excluded.

The selected Session's sidebar context asks the shared controller to restore once. The controller reopens each stored relative path through the normal Workspace Remote read path, reapplies its mode, and then selects the saved active path. Current filesystem bytes and versions therefore win after restart. A missing file remains a visible failed tab. Unsafe paths, duplicate entries, malformed JSON, and invalid modes invalidate and remove that Session's snapshot. Unavailable, blocked, or full browser storage degrades to a fresh live controller without disabling editing.

## Source confirmation

- Hylo `internal/server/view/assets/content_pane.js` persists tabs per vault, filters out entries without a real path, stores active identity, caps recovery at `CONTENT_PANE_MAX_TABS = 10`, and restores tab order before selecting the active tab.
- The same Hylo source documents why an unmaterialized tab is omitted: an empty tab has nothing to recover, while first content must acquire a real path before the next persisted state.
- DSH `packages/client/ui-sidebar-right/src/client/persistence.ts` partitions browser storage by Session, validates structures and references before use, removes invalid state, drops live-only undo history, and contains storage access failures.
- DSH `packages/client/ui-conversation/src/client/stores.ts` uses the same Session-suffixed storage identity for restart-safe Client preferences while defensively parsing saved values.

## Verification

Persistence tests prove Session isolation, exclusion of draft bytes and versions, ten-tab bounding, active fallback, every unsafe path shape, duplicates, malformed envelopes, unavailable storage, quota failure, and failed cleanup. Controller restart tests create a first live controller, persist real tabs plus an excluded Untitled draft, dispose it, restore through a second controller, and verify fresh disk bytes, order, mode, selection, one-time restoration, missing-file failure, close cleanup, and no stale text in storage. The sidebar component proves automatic restore for the selected Session. A real Loader + Slot + Workspace Remote composition starts from persisted state and renders the current file in its restored Preview mode.

## Alternatives considered

**Persist the complete `KnowledgeState`.** Rejected because `text`, `version`, request state, and errors are observations from the previous process. Restoring them could present stale content or issue a guarded write with an obsolete version.

**Persist empty Untitled drafts.** Rejected because Hylo deliberately omits tabs without a path and MAIKO currently has no durable draft store. Pretending localStorage is the document store would create a second unsynchronized source of truth.

**Use one global tab list.** Rejected because a relative path belongs to a Session workspace. Session-suffixed storage prevents the same path string from opening in the wrong project.

## Consequences

On the same device, users return to the newest ten materialized Knowledge tabs with their order, selection, and modes, while document contents remain authoritative on disk. Unsaved text and empty Untitled drafts still do not survive restart. This local presentation state is not part of two-computer document synchronization.
