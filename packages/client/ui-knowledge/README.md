---
description: "Browse the current Session workspace as a knowledge tree and edit Markdown files in guarded tabs without replacing concurrent changes."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-knowledge

English | [中文](README.zh.md)

## Summary

Browse the current Session's workspace as a knowledge tree and open Markdown files in editable tabs. Saves replace only the version that the editor loaded, so an external change is reported instead of overwritten. Choose this surface for MAIKO's document-first workflow; use the existing files page when browsing non-Markdown resources or previewing files without editing them.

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

Expand directories one level at a time. Markdown files (`.md` and `.markdown`, case-insensitive) open in independent tabs; other entries stay visible but do not open in this editor. A document opens directly in edit mode, and Command/Ctrl+S or the Save button writes the complete UTF-8 text.

The editor loads exact file bytes and the accompanying opaque version. A save sends both the complete replacement text and that version to the guarded Workspace Remote. A stale version leaves the draft in the tab and reports the conflict. Closing a dirty tab requires confirmation. Closing a loading tab or unloading the plugin cancels its pending read.

### Mount the plugin

```yaml
- name: '@deepseek-ai/dsh-client-ui-knowledge'
```

The composition must also mount the Slot renderer, locale, Session UI, sidebar, reusable file-tree Factory, and Workspace Remote providers listed by the package manifest. The shipped MAIKO Web bundle supplies those providers.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One controller owns tab state for the plugin lifetime. The sidebar context reads direct children from `workspaceFiles.list` and delegates presentation to `sidebar.files.tree`. Opening a Markdown row reads exact bytes with `readBytes`; the main panel edits the decoded text and saves through `writeText` with compare-and-swap version protection. [Controller](src/client/controller.ts), [tree](src/client/KnowledgeContext.tsx), [editor](src/client/KnowledgePanel.tsx), and [registration](src/client/index.ts) own the exact behavior.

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

None, as browser-side document browsing and editing do not construct model input.

#### KV Cache effect

None; opening and saving documents do not change model requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Markdown-only editing.** Non-Markdown files remain visible in the tree but need the existing preview and files surfaces.
- **One Session workspace.** The tree follows the Session retained by the main view; it does not select an independent vault or browse above that workspace.
- **Plain-text editor.** The initial surface has no rendered Markdown preview, rich editing, tags, image catalog, rename, create, delete, or move operations.
- **No automatic merge.** A stale save preserves the draft and asks the user to reopen; it does not merge external changes.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
