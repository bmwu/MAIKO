# Agent Note: Knowledge previews the current Markdown draft

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-markdown-preview.zh.md)

## Problem

MAIKO Knowledge already opened multiple Markdown documents and started each one in edit mode, but it exposed only a textarea. A document-first workspace also needs to inspect the rendered result without leaving the tab or saving a draft first. Local images must use the same authenticated file route as existing DSH previews rather than introducing a second media server.

## Decision

Each Knowledge tab now owns an `edit` or `preview` mode and starts in `edit`. Switching tabs preserves each choice. Preview renders the tab's current text, including unsaved edits, through DSH's existing `MarkdownText` primitive. The toolbar and save state remain visible, so a draft can be saved from either mode.

The Markdown image resolver was lifted into the shared Workspace path utility as `markdownFileMediaUrl`. Both the existing Sidebar Markdown preview and Knowledge use it. It removes query and fragment suffixes, decodes the authored destination once, resolves relative images beside the source document, and then delegates to the existing authenticated `fileMediaUrl` contract. Remote, malformed, unsafe, and unresolvable destinations remain untouched by that resolver.

## Alternatives considered

**Add another Markdown library.** DSH already has a GFM, math, code-fence, copy, URL-safety, and image-capable renderer with extensive tests. A second renderer would create visible and security drift.

**Preview only the saved file.** That would force an external write before inspecting formatting and make preview misleading while a dirty draft is present.

**Put one global mode above all tabs.** This would make switching documents unexpectedly change how every other tab is shown. The tab is the owner of document presentation state.

## Verification

Controller tests prove the edit default and independent mode retention. Component tests render headings and emphasis from the current draft, keep the other tab in edit mode, return to the first tab's preview, and resolve a relative image beside its Markdown file. The real Loader composition loads the shipped plugin through `cordis.yml`, opens bytes from the Workspace Remote, edits visible text, previews the draft through the production Slot renderer, and saves with the observed version.

The shared path resolver retains the existing Sidebar Markdown image suite for HTTP, Desktop, POSIX, Windows, deployment-prefix, malformed-escape, scheme, and control-character cases. Affected source files reach 100% statements, branches, functions, and lines. The assembled Web replay remains blocked by B-002.

## Consequences

Knowledge now has a real Markdown read/edit loop while keeping edit as the default requested behavior. Preview is not a rich editor and does not create a separate image catalog or tag index. Relative paths remain lexical, matching the existing Workspace path contract.
