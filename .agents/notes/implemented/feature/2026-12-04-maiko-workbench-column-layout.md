# Agent Note: Workbench uses a persistent navigation rail and leading tool pane

Status: implemented

English | [中文](2026-12-04-maiko-workbench-column-layout.zh.md)

## Problem

DSH's original desktop frame combined global destinations with Workspace and Session browsing in one left sidebar, then placed the document and terminal dock on the far right of the conversation. MAIKO needs the Codex-style desktop hierarchy to remain visible: a narrow product navigation rail, the selected destination's context, an optional document and tool pane, and the conversation.

## Decision

The existing `ui-sidebar` plugin now renders two sibling regions inside the frame's sidebar track. A persistent 56px icon rail owns Workbench, Schedule, Plugins, AI, entry customization, account actions, and the sidebar toggle. The adjacent context pane owns New Session and Workbench projects and sessions, or the selected global panel's keyed `sidebar.panel.context` contribution. Collapsing the sidebar hides only that context pane; the destination rail stays available.

The existing `ui-layout` plugin orders the frame tracks as `sidebar | tools | conversation`. The existing `ui-sidebar-right` plugin anchors its dock to the leading edge of the tools track, so documents, workspace files, terminals, and other contributed tools open between the project context and the conversation. The established width stores and drag handles remain authoritative; dragging the project boundary resizes the combined navigation column, and dragging the tools boundary resizes the tool pane from its right edge.

This is a change to DSH's shipped UI plugins, not to Electron or the Agent Loop. A content-only extension could contribute rows and panels through slots, but it could not safely reorder frame-owned grid tracks. Keeping the change in `ui-layout`, `ui-sidebar`, and `ui-sidebar-right` preserves one shell and all existing plugin seats.

## Alternatives considered

**Add a separate MAIKO shell plugin around DSH.** A second root shell could own any column order, but it would duplicate frame sizing, responsive drawers, platform title bars, focus management, and every existing UI seat.

**Implement the layout only with new content slots.** Slots are sufficient for Knowledge trees, Schedule lists, and tool tabs, but they cannot change the order of grid tracks owned by `ui-layout`; the tool pane would still be rendered on the far right.

**Move document rendering into the project sidebar.** This would visually place documents on the left, but it would mix navigation with editable content and abandon the existing dock, tabs, terminal, and tool contributions.

## Verification

The layout, sidebar, and tool-pane component suites cover track order, drag direction and limits, rail-only destinations, panel-specific context, collapsed behavior, Windows chrome, snapshots, and tool-pane opening and closing. The 601 focused UI tests pass, the changed sidebar component reaches 100% statement, branch, function, and line coverage, and the complete artifact build passes TypeScript compilation and all eight build gates.

An assembled Web replay at 1440x900 confirmed the live order and geometry: the navigation and project column occupied the first 280px, the opened tool pane began at x=280, and the conversation followed it. Dragging the tool boundary changed its width from 648px to 548px, dragging the project boundary changed it from 280px to 330px, and collapsing the tool pane returned its track to 0px.

## Consequences

Workbench now has one stable desktop structure instead of separate navigation treatments per feature. Knowledge, Schedule, Plugins, and AI keep the same icon rail while supplying only their own context and main content. Existing tool plugins continue using the rightbar contracts internally; the package and slot names remain compatible even though the product-facing pane now appears to the left of the conversation.
