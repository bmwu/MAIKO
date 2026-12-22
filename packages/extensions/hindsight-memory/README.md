---
description: "Add Hindsight's native per-workspace recall, conversation retention, and knowledge-page tools to MAIKO."
kind: "package-bundle"
---

# @deepseek-ai/dsh-hindsight-memory

English | [中文](README.zh.md)

## Summary

Add Hindsight's native per-workspace recall, conversation retention, and knowledge-page tools to MAIKO without replacing DSH's Agent or Session runtime.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Enable **Hindsight memory** from Plugins or open it through AI → Memory. The Bundle mounts `@vectorize-io/hindsight-coding-agents`' native DeepSeek Harness adapter. It does not install hook bridges, replace the Agent loop, or proxy DSH through a second chat runtime.

On a first-run installation with no `~/.hindsight/coding-agent.json` and no Hindsight endpoint, token, mode, or opt-out environment variable, MAIKO selects Hindsight's local-daemon mode for the current process. This choice writes no file. An existing config file or any explicit runtime choice remains authoritative and is neither read nor rewritten by this Bundle. Disable the Bundle to remove its lifecycle and tools from the profile.

Local-daemon mode needs `uvx`, a current Rust toolchain on macOS, and an extraction model. Hindsight can use a supported API-key provider or the installed Claude Code CLI. Cloud and self-hosted modes use Hindsight's own `~/.hindsight/coding-agent.json` and environment contract.

One DSH Web process can serve sessions from several directories. The upstream adapter resolves a separate memory bank per session workspace, skips subagents, recalls only for new human input, marks injected context as DSH `recall` content, and writes the completed exchange at the turn-stopping boundary. A fork retains only turns added after the fork. Its page tools let the Agent search, list, and read Hindsight's maintained knowledge pages.

For local read-only history, set `localRecall: { workspace: "/absolute/wiki", bank: "existing-bank" }` in trusted plugin configuration. Replace the example with the exact workspace root and an existing bank. This mode owns the plugin instance and serves top-level sessions at that root only. Invalid bindings and `HINDSIGHT_DISABLED=true` disable lookup. Omit `localRecall` for the native mode described above.

Read-only mode queries only `127.0.0.1:8888` for history questions with a specific topic. It searches work documents unless the request explicitly concerns personal life. Vague follow-ups stay in the conversation. The deadline is two seconds, with up to four results and 1,500 characters in total. Results require matching local Markdown titles and exclude relocated, obsolete and legacy policy records. Results enter the normal session log and model context. This mode mounts no native retention, reflection, seeding or page tools.

In the desktop profile, the current conversation model can flag a lasting request during its ordinary reply. A standalone preference such as “From now on, lead with the conclusion” can be saved verbatim. Check the reply footer for the result. If the proposed wording depends on context or interpretation, open **Memory → Suggested** to confirm or dismiss it before your next turn. Pending suggestions expire when the session unloads. Temporary instructions, quoted text and sensitive content are filtered. A missing or malformed decision leaves memory unchanged.

This adds prompt and output tokens to the same request. The plugin makes no extra generation request for automatic memory. Automatic project facts and confirmed suggestions stay local, including after edits and undo. Only manually added project experience enters Hindsight extraction.

The separate desktop profile plugin in `local-client/` supports explicit workspace changes. Send one request such as `记住偏好：先给结论` or `记住项目经验：样例项目每周五发布`, or open **Memory → Manage** on a reply. Edit or forget one item, undo the latest change under **Changes**, or exclude and restore a Wiki source. When a request matches several entries, choose one in the panel. Only an active top-level session with workspace write access can change memory.

Preferences use versioned edits to `_memory/_preferences.md` (8,192 bytes maximum). The local journal under `~/.maiko/recall/` separates workspace and bank, tracks revisions, and resumes pending sync. Manually added project experience takes effect locally before Hindsight finishes extracting facts. Corrections retire older plugin-owned facts. Forgetting excludes an item from future plugin recall and keeps reversible history, including earlier session content. It does not rewrite source documents or clear context already sent to a model. Search uses local topic matching and can rank multiple eligible revisions with Hindsight on history requests. Only matching excerpts enter the prompt. No full-vault synchronization or whole-turn retention runs here. Hindsight extraction may consume model tokens.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`configureHindsightBootstrap` checks the upstream config path and explicit runtime variables before setting `HINDSIGHT_SERVER_MODE=daemon`. The Bundle then calls the published native DSH `apply` entry directly. Hindsight owns session event listeners, workspace-to-bank resolution, daemon startup, recall deduplication, retention, and the `hindsight_*` tool suite.

This DSH version ignores the optional tool registration condition. The Bundle checks Hindsight’s own `hasMemory` for existing and new agents and hides inherited memory tools in excluded workspaces and subagents. The workbench CLI bridge offers search, list and read operations only. The native adapter still owns automatic recall and retention.

The published Hindsight 0.9.1 package omits a TypeScript declaration mapping for its `./dsh` export. This package carries a narrow declaration for that documented Cordis entry only; it does not mirror Hindsight's implementation types.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Hindsight coding-agent integration](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/coding-agents) — upstream runtime, configuration, and DSH adapter.
- [Agent](../../core/agent/README.md) — DSH session lifecycle consumed by the adapter.
- [Plugin Manager](../../boot/plugin-manager/README.md) — Bundle enablement and profile ownership.

<a id="model-experience"></a>
## Model Experience

### Recalled project memory

#### What the model sees

Before a new human turn, relevant recalled material can appear as a sourced `recall` message. In native mode, completed top-level exchanges are retained after the turn stops; subagent fragments are not retained separately.

#### Token effect

Recall text adds tokens to requests where memory is enabled. Relevant decisions can avoid repeated explanations and corrective turns, but this Bundle does not claim a fixed token saving and is not a KV cache.

#### KV Cache effect

The stable DSH prompt prefix remains unchanged. Recalled content is appended as turn-specific context and can differ between turns; a changed recall suffix does not rewrite earlier Session history.

### Hindsight knowledge-page tools

#### What the model sees

Enabled workspaces expose Hindsight's search, list, read, ingest, and initiative tools under their upstream `hindsight_*` names. Tool results enter the Session only when the model calls a tool.

#### Token effect

The tool names, descriptions, and schemas add a stable request cost while the Bundle is enabled for that workspace. Returned page content adds tokens only after a call.

#### KV Cache effect

The tool-definition prefix stays stable while the upstream tool roster and schemas do not change. Enabling, disabling, or upgrading the Bundle can change that roster and invalidate reuse from the changed tool definitions onward.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- AI and Plugins currently enable, disable, and open the Bundle, but do not edit Hindsight endpoint, bank, or retention settings in-app. Those settings remain in Hindsight's config contract.
- A local daemon is only operational after its platform prerequisites and an extraction model are available. Lifecycle failures stay fail-open for the DSH turn and are reported by Hindsight diagnostics.
- Hindsight is project memory, not cross-device synchronization by itself. Sharing a self-hosted service or its storage requires a separate deployment decision.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
