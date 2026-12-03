# Agent Note: Global panels own their sidebar context

Status: implemented

English | [中文](2026-12-04-maiko-panel-context-sidebar.zh.md)

## Problem

DSH rendered the Workspace and Session browser below every global-panel launcher. Selecting Plugins or Automation replaced the main column but left the Workbench project tree in the sidebar. MAIKO's Knowledge, Schedule, and AI destinations each need their own context list or tree, so retaining one project browser across all destinations would mix unrelated navigation and repeat the static prototype's structural error.

## Decision

The sidebar declares one root-scoped keyed `sidebar.panel.context` seat. A feature may register a context component under the same id it uses for `sidebar.panellist` and the layout's keyed `main` seat. `SidebarRoot` reads the existing `activePanelId`: `null` renders `sidebar.workspaces`, while a panel id renders only the matching context entry. A missing entry intentionally renders an empty context area.

Both context paths receive the existing `SidebarSectionOwnerProps` and `useSectionScroller` hook context. A knowledge tree or task list therefore inherits the same expanded/collapsed state, expand action, bounded viewport, and scroll handoff instead of building another sidebar or importing the Workspace browser.

## Alternatives considered

**Leave the Workspace browser under every panel.** This keeps one lower sidebar implementation but mixes project navigation into Plugins, Schedule, Knowledge and AI, where those rows no longer control the visible main content.

**Let each feature replace the complete sidebar.** Whole-sidebar replacement gives every panel arbitrary freedom but duplicates the brand, Workbench row, width and collapse behavior, footer, platform chrome and scroll coordination; those are shell responsibilities shared by every destination.

## Verification

The apply test pins the new keyed declaration and proves that its scroller injection is the same contract as the Workbench browser. A component scenario proves that Workbench renders projects only, selecting a panel removes that project tree, and the panel id, wide state, and keyed context reach the replacement. The full sidebar suite, GUI inventory, typecheck, lint, locale gates, and constraints pass. Assembled Web replay remains deferred under `MAIKO_BLOCKERS.md` B-002.

## Consequences

Selecting a global panel can no longer leave Workbench projects visible by accident. Existing global panels that do not register sidebar context receive an empty lower region until MAIKO supplies one. Future Knowledge, Schedule, and AI packages can independently own their tree or list while sharing the shell's width and scrolling behavior.
