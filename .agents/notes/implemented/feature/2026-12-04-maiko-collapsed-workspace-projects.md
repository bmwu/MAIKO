# Agent Note: MAIKO Workspace projects start collapsed

Status: implemented

English | [中文](2026-12-04-maiko-collapsed-workspace-projects.zh.md)

## Problem

MAIKO's Workbench must keep Sessions under their owning project, but projects should start collapsed and expand only when clicked. DSH already owns the Workspace tree, Session membership, disclosure persistence, search reveal, and Session opening. Its current behavior automatically expands the current Workspace and tree ancestors, so configuring only the Web layout cannot satisfy the requested default.

## Decision

Add the volatile `workspaceGroupsDefaultExpanded` option to `ui-workspace`. Its upstream default remains `true` to preserve DSH behavior. The MAIKO Web bundle sets it to `false`. A small disclosure policy decides whether the current Workspace may auto-expand and which fallback applies when no saved choice exists.

Saved disclosure choices remain authoritative. Clicking any project records its explicit choice and reveals that project's Sessions. Search navigation still writes explicit expanded choices for the target's ancestors. Opening a Session continues through DSH's existing Session row and Conversation path; MAIKO does not introduce a second project or chat model.

## Alternatives considered

**Change the DSH default globally.** This would alter upstream installations that rely on the current Workspace being visible on load.

**Hide Session rows with MAIKO CSS.** That would break disclosure state, accessibility, search reveal, and tree semantics while leaving the underlying component expanded.

**Create a MAIKO project list.** This would duplicate Workspace membership and Session navigation and could drift from DSH's persisted data.

## Verification

The pure disclosure policy covers collapsed and expanded defaults, missing current groups, tree ancestors, and saved overrides, with 100% statements, branches, functions, and lines. A Workspace component scenario starts the current Personal Agent project collapsed, clicks it, verifies its owned Session appears, and verifies the explicit expanded choice is stored.

Host Config tests keep the upstream default at `true`, accept the MAIKO `false` override, reject invalid values, and deliver the configured value through a real plugin fiber. Client apply tests verify the hook exposes the configured value. The formal Web bundle test pins the MAIKO override. The assembled browser replay remains blocked by the already-recorded bundled Node-header blocker B-002.

## Consequences

MAIKO now presents projects as closed navigation groups on first use without forking DSH's Workspace or Conversation model. Existing users keep their saved choices. The setting affects grouped Workspace views only; the single Session list remains flat by design.
