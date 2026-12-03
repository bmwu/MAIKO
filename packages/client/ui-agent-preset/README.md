---
description: "Manage Agent presets, inspect the selected conversation's Skills and runtime route, route Hindsight memory, and enter native Claude Code and Codex CLI providers."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-agent-preset

English | [中文](README.zh.md)

## Summary

Manage Agent presets, inspect the selected conversation's real Skill catalog and runtime route, route Hindsight memory, and enter MAIKO's native Claude Code and Codex CLI providers from one source-backed AI destination. Preset authoring is guided to Creator mode.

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

MAIKO's global **AI** sidebar destination renders this package's canonical `agent-presets` settings section. It is not a copied page or a second state owner: both surfaces use the same roster controller, Host Remote namespaces, default-setting write, read-only composition viewer, and Creator entry. Closing a Creator flow from the AI destination returns to the Workbench through the shared layout service.

The same page lists **Claude Code** and **Codex** as AI CLI providers. Each management action opens that provider's real Plugin Manager detail: installation, enablement, restart requirements, package-local CLI payload, native authentication, permission mode, and failures remain owned by the existing official Bundle. If the Plugin Manager navigation service has not mounted yet, the action opens the Plugins panel instead of inventing local state. Enabling a provider adds its one-shot delegation tool to Agents; the AI page does not start a process or authenticate an account by itself.

The **Memory** section exposes the optional [Hindsight memory Bundle](../../extensions/hindsight-memory/README.md). Its action opens the real Plugin Manager detail, so enablement, disablement, runtime errors, and package ownership stay in one place. Once enabled, Hindsight's native DSH adapter owns per-workspace recall, completed-turn retention, and knowledge-page tools; this page owns no memory state and does not label memory as a cache.

The **Skills** section reads `skills/list` for the conversation retained by the main view. This is the same Session- and preset-scoped catalog that backs the `/` menu, including Skills available only through explicit user invocation. Search matches name, description, and extra routing guidance without loading Skill bodies. A Skill whose provider exposes an absolute `SKILL.md` path offers **Open source**, which sends the canonical Session file address to the existing right Sidebar; entries without a path remain visible and invocable but have no invented file action. Switching conversations reloads the catalog. A preset change, Plugin Manager operation, or connection reset invalidates it, and a failed read stays visible with an explicit retry.

The **Runtime** section resolves the same per-Session `ModelDirectory` used by the conversation's `/model` popup and composer seat. It shows the saved provider/model route, current routability, retained reasoning level, the number of providers and models advertised by the connected Host, and any provider-local catalog failures. A saved route that disappeared from the current catalog remains visible as unavailable instead of being silently replaced. The section is read-only and returns to the selected conversation for model changes; it does not copy Multica's daemon registry or invent machine health for DSH's local plugin Host.

The section heading and introduction form one group above the rosters; built-in and custom rosters retain a larger separation than their internal card spacing.

Settings shows the built-in and custom card groups with default highlighting and card-body selection; a group without presets is omitted, except the custom group, which keeps its Creator entry on screen. Coarse-pointer devices show complete card descriptions; other devices clamp descriptions to four lines with the full text available on hover. Every card offers “View configuration”, which opens the preset's declared plugin list as read-only YAML in the Loader's own dialect (`!!js` conditions included); a failed preset stays readable because its diagnostic points into that YAML. Escape closes only the viewer and returns focus to its card; leaving Settings clears the viewer, and a late read does not reopen it. The page edits nothing: the Creator entry starts a Creator-mode task that authors or overrides a preset as a bundle, offered while the `cordis` preset is on the roster and a conversation flow exists.

With Coding Tools off in General Settings, the new-session picker and Settings roster offer Standard, Creator, and custom presets; turning them on also offers PTC and Minimal. Default selection and the Creator entry remain available in both states. Choosing a healthy default also synchronizes the blank session on the current new-task surface. Creator starts a new task using the `cordis` preset.

Turning Coding Tools off clears all unapplied choices through the existing Developer tools subscription. Once the off value is accepted, every authenticated browser resets a saved built-in PTC or Minimal default to Standard. Saved Standard, Creator, and custom defaults (including named PTC or Minimal overrides) stay unchanged. The user can select an available preset again after turning Coding Tools off. Existing sessions keep their selected mode; New Session uses the current default. An existing mode's label remains visible even when that mode is absent from the menu. Turning Coding Tools back on does not restore the old default or cleared choice. If Standard is missing or broken, the default remains unchanged and an error is shown.

Known shipped presets offer mode details and usage examples in a read-only dialog. Minimal's guide explains image reading, automatic history compaction, and the idle-session `/compact` command. Its tabs preserve each page's scroll position; closing returns focus to the opening action. Help does not change the new-task default. The default badge replaces the card's group badge, and the preset id appears beside the title. Guide copy and examples belong to this package.

