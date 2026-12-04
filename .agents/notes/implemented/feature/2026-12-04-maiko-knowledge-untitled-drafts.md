# Agent Note: Knowledge materializes Untitled drafts on first edit

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-untitled-drafts.zh.md)

## Problem

MAIKO Knowledge previously made the primary plus action open a path form and immediately create an empty file. That differed from Hylo's source behavior and made quick writing depend on choosing a filename before any content existed. It also left the Client responsible for a collision-sensitive name if an Untitled flow were added later.

## Decision

The primary plus action now opens an independent in-memory Untitled tab in edit mode. Empty drafts have no workspace file. The first nonempty edit sends the complete first-edit text to `workspaceFiles.createUntitledText`; the Host generates `Untitled YYYY-MM-DD HH-mm-ss.md` in its local time and advances through numeric suffixes under `createIfAbsent` publication. The adjacent secondary action retains exact workspace-relative path creation.

Each draft owns one materialization request. More typing while that request is pending remains editable in the tab. After the Host returns the canonical path and version, the controller changes the same tab from draft identity to file identity and writes any later text against that returned version. A refusal or transport failure stays visible on the draft; the next edit or Save retries it. Close and plugin disposal cancel an outstanding draft request.

## Source confirmation

- Hylo `internal/server/view/assets/content_pane.js` opens `{ title: 'Untitled', path: '' }` without creating a file, keeps pending content per tab, and prevents a nonempty unmaterialized tab from silent eviction.
- Hylo `internal/server/view/assets/editor_session.js` materializes on first real edit, keeps one materialization promise per tab, changes tab path only after success, and re-arms saving when text changed during the request.
- Hylo `internal/server/handler/vault_create_untitled.go` accepts destination directory plus initial content and returns the generated path.
- Hylo `internal/storage/vault.go` serializes timestamp naming, uses numeric suffixes for collisions, and never replaces an occupied name.

## Verification

Host integration tests run against the real local filesystem and cover timestamp naming, occupied names, four concurrent creators, nested directories, malformed or missing directories, non-directories, final links, resolved containment, byte caps, and cancellation. Controller tests cover multiple empty drafts, first-edit materialization, edits during creation, automatic delta save, visible Remote and transport failures, retry, close cancellation, and disposal. Component tests cover the primary and secondary actions, localized Untitled presentation, unavailable file-only actions, dirty close, and pending status. A real Loader + Slot + Workspace Remote composition proves first input, concurrent typing, canonical tab identity, and the follow-up guarded save.

## Alternatives considered

**Generate the timestamp in the browser.** That cannot serialize two windows or concurrent calls and would make collision handling depend on Client clocks. Naming stays on the Host where atomic publication already exists.

**Create an empty file when the tab opens.** That leaves abandoned files for every cancelled thought and contradicts the observed Hylo lifecycle. Empty drafts remain memory-only.

**Replace exact-path creation.** Some workflows know the target folder and name before writing. The existing validated form remains available as a secondary action instead of being removed.

## Consequences

Quick writing begins with one click and no naming decision, while durable publication remains collision-safe and Session-scoped. Empty Untitled tabs and open Knowledge tabs are not yet restored after restart; once materialized, the Markdown file itself is durable and appears through the watched tree.
