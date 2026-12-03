# Agent Note: MAIKO Session Changes popover

Status: implemented

English | [中文](2026-12-04-maiko-session-changes-popover.zh.md)

## Problem

MAIKO needs the Codex-like Changes control requested for document-first work: visible in the active Session header, closed by default, and able to inspect changed files without replacing the document or chat. DSH already records workspace changes, serves summaries and diffs, renders turn cards, and owns the right-Sidebar review resource. The missing part was a Session-level entry.

## Decision

Extend `ui-deliverables` instead of creating another change backend. Its existing Turn Definition now also publishes validated `workspace/changes` announcements into a Session view. A header utility selects the latest announcement, reads it through the existing summary store, and opens a light portaled list built from the existing changed-files component. Selecting a file closes the popover and opens the existing `changes-review` resource at that file.

The entry is ordered between the Session panel control and Schedule. It stays absent without an announcement, after a missing summary, or for an empty summary. It closes on a second trigger click, outside pointer, Escape, Session teardown, or file selection.

## Alternatives considered

**Build a MAIKO Changes store.** This would duplicate DSH's authenticated summary, diff, cache, and review contracts and could disagree with the turn card.

**List successful write calls.** That misses terminal and other filesystem changes and would regress from DSH's recorded workspace summary.

**Open the review Sidebar directly from an icon.** That removes the requested quick floating inspection and makes a single-file review the only way to see the current change set.

## Verification

Component scenarios cover absent, loading, ready, missing and empty summaries; trigger, outside-pointer and Escape dismissal; and per-file review navigation. View scenarios cover replacement, incremental updates, ordering and identity preservation. The affected source files reach 100% statements, branches, functions and lines.

A real test `cordis.yml` loads the shipped plugin through the vendored Loader, retains a Session with `turn/start` and `workspace/changes` events, reads a scripted Host summary, renders the header entry, and opens the recorded file through `ctx.sidebarRight.openResource`. The assembled Web snapshot remains blocked by the already-recorded bundled Node-header blocker B-002.

## Consequences

MAIKO gains the requested visible Changes workflow without a parallel state model. The popover shows the latest loaded announcement rather than merging multiple turns; historical turn cards and review tabs remain the place to inspect earlier turns. Host restart can make an old summary unavailable, in which case the entry correctly disappears.
