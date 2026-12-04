# Agent Note: Knowledge moves Markdown documents between folders

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-document-move.zh.md)

## Problem

MAIKO Knowledge could create, watch, edit, rename, and delete Markdown documents, but reorganizing one between folders still required leaving the document-first surface. Hylo already defines the interaction in source: a note card is draggable, sidebar folders are drop targets, a same-folder drop is a no-op, and an open dirty note is saved before the move request.

DSH already owned the guarded two-path file primitive through `ctx.fs.moveFile`, but Workspace files exposed only a same-directory rename. The reusable file tree also owned row markup without a generic way for a caller to attach drag and drop semantics.

## Decision

Workspace files now exposes `moveText(path, { directory, version? })`. It preserves the basename and accepts an existing workspace-relative destination directory; an empty directory selects the workspace root. Source, directory, and destination must resolve inside the selected Session workspace. The Host rejects final links, wrong kinds, occupied destinations, stale editor versions, and filesystem races. A retained source after destination publication becomes `workspace-file/move-incomplete` instead of a false success.

The reusable `sidebar.files.tree` Factory now accepts optional caller-owned `rowProps` and `rootProps`. It retains its own classes and identity attributes, while Knowledge uses those props to make Markdown files draggable and directories plus the root droppable. No Knowledge runtime value enters the files plugin.

Knowledge saves an open dirty draft before moving, freezes competing edits and mutations, updates the same tab identity only after Host success, and lets a closed tree item move without opening it. A same-directory drop does nothing. Collision, stale, partial, and transport failures remain visible while the source row stays available.

## Source confirmation

- Hylo `internal/server/view/assets/home_drag.js` delegates drag events, permits folder targets, suppresses same-folder moves, calls `flushPendingSaveFor`, and reports collision or network rejection without removing the source card.
- Hylo `internal/server/handler/vault_move.go` accepts `{ path, newDir }`, preserves the filename, and returns the new path only after `Vault.MoveNote` succeeds.
- Hylo `internal/storage/vault.go` checks destination collision, creates destination directories, performs `os.Rename`, rolls back a failed database move when possible, updates indexed path references, and leaves basename-based wikilinks unchanged.
- DSH `packages/fs/fs/src/index.ts` and `packages/fs/fs-local/src/index.ts` already define canonical two-path locking, observed-source guards, absent-destination publication, and explicit partial source deletion.

## Verification

Workspace integration tests use the real local filesystem for open and closed source moves, root moves, same-directory no-op, collision preservation, stale versions, links, missing and outside directories, containment rechecks, cancellation, filesystem error mapping, and partial publication. File-tree tests prove semantic props reach rows and the root without replacing tree identity. Controller tests cover dirty-save ordering, closed files, tab identity, competing-operation freeze, destination-tab conflicts, cancellation, disposal, inactive tabs, and late settlement. Component tests cover drag targets, root moves, same-directory drops, progress, every visible failure, drag cleanup, and unmount containment.

The combined Workspace files, reusable file tree, and Knowledge run contains 782 tests across 46 files. The changed Host and Client source retains 100% statements, branches, functions, and lines. Knowledge move and document-lifecycle copy is complete in all eight shipped locales.

The assembled browser replay remains tracked under B-002 because the local native runtime headers are unavailable. Repository-wide lint and the optional Client domain-graph check retain the unrelated B-007 and B-008 upstream backlogs; focused type-aware lint over every changed TypeScript and TSX file passes.

## Alternatives considered

**Reuse the Workspace directory picker.** Its public slots belong to Workspace creation and adoption, not arbitrary file destinations. Importing that feature runtime into Knowledge would violate the client feature boundary and would select a filesystem root rather than a folder within the current workspace.

**Build a second Knowledge-only tree.** That would duplicate DSH row ordering, expansion, accessibility, context-menu composition, and styling. A semantic prop seam keeps one tree while leaving drag business rules with Knowledge.

**Move without saving an open draft.** The resulting tab could show content that no longer matches either path, and a later save could recreate the source. Hylo flushes pending content first, so MAIKO preserves that sequence with an observed version.

## Consequences

Users can reorganize individual Markdown documents inside Knowledge by dragging them to existing folders or back to the root. Open tabs survive the path change, closed files stay closed, and external changes or destination collisions never get overwritten. Folder-tree moves, automatic directory creation, vault-wide filename uniqueness, and wikilink rewriting remain outside this feature.
