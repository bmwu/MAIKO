# Agent Note: MAIKO exposes the selected Session runtime

Status: implemented

English | [中文](2026-12-04-maiko-ai-runtime-overview.zh.md)

## Problem

The AI destination needs a Runtime section, but the Multica and DSH source trees use that word for different products. Multica registers remote daemon-backed execution devices and derives heartbeat health. DSH runs a plugin-composed Host and already owns model routing per Session through `ModelDirectory`; copying Multica's machine list would invent registration and health state that DSH does not publish.

## Decision

Render a read-only summary from the selected Session's canonical `ModelDirectory`. It shows the saved provider/model route, whether that exact route is present in the current Host catalog, its retained reasoning level, catalog size, and provider-local failures. Model changes remain in the conversation's existing model menu, and the overview returns there through the shared layout path.

## Alternatives considered

**Copy Multica's runtime-machine page.** Rejected because DSH has no equivalent daemon registry, heartbeat, owner visibility, or remote runtime profile contract.

**Probe Claude Code and Codex processes from the browser.** Rejected because the official Subagent Bundles and Plugin Manager own their lifecycle and errors; a browser probe would bypass package ownership and native authentication.

**Call `session/modelCatalog` directly.** Rejected because `ModelDirectory` is the existing source that combines that catalog with the durable Session projection, reconnect invalidation, retained effort labels, and unavailable-route behavior.

## Verification

Component scenarios cover no selected conversation, loading, successful provider/model display, retained reasoning, catalog counts, provider-local failures, returning to the selected conversation, whole-catalog failure and retry, and an unavailable saved route. Registration tests verify the canonical directory lookup, successful reads, and cancellation. A real Client Loader composition resolves the selected Session through the injected model-directory service and renders its route and availability.

## Consequences

The AI page now answers what model route the selected conversation actually uses and whether the connected Host can still route it. It does not claim remote-machine health or create a second model selector.
