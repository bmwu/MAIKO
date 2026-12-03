# Agent Note: MAIKO exposes native AI CLI providers

Status: implemented

English | [中文](2026-12-04-maiko-ai-cli-entry.zh.md)

## Problem

MAIKO should treat Claude Code and Codex as AI CLIs, but the AI destination exposed only Agent presets. Source inspection found that DSH already ships official one-shot providers: Claude Code uses the pinned Agent SDK, Codex uses the pinned app-server protocol, and both already own process isolation, native authentication, permission configuration, result selection, cancellation, installation, and Plugin Manager lifecycle. Their existing cards were discoverable only in the Plugins page's secondary list.

## Decision

Add an AI CLI section to the existing AI panel with Claude Code and Codex cards. Each card routes through the shared `pluginNavigation.openBundle` contract to the official Bundle's real detail page. Keep installation state, enablement, errors, and configuration exclusively in Plugin Manager. If that navigation service is temporarily absent, open the Plugins panel as a safe fallback.

## Alternatives considered

**Build new Claude and Codex process adapters.** This would duplicate two complete, tested providers and risk drifting from their pinned native protocols.

**Copy Plugin Manager controls into AI.** This would create another owner for installation and enablement state and split error and restart behavior between pages.

**Enable both large providers by default.** The providers are intentionally on-demand and rely on native account state. Shipping their platform payloads and tools into every profile would add cost and capability without a user choice.

## Verification

The panel component scenario renders both CLI cards and verifies that the Codex action sends the exact official package name. Plugin registration scenarios cover the real navigation service and its Plugins-panel fallback. The Loader composition scenario loads the shipped Agent preset plugin, renders the AI panel through the production Slot renderer, and proves the visible Codex action reaches bundle navigation. Locale, type, coverage, package, docs, and GUI gates protect the complete chain.

## Consequences

Claude Code and Codex are now first-class discoveries in AI while their established Bundle implementation remains the only operational owner. The page accurately represents them as isolated, one-shot CLI delegations rather than alternate MAIKO chat engines; enabling and authenticating them still occurs in their real Plugin Manager details.
