# Agent Note: IM projects external Chat Sessions into the Workbench

Status: implemented

English | [中文](2026-12-04-maiko-im-chat-workbench.zh.md)

## Problem

MAIKO treats Feishu and future messaging platforms as external entrances, not as the destination for a new local chat. Their conversations still need to be visible beside ordinary projects and must open the same document-and-conversation Workbench. Grouping Sessions by title or working directory would guess at identity, while exposing durable IM session records would send platform identifiers, tenant data and runtime configuration to the browser.

## Decision

The Workspace browser declares a `sidebar.workspaces.project` extension point before ordinary Workspace rows. A project contribution owns its disclosure state and rows, while the owner provides only the current Session id and the existing `openSession` navigation callback.

The independent `client-ui-im-workbench` plugin follows the IM Host's catalog event and publishes a replacement snapshot containing only hosted Session ids, coarse platform families and binding counts. Its browser half contributes a folded Chat project, joins those ids with the existing Session summary catalog for titles and activity, and opens the selected real Session through the Workbench owner. Bot, chat, user and tenant identifiers, working directories, provider and model choices, and arbitrary metadata never enter this browser projection.

The projection follows the routing model rather than pretending that every platform chat is a Session. The shipped default dispatcher therefore appears as one shared row for all of its bindings. A future per-chat router will naturally show multiple rows because it owns multiple hosted Sessions.

## Alternatives considered

**Infer external Sessions from their title or working directory.** This needs naming conventions with no Host authority and can silently misclassify an ordinary Session. The IM Host already owns the durable relationship and now projects only the fact the browser needs.

**Expose complete IM session records to the client.** This makes rendering convenient but leaks private platform and runtime configuration beyond the Host. A narrow snapshot keeps browser compromise and diagnostics from revealing those fields.

**Render one row per bound platform chat.** The default dispatcher intentionally shares one history and one queue across its chats. Splitting it visually would suggest isolation that does not exist and several rows would still open the same Session.

## Verification

Host tests prove that binding changes replace the snapshot and that private record values are absent. Controller and component tests cover replacement, reconnect, disposal, default folding, selection, ordering, honest loading and failure states, and real Session opening. A REAL-composition test loads the browser plugin through a test-only `cordis.yml`, renders the production Slot, opens the hosted Session and verifies unload removes the project.

## Consequences

External messaging gains a truthful Workbench entry without another conversation store or a browser copy of the IM database. The default dispatcher remains visibly shared. Personal WeChat remains unsupported until an authorized inbound adapter is implemented; the Chat project does not fabricate that capability.
