# Agent Note: Knowledge renames observed Markdown files in place

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-document-rename.zh.md)

## Problem

MAIKO could create, edit, preview, and watch Markdown documents, but a user could not correct a document name without leaving Knowledge. Hylo already defines the useful interaction in source: edit the active note title inline, keep its directory, save dirty content before the file moves, refuse collisions, and update the active tab after success.

DSH had no Workspace Remote for that action, but its filesystem already owned the required mutation rules. `moveFile` locks the canonical source and destination, guards the observed source version, refuses an occupied destination, publishes the destination, and then removes the source. The final removal is a separate effect, so a consumer must distinguish complete rename from a published destination whose source remains.

## Decision

Workspace files now exposes `renameText(path, { name, version })`. It accepts a filename only, derives a sibling target from the canonical source, requires both paths inside the selected Session workspace, refuses a final link or occupied destination, and passes the observed source version plus `createIfAbsent` destination intent to `ctx.fs.moveFile`. An exact current filename is a version-guarded no-op.

If the destination is published but source deletion fails, the Remote returns `workspace-file/rename-incomplete` with both paths. The Client must assume both files can exist and does not update the tab as though the rename completed. Other filesystem failures map to stable rename, collision, stale, not-found, or wrong-kind codes.

The Knowledge toolbar offers **Rename**, and double-clicking the active path opens the same inline control. It preselects the base name without `.md` or `.markdown`; a bare replacement keeps that extension. Enter or blur submits, Escape cancels, and invalid separators remain local. The controller freezes edits during the operation, saves a dirty draft first, renames with the returned version, and then updates the same tab's identity, path, title, and version.

## Source confirmation

- Hylo `internal/server/view/assets/content_pane.html` and `content_pane.js` define active-title double-click and menu entry, preselected base name, Enter, Escape, blur, duplicate-submit protection, dirty-save flush, and tab-path update after success.
- Hylo `internal/server/handler/vault_rename.go`, `internal/storage/vault.go`, and `internal/storage/rename_test.go` keep the directory, validate a filename, refuse collisions, and enqueue a later vault-wide reference rewrite.
- DSH `packages/fs/fs/src/index.ts` documents the two-effect move result; `packages/fs/fs-local/src/index.ts` implements canonical two-path locking, observed-source and absent-destination guards, destination publication, and explicit `sourceDeleted: false`.

## Verification

Workspace integration tests use the real local filesystem for content-preserving rename, exact-name no-op, stale source, invalid filename, occupied sibling, outside path, final link, cancellation, and filesystem error mapping. A forced partial outcome verifies that the Remote reports both paths instead of returning success.

Controller tests cover clean rename, dirty-save ordering, edit freeze, returned-version handoff, save and rename refusals, an already open destination tab, and close-time cancellation. Component tests cover the visible button and double-click entry, prefilled name, Enter, blur, Escape, client validation, progress, collision, partial outcome, open-tab conflict, and generic failure. The real Loader composition remains in the Knowledge suite, and assembled browser replay remains tracked under B-002.

The combined Workspace files and Knowledge run contains 366 tests across 25 files. The changed Host and Client source retains 100% statements, branches, functions, and lines.

## Alternatives considered

**Call the local filesystem directly from the browser.** This would bypass Session workspace resolution, sandbox policy, version guarding, typed failures, and the filesystem's canonical two-path lock.

**Present `moveFile` as an atomic rename.** The DSH contract explicitly reports destination publication and source removal separately. Hiding the partial state could leave two user documents while the UI shows one completed rename.

**Copy Hylo's vault-wide unique names and link rewrite now.** MAIKO does not yet own Hylo's SQLite note index, wikilink resolver, or rename job. This feature enforces same-directory collision safety and records the wider index-backed behavior as separate work.

## Consequences

Users can rename the active Markdown document without leaving its edit tab, and unsaved content reaches the guarded file version before the name changes. The operation never knowingly replaces an existing sibling and makes partial filesystem completion visible. Directory moves, vault-wide uniqueness, `[[wikilink]]` rewriting, and case-only rename on a filesystem that resolves both spellings to one target remain unsupported.
