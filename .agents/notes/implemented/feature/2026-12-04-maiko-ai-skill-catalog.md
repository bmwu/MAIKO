# Agent Note: MAIKO exposes the selected Session's real Skill catalog

Status: implemented

English | [中文](2026-12-04-maiko-ai-skill-catalog.zh.md)

## Problem

The AI destination needs a Skills surface, but DSH does not own a global editable Skill registry in the browser. Source inspection found one authoritative human-facing catalog: the Host `skills/list` Remote resolves Skills for a specific Session, its recorded preset, and working directory. The `/` menu consumes that catalog, and providers may expose a `SKILL.md` path for source preview.

## Decision

Show a read-only Skills section for the conversation retained by the main view. Read `skills/list` directly, preserve `modelInvocable` as an Agent-available or user-only label, search catalog metadata locally, and open provider-supplied paths through the existing right Sidebar file-address contract. Invalidate the view on preset changes, Plugin Manager operations, and connection resets. Keep Skills without paths visible without inventing an edit or file action.

## Alternatives considered

**Build a second Skill manager.** Rejected because neither the Client nor the Host exposes install, delete, or edit operations with Session and provider ownership semantics.

**Enumerate `.agents/skills` in the browser.** Rejected because filesystem Skills are only one provider. It would omit preset-scoped, connector, upstream, and user-only entries and could disagree with the model and `/` menu.

**Link to Plugins only.** Rejected because Plugin Manager owns bundles, not the resolved per-Session Skill catalog, so it cannot answer which Skills the selected conversation can invoke.

## Verification

Component scenarios cover no selected conversation, successful catalog loading, Agent-available and user-only labels, search, source opening, failure, and retry. Registration tests cover the exact required services and invalidation events. A real Client Loader composition retains a main-view Session, serves `skills/list`, renders the returned Skill, and observes its `SKILL.md` address reaching the right Sidebar.

## Consequences

The AI page now reports the same Session- and preset-scoped Skill truth as DSH instead of a package guess. Browsing the catalog consumes no model tokens; invoking `/name` remains owned by the existing Skill path. The surface is intentionally read-only until DSH defines source-aware Skill mutation contracts.
