# Agent Note: Workbench is an explicit navigation destination

Status: implemented

English | [中文](2026-12-04-maiko-workbench-navigation.zh.md)

## Problem

The Conversation and Workspace browser were reachable only as the absence of a selected global panel. Users could open Plugins or Automation from named rows, but returning to their primary document-and-chat workspace depended on selecting a Session or starting a new one. MAIKO needs Workbench to be a stable top-level destination before Knowledge and AI add their own panels.

## Decision

`SidebarRoot` always renders a localized **Workbench** row before registered global panels. It is active exactly while `activePanelId` is `null`, and selecting it calls the existing layout seam `selectPanel(null)`. This reuses DSH's Conversation owner, current Session, responsive rail, focus behavior, Tooltip, and selected-row treatment; it creates no parallel router or new main panel.

The row uses the shared Layers outline icon and the same 16px expanded / 18px collapsed icon geometry as registered panel rows. It cannot be unpinned and remains present when no plugin panel is registered, so the primary destination never disappears as optional features reload.

## Alternatives considered

**Keep Workbench implicit.** Retaining `activePanelId === null` without a visible row preserves upstream behavior but leaves users without a stable way to return from a global panel and makes the product's primary destination structurally different from every other destination.

**Create a second Workbench main panel.** A dedicated keyed panel would duplicate Conversation and Workspace ownership, split Session navigation between two routes, and discard the existing responsive and lifecycle behavior that `selectPanel(null)` already provides.

## Verification

The sidebar component tests describe and exercise the empty-panel state, late panel registration and disposal, wide and collapsed rendering, selected semantics, collapsed Tooltip, locale changes, analytics exclusion, global-panel selection, and return to the Conversation with `selectPanel(null)`. Existing pinning, disposal, and sidebar-root scenarios remain in the focused suite, and the rendered shell snapshots pin expanded, collapsed, Chinese, and Windows-caption markup. The full GUI inventory passes. The assembled Web replay was attempted but the root build stopped before the Web build because the supported local Node runtime lacks Node-API headers; `MAIKO_BLOCKERS.md` records the exact rerun acceptance under B-002.

## Consequences

The navigation landmark now exists even without registered global panels, with Workbench as its only row. Feature panel ordering remains unchanged after that fixed row. The Workspace and Session browser stays mounted below the navigation in this increment; later MAIKO context panels can reuse the sidebar's declared seats instead of replacing the shell.