**Let the agent create a plugin** in the Plugins page's **Add plugin** arrow menu enters the same Creator flow as Settings. It submits no message and preserves unsent drafts. While the roster loads or Creator is unavailable, the menu item is disabled with an explanation. Both entries show a Toast with the reason if the Host refuses the preset switch.

Entering Creator selects `cordis` for the receiving blank Session without changing the new-task default or Coding Tools setting. If no workspace or blank Session is bound yet, the choice waits for that binding. After the choice is applied, the Creator Session keeps its preset; a later newly created Session uses the configured default, such as Standard.

On Desktop, the optional [product analytics](../product-analytics/README.md) service receives `agent_preset_switch` when a direct mode-picker choice moves to a different built-in preset: an unbound choice counts once it is staged for the next Session, and a choice for the bound blank Session counts once the Host applies it. The event carries the source and target categories mapped from the preset id (`cordis` is `creator`; `ptc`, `minimal`, and `standard` keep their ids; any other id is `other`) and the Coding Tools setting known at the choice. Custom targets, refused choices, choices the Host settles on another preset, default changes and their blank-Session synchronization report nothing, and neither does a choice made while the source mode or Coding Tools setting is unknown. Custom preset ids and names are not collected.

Parallel preset descriptions start at the same distance below their headings. Shorter descriptions leave spare space below, keeping the card footers aligned without vertically centering the descriptions.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`agentPresets/list` supplies the roster and marks the current default, and `agentPresets/read` one declaration's YAML for the viewer; default changes write the `agent-preset-registry` settings namespace. The picker, blank-session synchronization and read-only session label use recorded preset identities. Connection resets and settings updates refresh the roster.

The AI Skill catalog calls the Host-owned `skills/list` Remote with the selected main-view Session id. It does not enumerate package files or infer preset membership in the browser. Provider paths are opened through `sidebarRight.openResource(fileAddressFor(...))`, the same file-address contract used by Skill references in chat. `agent-preset/selected`, `plugin-manager/changed`, and `connection/reset` advance a local invalidation revision; the mounted view cancels its previous Remote call before reading the current catalog again.

The Runtime summary calls `ctx.modelDirectories.directoryFor(sessionId).load()`. The existing directory combines the Host-generation `session/modelCatalog` result with the Session's durable `modelSelection` projection and owns route availability, retained effort names, provider-local failures, and reconnect invalidation. The AI page renders that result without selecting a model or maintaining a parallel catalog.

`CreatePluginMenuItem` contributes to `plugins.add.actions` using the shared roster store. Its selection calls the owner's `onDismiss()` before the same `startCreatorDraft` callback exposed to Settings as `creatorDraft`. That callback stages `cordis` through `AgentPresetSeatController`, except when the main blank Session lists a different preset (navigation then opens another blank and leaves that one unchanged), and opens the task through `uiWorkspace.startSession` with explicit draft preservation and `agentPreset: 'cordis'`, so the Host composes the reused blank or new Session under Creator; without a target Workspace, the staged choice applies when a Session binding becomes available. The choice is consumed once applied. Both Coding Tools states use the same picker and selection store, and `AgentPresetSeat` renders refusals through the shared `Toast` component.

`AgentPresetSeatController.select()` and `apply()` return the attempt's outcome: `applied` when the Host commits the staged preset, `staged` while no Session is current, `unchanged` when busy, without a stage, for a started or already matching Session, or when the Host settles on another preset, and `refused` with the bare Host reason. The chip's injected `select` reports `agent_preset_switch` from that outcome and returns only the refusal reason.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Scope](../../core/scope/README.md) — Registration isolation.
- [Agent](../../core/agent/README.md) — Session runtime.
- [Cordis](../../../docs/cordis-primer.md) — Plugin configuration and lifecycle.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the selected preset, Session-owned Agent Team mode, selected model route, and any enabled Hindsight memory Bundle. The owning plugins supply model-visible capabilities. Reading the Team, Runtime, or Skill summaries adds no model input; Team mode, model selection, and a later `/name` invocation continue through their existing Session paths.

#### KV Cache effect

Preset selection changes affect only later tasks. Enabling or disabling Hindsight changes the lifecycle and tool roster for sessions in that Profile; Hindsight's recalled suffix can vary by turn.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Web creates and edits no preset: the configuration viewer is read-only, and a bundle installed through Creator mode declares a new preset or overrides a shipped one by row id, replacing its complete child list.
- The AI destination manages Agent presets, displays the selected conversation's read-only Skill catalog, Agent Team projection, and model runtime route, and routes Hindsight, Claude Code, and Codex to their real Bundle details. It does not install or edit Skills, select models, or manage remote runtime machines. Agent Team enablement, model selection, members, and the shared task board remain the existing Session-scoped surfaces; the AI overview returns to that conversation instead of creating a second control path.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
