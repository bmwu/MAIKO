# Agent Note: Workbench Markdown editing follows Obsidian and Hylo interaction

Status: implemented

English | [中文](2026-12-14-maiko-workbench-markdown-editing.zh.md)

## Problem

The Workbench document pane could render Markdown but could not edit it. MAIKO's Knowledge editor was not a suitable pattern: it used a plain textarea, a separate preview, an explicit Save button, and Cmd/Ctrl+S. The intended document-first experience is closer to Obsidian and Hylo, where editing and reading are views over one document and ordinary edits save automatically.

## Source findings

Claudian delegates note presentation and persistence to Obsidian through its public view and vault APIs; Obsidian's editor implementation is not present in that repository. The product behavior used here is therefore the observable Obsidian contract—editing and reading views with application-owned saving—not a claimed copy of unavailable source.

Hylo's `editor_session.js` and `editor/src/cm-live/` provide source evidence for the implementation shape: one retained CodeMirror document, syntax-tree-driven Live Preview decorations, mode reconfiguration without replacing state, a `docChanged` listener, and an 800 ms idle autosave. Hylo keeps newer typing while a write is in flight and treats disk synchronization as already saved. MAIKO adopts those lifecycle rules through a focused Workbench implementation rather than copying Hylo's vault widgets and application callbacks.

## Decision

Markdown documents in the Workbench now open a CodeMirror Live Preview editor from the existing document toolbar. Headings, inline formatting, links, lists, tasks, quotes, rules, tables, fenced code, frontmatter properties, and authenticated images render in place; source delimiters appear only where the caret is editing. The same mounted editor survives switches between Edit and Reading view, retaining the document, caret, scroll position, and undo history. Reading view uses DSH's existing Markdown renderer over the current draft. The explicit Save button and save shortcut are removed.

Edits schedule a guarded `workspaceFiles.writeText` after 800 ms of inactivity. Entering Reading view flushes a pending edit immediately. Every write uses the observed version; typing during an in-flight write is queued against the successful result's new version. A stale-version failure retains the draft, stays visible, and blocks automatic retries against the stale version. Other failures retry only after another edit. Automatic document reload is suspended while an editor session is open.

## Alternatives considered

**Reuse the Knowledge textarea editor.** This was the smallest code path but repeated the interaction the product explicitly rejected and did not provide editor history, Markdown language behavior, or retained state across views.

**Port Hylo's full Live Preview engine.** Hylo's full decorations include vault-specific wiki links, mindmaps, selection layers, and host callbacks. MAIKO instead implements the document syntax needed in the Workbench while keeping those knowledge-specific behaviors outside this editor.

**Replace DSH's renderer with a read-only CodeMirror mode.** DSH already has a richer rendered Markdown pipeline, authenticated relative images, frontmatter fields, code blocks, math, and footnotes. Keeping it as Reading view avoids a fidelity regression.

## Verification

The package test suite covers complete-file loading, Live Preview rendering and caret reveal behavior, editable block widgets, authenticated and failed images, uncommon Markdown forms, external synchronization that does not masquerade as user input, retained editor state, Edit/Reading switching, the 800 ms idle window, immediate flush on Reading view, queued typing during an in-flight write, returned-version chaining, stale-version blocking, retired read/write settlements, read/write transport failures, and existing document renderers. TypeScript compilation and the package's complete 687-test suite pass. Coverage is 100% for statements, functions, and branches in the changed editor, Live Preview, owner, persistence, RPC, and store files.

## Consequences

The Workbench document pane now behaves like a document editor instead of a read-only preview with a text box attached. DSH remains authoritative for tabs, rendering, workspace authorization, and compare-and-swap publication; the interaction and editor lifecycle follow the source-backed Obsidian/Hylo model. Advanced Hylo-only knowledge widgets remain outside this Workbench scope.
