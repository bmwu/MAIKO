# Agent Note: Knowledge permanently deletes an observed Markdown document

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-document-deletion.zh.md)

## Problem

MAIKO could create, edit, preview, watch, and rename Markdown documents, but removing one still required leaving Knowledge. Hylo already defines the user-facing boundary in source: offer Delete from the active note actions, show a danger confirmation that names permanent removal, remove the successful note tab, and clear pending editor state so it cannot recreate the file.

DSH already owned the destructive filesystem primitive. `deleteFile` locks one canonical target, requires a regular file, optionally guards the observed version, checks cancellation before removal, and returns only after the file is gone. Workspace files did not expose that primitive to the browser, and Knowledge had no lifecycle for a destructive request.

## Decision

Workspace files now exposes `deleteText(path, { version })`. It rejects a final link, directory, missing path, outside-workspace target, and a file whose opaque version changed. The Host calls `ctx.fs.deleteFile` under the selected Session's `workspace-write` policy and maps filesystem races to stable stale, missing, wrong-kind, or delete-failed Remote errors. Success returns the canonical path that was removed.

The Knowledge toolbar exposes **Delete** through DSH's shared warning `Modal`. The dialog names the document, states that deletion is permanent, and calls out an unsaved draft. Confirmation deliberately discards that local draft rather than saving content the user chose to delete. The controller freezes edits and competing mutations, deletes only the loaded version, closes the tab only after Host success, and activates the adjacent tab. A refusal keeps the tab, draft, failure, and dialog available for retry or cancellation.

## Source confirmation

- Hylo `internal/server/view/assets/content_pane.html` exposes the destructive active-note action; `content_pane.js` shows the permanent-delete confirmation, calls `/api/vault/delete`, cancels pending save state, and removes the matching tab only after success.
- Hylo `internal/server/handler/vault_delete.go` accepts one note path and returns success only after `storage.Vault.DeleteNote`; `internal/storage/vault.go` permanently removes the file and then cascades its indexed metadata.
- DSH `packages/fs/fs/src/index.ts` defines version-guarded `deleteFile`; `packages/fs/fs-local/src/index.ts` verifies the regular observed target under its canonical lock, checks cancellation, removes it, and returns the bounded prior content basis.

## Verification

Workspace integration tests use the real local filesystem for successful permanent removal, stale-version preservation, outside paths, final links, directories, cancellation, and filesystem error mapping. Controller tests cover dirty-draft discard, adjacent-tab activation, edit and competing-operation freeze, failure retention, duplicate suppression, close-time cancellation, and disposal. Component tests cover the visible action, permanent warning, unsaved-draft copy, cancel, single submit, progress, stale, missing, and generic failures. The Loader composition still exercises the real Knowledge registration and generated Remote surface.

The combined Workspace files and Knowledge run contains 381 tests across 26 files. The changed Host and Client source retains 100% statements, branches, functions, and lines.

The assembled browser replay remains tracked under B-002 because the local native runtime headers are unavailable.

## Alternatives considered

**Save a dirty draft before deleting.** Rename needs that sequence because the document survives under a new identity. Delete does not: saving first creates a new disk version solely to remove it, can turn an explicit discard into a stale conflict, and disagrees with Hylo clearing pending save state after confirmation.

**Delete through browser filesystem APIs.** This would bypass Session workspace containment, sandbox policy, canonical target locking, version protection, typed errors, and the directory watcher that refreshes the tree.

**Implement a recycle bin without a storage contract.** DSH currently owns permanent `deleteFile`, not a recoverable trash identity or restore protocol. Labelling permanent removal as recoverable would be false, so the UI states the consequence and records recycle-bin support separately.

## Consequences

Users can permanently remove the active Markdown document without leaving Knowledge, while an external disk change is never silently deleted. Success closes only the deleted tab and the existing directory watch updates the tree. The operation has no undo: recycle-bin recovery, directory deletion, bulk selection, and image lifecycle deletion remain unsupported.
