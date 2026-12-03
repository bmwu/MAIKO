# Agent Note: MAIKO reuses DSH Schedule

Status: implemented

English | [中文](2026-12-04-maiko-schedule-navigation.zh.md)

## Problem

MAIKO needs a clickable scheduled-task destination after Knowledge. The shipped DSH source already owns task persistence, execution, lifecycle controls, recurrence editing, delivery history, Session targets, and the complete task manager. Building another scheduler or copying Multica's page would duplicate those working contracts.

## Decision

Keep the existing `ui-schedule` and Host Schedule composition unchanged. Its sidebar entry stays after Knowledge and its Chinese panel and page title use the requested product term `定时任务`. Move Plugins after the scheduled-task entry so the global order is Workbench, Knowledge, Scheduled tasks, then Plugins.

## Alternatives considered

**Build a MAIKO scheduler.** This would duplicate DSH persistence, Remote APIs, recurrence evaluation, delivery limits, and Session routing without adding user value.

**Copy the Multica task page.** Its visual and operational patterns informed the requirement, but its runtime model is unnecessary once the DSH task manager is confirmed to cover the same core operations.

**Leave Plugins first.** The controls would still work, but the shell would continue to prioritize extension management over MAIKO's document and recurring-work flow.

## Verification

The Schedule browser plugin test verifies the localized sidebar label, and task-manager page scenarios verify the localized heading. The Plugin Manager browser test fixes its navigation order at 20, after Knowledge at 5 and Schedule at 10. Existing Schedule suites remain the behavioral evidence for creation, editing, recurrence, pause/resume, immediate delivery, history, conflict, and deletion.

## Consequences

MAIKO gains the requested shell hierarchy without introducing a second task model. The visible Chinese term differs from the more general `自动化任务` wording that remains in descriptive actions and empty states; those actions still describe the same DSH Schedule records.
