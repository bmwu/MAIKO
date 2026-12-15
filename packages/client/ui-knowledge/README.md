---
description: "Browse the current Session workspace by files, tags, or images, then create, edit, move, rename, or permanently delete Markdown in guarded tabs."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-knowledge

English | [中文](README.zh.md)

## Summary

Browse the current Session's workspace as a knowledge tree, derived tag catalog, or image gallery, then create, open, move, rename, or permanently delete Markdown files in editable, previewable tabs. Saves and destructive operations accept only the version that the editor loaded, so an external change is reported instead of overwritten or removed. Choose this surface for MAIKO's document-first workflow; use the existing files page when browsing other resources.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The MAIKO Web bundle mounts this Client plugin without configuration fields. The Knowledge destination follows the Session retained by the main view and shows its workspace below the navigation row.

### Open and edit documents

Select the primary plus button beside the knowledge views to open an in-memory **Untitled** edit tab immediately. An empty draft creates no file. Its first nonempty edit asks the Host for a collision-safe `Untitled YYYY-MM-DD HH-mm-ss.md` path; text entered while that request is pending is saved against the returned version before the tab becomes clean. A visible failure keeps the draft available, and the next edit or Save retries it. Each Untitled tab owns its request, so several drafts can materialize independently.

Use the adjacent secondary action when the path matters before writing. Enter a workspace-relative path; a bare final name gains `.md`, while absolute paths, `..`, empty segments, and non-Markdown extensions are refused. Explicit and Untitled creation both use the Host's atomic `createIfAbsent` boundary, so an existing entry or concurrent creator is preserved. A successful explicit empty document opens immediately in its own edit tab and the tree refreshes from the workspace root.

Expand directories one level at a time. The root and every expanded directory keep DSH's direct-entry watch open, so external creation, deletion, rename, and sync results refresh the visible tree without a page reload; collapsing a directory releases its whole watched subtree. A backend without directory-watch support still performs the initial listing and keeps manual retry available. Markdown files (`.md` and `.markdown`, case-insensitive) open in independent tabs; other entries stay visible but do not open in this editor. A document opens directly in edit mode, and Command/Ctrl+S or the Save button writes the complete UTF-8 text. **Preview** renders the current draft through DSH's shared safe Markdown renderer without saving it first. Edit/preview choice belongs to each tab and survives tab switching. Relative Markdown images resolve beside the source document through the existing authenticated file route; unsupported or malformed destinations are not rewritten.

The search field queries the selected Session through DSH's bounded Workspace file search instead of maintaining a second index. Each non-empty name query cancels the previous request, excludes hidden and generated dependency directories, and shows only Markdown files. Arrow keys select a result, Enter or a click opens it in the same tab editor, and Escape clears the query. A bounded or partial Host result remains visibly marked; search failure is retryable. The result cap applies before the Client filters non-Markdown entries, so a broad query in a code-heavy workspace may need a more specific filename.

Materialized tabs also survive an application restart on the same device. Knowledge stores, per Session, only the newest ten relative paths, their order, the active path, and each tab's Edit/Preview mode. On restore it reads every document again through the Workspace Remote, so current filesystem bytes and versions remain authoritative. Empty Untitled drafts, document text, versions, pending operations, and failures are never stored. Invalid or unsafe saved state is removed; unavailable or full browser storage disables recovery without disabling the editor. A document deleted while MAIKO was closed reopens as a visible read failure rather than stale cached text.

Drag a Markdown row onto an existing folder to move it while preserving its filename; an expanded nested file can also be dragged back to the tree root. The source row and valid target show move feedback, and one pending move freezes duplicate drags. An open dirty document is saved first and keeps the same tab after its path changes. Closed tree items move without opening an editor. Same-directory drops are no-ops; collisions, stale versions, partial publication, links, and targets outside the workspace remain visible failures instead of overwriting content.

The editor loads exact file bytes and the accompanying opaque version. A save sends both the complete replacement text and that version to the guarded Workspace Remote. A stale version leaves the draft in the tab and reports the conflict. Choose **Rename** or double-click the active path to edit its base name inline; Enter or blur submits, Escape cancels, and a bare name keeps the current Markdown extension. Rename saves a dirty draft first, refuses an occupied sibling or stale source, and updates the same tab's path only after the Host completes the move. A partial move reports that both paths may exist instead of hiding the failure.

Choose **Delete** to open DSH's warning dialog. It names the document, states that removal is permanent, and calls out an unsaved draft before confirmation. Confirming deliberately discards that local draft and asks the Host to remove only the version originally loaded; a newer disk file is preserved as a stale-version conflict. Success closes the deleted tab, activates its adjacent tab, and lets the watched tree remove the entry. A refusal keeps the tab, draft, and dialog available for inspection or retry. Closing a dirty tab requires separate confirmation. Closing a loading or mutating tab, or unloading the plugin, cancels its pending request.

### Browse by tag

Use **Files** for the directory tree and **Tags** for the workspace-wide tag catalog. The catalog combines YAML frontmatter `tags` with Obsidian-style inline `#tags`, normalizes case and Unicode, and counts a tag at most once per document. Code blocks, inline code, HTML markup, wiki links, escaped hashes, digit-only values, and invalid slash runs do not create tags. Select a tag to list its Markdown documents, then select a document to open it in the same editor tabs.

