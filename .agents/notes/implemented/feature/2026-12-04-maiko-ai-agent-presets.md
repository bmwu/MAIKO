# Agent Note: MAIKO AI reuses Agent Presets

Status: implemented

English | [中文](2026-12-04-maiko-ai-agent-presets.zh.md)

## Problem

MAIKO needs a global AI destination after Plugins. The DSH source already has a complete human-facing Agent preset manager, while Skills and Agent Teams currently expose model or runtime capabilities rather than equivalent management pages, and Hindsight is a separate service. Inventing four equally complete tabs would misrepresent the available product behavior.

## Decision

Register a global `AI` main panel and sidebar row from `ui-agent-preset`. The panel renders the existing `agent-presets` settings section through the production settings-section Factory, so Settings and AI share one controller and the same Host-backed operations. Keep this first increment limited to the source-backed Agent preset capability. Closing from the panel returns to Workbench.

## Alternatives considered

**Copy the Agent preset UI into a new page.** This would create duplicate rendering, state, and lifecycle behavior around the same Remote APIs.

**Add placeholder tabs for Agents, Teams, Skills, and Memory.** This would look broader but provide no corresponding DSH management contracts for three of the four areas.

**Keep Agent presets only in Settings.** The behavior would remain available, but MAIKO would lack the requested global AI destination and would bury its primary AI configuration surface.

## Verification

The real-composition scenario loads the shipped client plugin through the vendored Loader, renders the AI panel through the production Slot renderer and settings-section Factory, observes a Host-backed Agent preset row, invokes the close contract, and verifies disposal removes both panel registrations. Focused registration and component scenarios cover label, ordering, injection, and Factory forwarding. The package suite, target-file coverage, client type check, package graph checks, i18n checks, docs checks, and full GUI suite are the release gates.

## Consequences

MAIKO now has a functional AI destination without a parallel data model. It intentionally exposes only Agent preset management until Skills, Teams, or Memory have real service and interaction contracts that the shell can integrate and test.
