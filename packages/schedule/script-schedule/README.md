---
description: "Run scheduled desktop scripts and optionally deliver results to AI conversations."
kind: "package-reference"
---

# @deepseek-ai/dsh-script-schedule

English | [中文](README.zh.md)

## Summary

Run trusted programs locally in packaged MAIKO for desktop. Open Scheduled tasks and choose New task for manual creation. AI tasks use DSH conversations. Script and Script + AI tasks share the same local runner and saved changes apply immediately. Standalone web hosts, paired browsers and development builds cannot run local scripts. Execution stops when the client quits.

## Table of Contents

- [Configure and test](#configure-and-test)
- [Existing registrations](#existing-registrations)
- [Execution](#execution)
- [Multica cutover](#multica-cutover)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="configure-and-test"></a>
## Configure and test

1. Choose Script. Enter a name, absolute program path, arguments (one per line, spaces preserved), working directory, timeout in seconds, five-field cron and time zone. There is no implicit shell expansion. For Python use the interpreter path and put the script path first in the arguments. Keep secrets out of saved arguments and instructions.
2. Try `/usr/bin/printf` with the single argument `{"changed":false}` in `/tmp`. Save the paused task, confirm Run now and check for an unchanged result before resuming.
3. For Script + AI choose the condition and instruction. The default requires success with a JSON object containing `changed:true` or `requires_agent:true`. Use success for plain text or failure for ordinary failures and exhausted transient retries. Unchanged, skipped, cancelled, interrupted and timed out attempts never send messages.
4. Matching results send the instruction, status, exit code and standard output to a dedicated conversation. Changing the working directory reserves a new conversation. Keep sensitive data out of standard output. Standard error is excluded. Sent means the message was stored. Look in the workspace for replies. Failed delivery does not rerun the program.
5. Changes to the command, working directory, timeout or AI policy pause the task. Name and timing changes preserve the enabled state. Protect program files separately because changes to file contents do not affect the path fingerprint.

<a id="existing-registrations"></a>
## Existing registrations

The optional `MAIKO_HOME/script-schedule.json` must be a regular file owned by the current user with mode 0600. Select registered commands under manual script creation. Edit those commands in the registry. Custom commands work without a registry. Invalid files or a host mismatch disable execution.

<a id="execution"></a>
## Execution

- Each registered ID can have one task. Custom programs run with the local user's permissions. Choose only trusted programs.
- SQLite locks one MAIKO home at a time. Avoid duplicate schedules on other machines or in other homes.
- Runs are recorded before launch. Overlap is blocked. Cancellation and timeout terminate the managed process group. On desktop exit or crash, the affected run is marked interrupted and never retried. Approved schedules stay enabled. Manually paused tasks remain paused. Check external effects before running the script yourself.
- Missed runs older than 15 minutes are skipped. At most one recent run is caught up. Existing tasks retry transient errors after 1, 5 and 15 minutes. Advanced settings lets new tasks retry scheduled failures and launch errors up to ten times at intervals of 1–1440 minutes. Manual runs, timeouts, cancellations and AI delivery errors never replay a script. Pausing cancels pending retries.
- Exit zero normally succeeds. JSON `ok:false` or `business_outcome:"failed"` means failure. `quiet:true`, `changed:false` or `business_outcome:"no_op"` means unchanged. `skipped:true` means skipped. Exit 75 is transient. Output over 64 KiB fails. Diagnostics are bounded to 8 KiB. Only the last 50 attempts retain outcome, delivery, trigger, time, attempt and exit metadata, plus the reported AI outcome and selected model when available.
- Set independent Feishu chat IDs for reports and alerts. For script-owned reports, the runner passes `MAIKO_FEISHU_CHAT_ID` to the child. Otherwise the scheduler can send status text.
- The desktop uses the MAIKO总助 Keychain binding in `~/.config/maiko-automations/feishu.json`. Select failure, startup, timeout and recovery events. Identical alerts are suppressed by default until success or no change. History keeps a diagnostic category without raw output.

<a id="multica-cutover"></a>
## Multica cutover

For example, `"multica": {"root": "/absolute/path/multica", "allow": ["T04"]}` enables a template for manual creation. Commands run from the root's `bin` with the original configuration, permissions and state. Templates set `MULTICA_CONTROLLER_ACTIVITY=1` and require `ok:true`. Run now executes real work.

| ID | Task | Shanghai time | Timeout |
| --- | --- | --- | --- |
| T01 | License capacity | Every 15 minutes | 240 s |
| T02 | Multi-instance anomalies | Every 15 minutes | 540 s |
| T03 | MySQL corrections | Daily 08:30 | 1740 s |
| T04 | Department growth | Daily 08:40 | 840 s |
| T05 | Daily health report | Daily 09:20 | 840 s |
| T06 | Weekly report | Friday 14:00 | 1740 s |

Verify dependencies, state, deduplication and alerts in isolation. Stop the original task and drain in-flight runs before resuming MAIKO. To roll back, pause MAIKO and check history and external outcomes first. Preserve existing pauses. These templates exclude ticket, review and asynchronous receipt flows.

Run `MAIKO_MULTICA_FIXTURE_ROOT=/absolute/path/multica pnpm exec vitest run packages/schedule/script-schedule/tests` from the repository root for a T04 dry run with fixtures and temporary SQLite, without production data or notifications.

<a id="model-experience"></a>
## Model Experience

### Conditional delivery

#### What the model sees

Only matching AI deliveries include instructions and the quoted script result. Standard error (`stderr`) stays local.

#### Token effect

The scheduler starts the script once. A script that performs inference can read `MAIKO_AI_ROUTE`, a JSON object with a required `primary` and an optional `backup`. Each entry contains a `provider` (`maiko-claude` or `maiko-codex`) and a catalog `model` ID. Leaving the default selection preserves the script's own configuration. The task stores no credentials.

T03 validates the weekly narrative. T05 first checks the failure code and only diagnoses unresolved cases. Both scripts try the backup once if the primary request fails, times out or returns invalid output. Each request can consume tokens. The script writes a separate stderr line, `MAIKO_AI_STATUS=primary`, `MAIKO_AI_STATUS=backup` or `MAIKO_AI_STATUS=failed`. History shows failure before backup before primary. No marker means no reported AI use. A reported AI failure does not trigger a retry of the whole script. T05 can still report the incident when diagnosis fails.

#### KV Cache effect

Each delivery appends a message to the task conversation. Cache reuse depends on the provider.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The desktop must be running. The lock covers one home. There is no cross-device deduplication.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
