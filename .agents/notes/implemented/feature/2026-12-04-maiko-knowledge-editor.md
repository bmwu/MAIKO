# Agent Note: Knowledge edits the active Session workspace

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-editor.zh.md)

## Problem

MAIKO needs a document-first Knowledge destination with a visible tree and multiple editable Markdown tabs. Reusing the general files page unchanged would keep previews and navigation, but it would not provide a dedicated editing surface or a stable global destination. Building a separate vault service would duplicate the Session workspace and Workspace Remote boundaries already shipped by DSH.

## Decision

The Knowledge destination is a Client plugin in the MAIKO Web bundle. Its sidebar context derives the current workspace from the Session retained by the main view, lists directories through `workspaceFiles.list`, and renders the existing `sidebar.files.tree` Factory. Only `.md` and `.markdown` rows open in the editor.

One plugin-owned controller keeps document tabs across sidebar and main-panel redraws. Opening a row reads exact bytes with `workspaceFiles.readBytes`, decodes fatal UTF-8, and starts in edit mode. Saving uses `workspaceFiles.writeText` with the loaded opaque version. A stale version never overwrites the file: the tab retains its draft and reports the conflict. Reads are cancelled when their tab closes or the plugin unloads.

The first increment deliberately keeps plain text editing and the current Session workspace as its root. Tags, image organization, rendered Markdown, document creation and independent vault selection are not implied by this surface.

## Alternatives considered

**Embed the existing files page.** Its tree and preview placement remain useful, but its page owns general file browsing and read-only previews. Retrofitting it with Knowledge-only tab and save state would couple two destinations and change upstream DSH behavior.

**Create a parallel vault backend.** A separate repository index could select its own roots and metadata, but it would duplicate Session authorization, path containment, Remote transport and synchronization boundaries before those additional capabilities have a consumer.

**Write a new tree component.** This could match the mockup directly, but it would fork DSH row semantics, ordering, accessibility, icons and loading states. The Knowledge context instead supplies real data to the existing Factory.

## Verification

Controller, tree, panel and registration tests describe byte fidelity, Markdown filtering, lazy directory expansion, multiple tabs, default edit mode, dirty close confirmation, version-guarded saving, stale and transport failures, cancellation, and unload cleanup. Package-scoped coverage is 100% for statements, branches, functions and lines. A REAL-composition test loads a test-only `cordis.yml` through the vendored Loader, renders the plugin in the production Slot runtime, edits visible text, observes the guarded Remote call, and verifies disposal removes the panel.

## Consequences

MAIKO gains a real document editor without introducing a second filesystem or copying the DSH tree. Knowledge remains coupled to the selected main Session and to Workspace Remote availability. The compare-and-swap save rule prevents silent overwrite but leaves conflict merging to a later capability with explicit product design.
