# Agent Note: Workspace text edits use guarded replacement

Status: implemented

English | [中文](2026-12-04-workspace-text-cas-write.zh.md)

## Problem

The Workspace file Remote exposed bounded reads, listings, search and change observation but no mutation. A document-first client could display Markdown yet could not save an edit through the same Session authority. Adding an unconditional file write would also let a stale browser overwrite a newer external change and would widen the read API's ability to reach files outside the workspace into write authority.

## Decision

`workspaceFiles.writeText(sessionId, path, { text, version }, signal)` replaces one existing regular UTF-8 file only when the opaque version returned by `read` or `stat` is still current. The Host resolves the target against the Session workspace, requires the resolved target to remain inside that root, refuses final links and non-files, applies the complete-file byte cap, and calls `ctx.fs.writeText` with `replaceIfVersion` under a `workspace-write` policy rooted at the same directory.

The endpoint does not create, rename, move or delete files. A stale version becomes `workspace-file/stale-version`; a filesystem refusal becomes `workspace-file/write-failed`. Success is published only after the filesystem atomically replaces the file and returns its new version.

## Alternatives considered

**Expose an unconditional write.** Blind replacement is smaller at the API boundary but permits a stale tab to erase a newer editor or external change, and it gives callers no explicit conflict state to resolve.

**Create a separate knowledge-document store.** A parallel store could define its own revisions but would duplicate the user's Workspace or Obsidian vault, require synchronization and migration, and prevent existing DSH file viewers and change observation from sharing one source of truth.

## Verification

The package scenarios exercise successful multibyte replacement, stale-write preservation, absolute outside targets, final symlinks, byte limits, filesystem race mappings and unclassified filesystem refusal. All 281 Workspace file tests pass, and focused V8 coverage reports 100% statements, branches, functions and lines for `src/index.ts`. Host and Client TypeScript checks pass, and regenerated Typert artifacts expose the typed `writeText` Remote method before the package bundle is built.

## Consequences

Document editors can save through the same Session-scoped Remote used for reads without owning filesystem paths or bypassing sandbox policy. Concurrent external edits are visible as conflicts instead of silent data loss. Creating documents, moving tree entries and writing attachments remain separate capabilities because they require their own intent, containment and conflict contracts.