The authenticated Host route derives the catalog from the selected Session workspace. It skips hidden and generated dependency directories, confines every read to that workspace, and reports when file-count or byte limits omitted documents instead of presenting a partial scan as complete. The browser keeps the successful result while switching between Files and Tags; **Refresh tags** explicitly derives it again.

### Browse images

Use **Images** for the Hylo-derived gallery over real image files in the Session workspace. Each card loads a bounded thumbnail through an authenticated, versioned Host route. Selecting a card opens a portal lightbox with the full image, Workspace path, byte size, and the Markdown documents that embed the image. A linked document opens in the same guarded editor tabs. The reverse links recognize standard Markdown images and Obsidian `![[image]]` embeds, ignore remote URLs and fenced code, and use Hylo's vault-wide basename semantics; duplicate image basenames therefore show the same linked documents.

The gallery recognizes JPEG, PNG, GIF, WebP, AVIF, and SVG, skips hidden and generated dependency directories, and reports images omitted by the entry, count, or 10 MiB serving limits. It shares the successful catalog snapshot with Tags and has its own explicit **Refresh images** action. SVG and every other image response is served with `nosniff`, an origin sandbox policy, private caching, and an immutable version URL.

### Mount the plugin

```yaml
- name: '@deepseek-ai/dsh-client-ui-knowledge'
```

The composition must also mount the Host Connection, filesystem and Workspace service plus the Slot renderer, locale, Session UI, sidebar, reusable file-tree Factory, and Workspace Remote providers listed by the package manifest. The shipped MAIKO Web bundle supplies those providers.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Untitled tabs remain Client-only until their first content, then materialize through `workspaceFiles.createUntitledText`; explicit paths continue through `workspaceFiles.createText`.

One controller owns tab state and each tab's edit/preview choice for the plugin lifetime. The sidebar context reuses the Workspace files API's `createDirectoryWatch` transport and `DirectoryNode` ownership model around `workspaceFiles.list`: each open node coalesces changes with in-flight reads, restores expanded descendants, and closes stale child watches when a refreshed parent no longer lists them. It creates documents through `workspaceFiles.createText` and delegates tree presentation to `sidebar.files.tree`. Its Tags and Images views request one Session-scoped snapshot from the [Host catalog](src/catalog.ts), validate the [wire contract](src/catalog-types.ts), and open linked Markdown paths through the same controller. The Host image route resolves the selected Session again, checks the relative image path and byte cap, then redirects to the current immutable filesystem version before serving bytes. Opening a Markdown row reads exact bytes with `readBytes`; the main panel edits the decoded text, previews the draft through `MarkdownText`, saves through `writeText`, performs same-directory filename changes through `renameText`, moves files through `moveText`, and permanently removes a confirmed observed file through `deleteText`, all with guarded filesystem publication. [Controller](src/client/controller.ts), [sidebar views](src/client/KnowledgeContext.tsx), [editor and preview](src/client/KnowledgePanel.tsx), and [registration](src/client/index.ts) own the exact behavior.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Workspace files API](../../api/workspace-files/README.md) — authorized reads, listings, and guarded replacement.
- [Reusable file tree](../ui-sidebar-files/README.md#tree-factory) — row ordering and directory presentation.
- [Sidebar navigation](../ui-sidebar/README.md) — global panel registration and selection.
- [Web client subsystem](../../../docs/subsystems/web-client.md) — Client assembly and rendering boundaries.

-----

<a id="model-experience"></a>
## Model Experience

None, as the Host derives display-only tags and images and the browser opens or edits documents without constructing model input.

#### KV Cache effect

None; opening and saving documents do not change model requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Markdown-only editing.** Non-Markdown files remain visible in the tree but need the existing preview and files surfaces.
- **One Session workspace.** The tree follows the Session retained by the main view; it does not select an independent vault or browse above that workspace.
- **Source editor plus preview.** The surface does not provide rich in-place editing, directory-tree moves, recycle-bin recovery, or bulk deletion. A Markdown file can move between existing directories, but folders themselves cannot move and a move does not enforce Hylo's vault-wide name uniqueness or rewrite `[[wikilinks]]`. Case-only rename is refused when both names resolve to the same filesystem target. Document deletion is permanent. The image gallery remains read-only: upload, selection, and bulk delete need separate guarded binary mutation and image-lifecycle behavior.
- **On-demand derived catalog.** The file tree follows watched external changes, but tags, image metadata, and linked documents are rebuilt only on first use, explicit refresh, or Session change. This is not Hylo's persistent SQLite watcher index, so an already successful Tags or Images snapshot does not follow an external change until refreshed. Scans are bounded to 20,000 entries, 5,000 Markdown files, 2 MiB per Markdown file, 64 MiB of admitted Markdown, 2,000 images, and 10 MiB per served image; the UI reports omissions.
- **No automatic merge.** A stale save preserves the draft and asks the user to reopen; it does not merge external changes.
- **No unsaved-text recovery.** Materialized tab identities and modes reopen on the same device, but unsaved editor text and empty Untitled drafts do not cross a restart. The restored tab always reads the current workspace file.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
