# Agent Note: MAIKO summarizes the selected Session's Agent Team

Status: implemented

English | [中文](2026-12-04-maiko-ai-agent-teams-overview.zh.md)

## Problem

The AI destination needs to expose Agent Teams without inventing a global team manager. DSH source inspection found that Team mode belongs to one root Session: its switch lives in the conversation's model menu, members are ordinary Subagents, and the shared task board lives in the Session panel. Disabling an already-used Team also has a Session-targeted confirmation path.

## Decision

Read the authoritative `agentTeam` projection for the conversation retained by the main view and show its saved on/off state, pending, active, and completed task counts, plus any projection warning. A child conversation reports that its root owns Team mode. The action returns to the selected conversation, where the existing model menu, Subagent section, task board, and disable confirmation retain full ownership.

## Alternatives considered

**Copy the Team switch into AI.** Rejected because it would have to duplicate root-versus-child eligibility, request-history confirmation, pending writes, and failure reporting. A second implementation could bypass the canonical disable safeguards.

**Build a global team roster.** Rejected because DSH membership and task authority are resolved from each live subagent tree, not from a reusable global team object.

**Show only a documentation link.** Rejected because the selected Session already publishes an exact browser-safe Team projection that can provide useful status without another mutation path.

## Verification

Component scenarios cover no selected conversation, projection loading, enabled and disabled roots, all task-status counts, projection warnings, child ownership, and returning to the selected conversation. Registration tests verify the action uses the global panel's canonical `layout.selectPanel(null)` return path. A real Client Loader composition retains a main-view Session with an `agentTeam` summary, renders the enabled and active state, and observes the conversation action reaching Layout.

## Consequences

The AI page now answers whether the selected conversation is using an Agent Team and how its shared work is progressing. It remains a read-only overview: Team mode, members, task details, and confirmation behavior stay source-identical to DSH's Session surfaces.
