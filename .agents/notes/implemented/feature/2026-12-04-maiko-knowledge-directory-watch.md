# Agent Note: Knowledge reuses Workspace directory watch ownership

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-directory-watch.zh.md)

## Problem

MAIKO's Knowledge tree read a directory only when the Session changed, the user expanded it, or document creation manually refreshed the root. Files created, removed, renamed, or synchronized outside the current browser therefore left the visible tree stale. DSH's standard Files tree already solved the same lifecycle, so a separate watcher would duplicate behavior and drift from its cancellation and reread rules.

## Decision

The shared Workspace files API client now owns the existing `createDirectoryWatch` adapter and `DirectoryNode` lifecycle owner. Files and Knowledge both request that API runtime row instead of importing values from another feature plugin. Knowledge creates one root node for the selected Session workspace and one child node per expanded directory. Watch readiness performs the first listing; later changes coalesce with reads already in flight. Collapsing a directory, removing it from a refreshed parent, changing Session, or unmounting closes the corresponding subtree and aborts its reads and streams.

Knowledge keeps its own flat tree state and rendering contract. A refreshed parent removes cached descendants and expansion preferences that no longer exist. A watch transport failure becomes the directory's visible retry state, while DSH's explicit `workspace-file/watch-unsupported` result falls back to the initial listing without presenting a false failure. Tags and Images remain explicit derived snapshots; this change watches the file tree only.

## Source confirmation

- DSH `ui-sidebar-files` already constructed the directory watcher over `workspaceFiles.changes` and used `DirectoryNode` to own root and expanded-directory streams; both behaviors now have one static API owner shared by Files and Knowledge.
- `DirectoryNode` already defines readiness, reread coalescing, restoration, collapse, stale-child closure, cancellation, and the unsupported-watch fallback.
- The Workspace files Host watches direct entries rather than recursively. A separate node for every expanded directory is therefore required to keep visible descendants current.

## Verification

Knowledge component tests cover root and nested readiness, external root and child changes, stale subtree and expansion removal, collapsed and unmounted callback safety, supported and unsupported watch failures, transport failures, and creation-triggered refresh. The existing Files watcher and `DirectoryNode` suites remain in the same coverage run so the reused lifecycle cannot regress independently.

The combined Knowledge and Files suite contains 412 tests across 26 files and retains 100% statements, branches, functions, and lines. Typecheck, type-aware lint, both client bundles, dependency verification, documentation gates, and the full GUI inventory are required for this commit. Assembled browser replay remains tracked under B-002.

## Alternatives considered

**Poll every directory.** Polling adds latency and background work while DSH already exposes direct-entry changes and reconnect behavior.

**Import runtime values from the Files feature plugin.** DSH's client bundle graph rejects cross-feature value imports. Moving the transport and lifecycle helpers to the Workspace files API keeps one implementation under an allowed static owner.

**Copy the Files page store into Knowledge.** That store also owns search, hidden-entry preferences, panes, and preview navigation. Copying it would couple Knowledge to unrelated UI state and create a second watch implementation.

**Build Hylo's persistent SQLite watcher index first.** Hylo's index benefits workspace-wide tags and backlinks, but it is a larger persistence boundary. Reusing DSH's live directory seam fixes the visible tree now without pretending the derived catalog is persistent.

## Consequences

The Knowledge tree now follows external and synchronized filesystem changes while it is visible, using the same ownership rules as DSH Files. Watches exist only for the root and expanded directories and are released deterministically. Tags and Images still say when they need explicit refresh; a persistent Hylo-style derived index remains separate work.
