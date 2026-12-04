# Agent Note: Knowledge documents use guarded Workspace creation

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-document-creation.zh.md)

## Problem

MAIKO's Knowledge destination could browse, edit, preview, and save Markdown documents, but it could not start a document. Sending users to an unrelated files surface would break the document-first workflow, while calling the raw filesystem from the browser would bypass the Session workspace and collision guarantees already owned by DSH.

Hylo source confirms a useful product behavior: a note starts inside the knowledge surface, receives a collision-free Markdown path, and opens directly in the editor. Hylo's exact flow creates an `Untitled <timestamp>.md` file after the first typed character and later supports rename. MAIKO now has a guarded rename path, but first-character creation still needs an unsaved-tab identity, autosave timing, and recovery rules that this creation feature does not own.

## Decision

The Workspace files Host service now exposes `createText`. It resolves the selected Session workspace, refuses an empty or escaped path, checks the complete-file byte limit, verifies absence without following the final entry, and publishes through `ctx.fs.writeText` with `createIfAbsent` under the `workspace-write` policy. Existing files, directories, links, and concurrent creators are preserved and reported as `workspace-file/already-exists`. Missing parent directories may be created by the filesystem backend only after the resolved target remains inside the workspace.

The Knowledge sidebar adds one plus button beside Files, Tags, and Images. Its inline form accepts a workspace-relative Markdown path. A bare final name gains `.md`; absolute paths, URL-like prefixes, traversal segments, empty segments, and another extension are refused before the request. A successful empty document opens immediately as a ready edit tab and refreshes the workspace tree and derived catalog generation. Collision and transport failures remain visible in the form.

This intentionally borrows Hylo's in-context note creation and collision safety, but not its deferred first-character creation or automatic Untitled naming. Guarded rename now supplies one prerequisite; stable unsaved identity, autosave, and recovery remain separate product decisions.

## Source confirmation

- Hylo's `internal/storage/vault.go` implements `CreateUntitledNote`, timestamp naming, suffix deduplication, and creation after the first character; `internal/storage/create_untitled_test.go` covers collisions, concurrency, and invalid directories.
- Hylo's `internal/notes/write.go` confirms Markdown-only creation and conflict refusal for its CLI path.
- DSH's filesystem contract already defines `createIfAbsent`; the local provider publishes with a hard-link no-replace primitive, preserves a concurrent winner, and reports `FS_NOT_OBSERVED`.
- DSH's Workspace files service already owns Session workspace resolution, mutation containment, byte limits, sandbox policy, and Remote error mapping, so guarded creation belongs beside guarded replacement instead of in the browser.

## Verification

Host integration tests use the real local filesystem and cover UTF-8 creation, missing parent directories, existing-content preservation, outside and symlink escape refusal, byte limits, filesystem error mapping, cancellation, and concurrent creators. Controller tests cover the no-read ready tab, structured and transport failures, an already-open tab, superseded creation, and disposal cancellation. Sidebar tests cover normalization, invalid paths, collision and generic errors, cancellation, duplicate submission, root refresh, and late settlement after unmount.

The Workspace files and Knowledge source must retain 100% statements, branches, functions, and lines. Typecheck, focused type-aware lint, package bundles, dependency boundaries, documentation gates, and the complete GUI inventory are required before the feature commit. Full assembled browser replay remains tracked under B-002 when the local Node-API header prerequisite is unavailable.

## Alternatives considered

**Create an Untitled draft after the first typed character, exactly like Hylo.** Guarded rename now exists, but the flow still needs a stable unsaved tab identity, collision-safe late naming, autosave timing, and recovery. Implementing only the visible delay would leave tabs and files diverging.

**Create through a browser filesystem API.** This removes one Remote method but also bypasses Session workspace resolution, sandbox policy, atomic collision handling, and the same error taxonomy used by guarded saves.

**Reuse the string-replace editor tool.** That tool is model-facing and requires an absolute path. Coupling a deterministic product UI to a model tool would leak Host path vocabulary into the browser and make availability depend on Agent tool configuration.

## Consequences

Users can now create and begin editing a Markdown document without leaving Knowledge, and no existing entry can be overwritten by the create path. The first version is the version returned by the atomic Host publication, so subsequent saves use the existing compare-and-swap replacement contract. Same-directory rename and permanent single-document deletion are now available; move, recycle-bin recovery, deferred Untitled drafts, and rich in-place editing remain separate work rather than implied behavior.
