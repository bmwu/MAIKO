---
description: "Privacy-filtered external Chat project that opens IM-hosted Sessions in the ordinary Workbench conversation surface."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-im-workbench

English | [中文](README.zh.md)

## Summary

Show durable Sessions owned by the experimental IM Host as a folded **Chat** project above ordinary Workspaces. The Host half publishes only Session ids, coarse platform families, and binding counts; private platform identities and runtime configuration remain on the Host. Selecting a row opens the existing Workbench Conversation, so this package introduces neither a second transcript nor a browser copy of the IM database. The [IM bundle](../im-bundle/README.md) mounts this package with the IM Host.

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

Install the [IM bundle](../im-bundle/README.md) into a Web profile and configure its Feishu source and default dispatcher. The Workbench sidebar then shows **Chat** in a folded state. Expand it to see hosted IM Sessions, their coarse platform family and the number of external chats bound to each one. Selecting a row opens that real Session through ordinary Workbench navigation; switching Sessions changes the same conversation and document context as any other project.

The shipped default dispatcher owns one Session shared by every admitted chat, so it appears as one row even when several Feishu groups are bound. A separately installed per-chat router would create several hosted Sessions and therefore several rows. This package follows that authority instead of inferring chat identity from titles or directories.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

The Host service injects `ctx.im`, reads `ctx.im.sessions.list()`, and follows `im/session/catalog-changed`. Its Typert stream starts each connection with a complete replacement and coalesces later catalog changes. `workbenchSession` strips each private record down to `sessionId`, distinct `feishu` / `qq` / `other` families, and `chatCount`; bot ids, chat ids, users, tenant data, working directories, provider and model choices, and owner metadata never cross the Remote boundary.

The Client mounts the generated Remote contribution and registers one entry in `sidebar.workspaces.project`. The project owns its folded state, joins projected ids with the existing Session summary store for title, activity and update order, and calls the owner-provided `openSession`. Loading, empty and transport-failure states are visible only after expansion; a replacement stream retains the last accepted rows while reconnecting.

-----

<a id="further-exploration"></a>
## Further Exploration

- [IM Host](../im/README.md) — durable intake, hosted Sessions, bindings, tools and publication.
- [IM bundle](../im-bundle/README.md) — Feishu adapter and profile composition.
- [Workspace UI](../../client/ui-workspace/README.md) — project extension point and Session navigation.

-----

<a id="model-experience"></a>
## Model Experience

None, as browser-only external-chat Session navigation registers no tool, prompt section, or Session event.

#### KV Cache effect

None; expanding Chat or opening a hosted Session does not change model requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The project appears only in the wide grouped Workspace browser and is hidden during Workspace search.
- The default dispatcher is intentionally one shared row; the UI does not provide per-chat history isolation.
- Platform display is coarse. No platform identifier or sender name is available to the browser.
- Personal WeChat has no inbound adapter in the IM bundle; the current supported entry is Feishu/Lark.

<a id="dev-note"></a>
### Dev Note

The privacy boundary and shared-row semantics are recorded in the [MAIKO IM Workbench Agent Note](../../../.agents/notes/implemented/feature/2026-12-04-maiko-im-chat-workbench.md).
