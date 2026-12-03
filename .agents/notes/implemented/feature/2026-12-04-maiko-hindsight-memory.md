# Agent Note: MAIKO integrates Hindsight through its native DSH adapter

Status: implemented

English | [中文](2026-12-04-maiko-hindsight-memory.zh.md)

## Problem

MAIKO needs durable project memory, but DSH's generic MCP memory guide covers tool calls rather than the complete recall-and-retain lifecycle. Source inspection found that Hindsight 0.9.1 already ships a dedicated DeepSeek Harness adapter. It binds DSH session-start, pre-step, turn-stopping, and disposal events; resolves a bank per workspace; injects recalled material in DSH's native `recall` form; retains completed top-level exchanges; handles forks; and registers knowledge-page tools without an MCP bridge.

## Decision

Ship Hindsight as an optional MAIKO Bundle and mount the published native DSH entry unchanged. Expose the Bundle from AI → Memory and keep enablement in Plugin Manager. When no Hindsight config file or explicit endpoint, token, mode, or opt-out exists, default the current process to Hindsight's local daemon without writing user configuration. Preserve every explicit Hindsight choice as authoritative.

## Alternatives considered

**Configure Hindsight as a generic MCP server.** That exposes tools but loses automatic pre-turn recall, sourced injection, completed-turn retention, fork handling, and DSH-specific workspace routing already implemented upstream.

**Copy Hindsight into MAIKO.** Vendoring the memory engine or adapter would create a second implementation and make fixes in the maintained upstream lifecycle difficult to adopt.

**Enable memory in every profile by default.** The local daemon has platform and model prerequisites, while Cloud and self-hosted modes require an explicit endpoint decision. An optional Bundle keeps installation present and discovery easy without silently starting memory for every person.

## Verification

Bootstrap scenarios cover first-run local-daemon selection, every explicit environment choice, and an existing or redirected config file. A real Cordis Loader composition mounts the MAIKO Bundle, executes Hindsight's published DSH adapter, and observes its native knowledge-page tools in the Host registry. The AI component and real Client Loader composition prove that the visible memory action opens the exact Bundle. Type, locale, package, documentation, coverage, and GUI gates protect the surrounding chain.

The current machine cannot prove a cold macOS daemon start because its Homebrew `cargo` binary fails before execution with a missing libgit2 dylib. `MAIKO_BLOCKERS.md` records the separate machine-level acceptance test; this does not change the implemented or unit-tested integration claim.

## Consequences

MAIKO now has one source-backed path for project memory: DSH stays the Agent and document workbench, while Hindsight owns memory storage and recall semantics. Hindsight settings still live in its configuration contract; an in-app endpoint and bank editor remains future work. Memory adds relevant context and tool schemas, so it may reduce repeated corrections but is not presented as a KV cache or guaranteed token saving.
