# MAIKO deferred blockers

This file records issues deliberately skipped so they do not block the next independently testable feature.

## B-001 — Windows uninstaller does not protect `MAIKO_HOME`

- Observed: `apps/desktop/installer/uninstall.nsh` still reads `DSH_HOME`, and `apps/desktop/installer/uninstall-data.h` still defaults the protected home to `~/.dsh`.
- Impact: the default `~/.maiko` home is outside Electron `userData` and is not selected for deletion, but a custom `MAIKO_HOME` nested under a removal target is not explicitly protected.
- Why deferred: the protection contract is implemented and verified by Windows-native installer fixtures; changing it without a Windows run would weaken the evidence for a destructive path.
- Acceptance: read `MAIKO_HOME`, default to `~/.maiko`, retain an explicit legacy fallback only if migration requires it, and pass the interactive, silent, update, path-overlap, and native remover suites on Windows x64.

## B-002 — Local runtime cannot build the flock Node-API addon

- Observed: the bundled Node 24.22.3 runtime has no headers at `dependencies/node/include/node`.
- Impact: the full Desktop unit inventory reaches 15 macOS notarization-proxy tests that lazily build the flock addon and fails before those scenarios execute. The root build graph also requires this addon before the client and Web build, so an assembled `DSH_SNAPSHOT=replay pnpm run test:web` cannot start on this machine. The product-identity, startup, path, publishing, focused UI suites, and full `test:gui` inventory do not require this addon.
- Why deferred: this is a local toolchain provisioning issue, not a product-code failure.
- Acceptance: provide matching Node-API headers (or a prebuilt addon), then rerun `pnpm exec vitest run apps/desktop/tests` and `DSH_SNAPSHOT=replay pnpm run test:web` with the supported Node runtime.

## B-003 — MAIKO brand artwork is not yet defined

- Observed: the desktop and installer still use the upstream whale artwork under `apps/desktop/resources` and `apps/desktop/installer/assets`.
- Impact: application names, protocol, storage, locale copy, and artifact names are MAIKO-owned, but the visual mark remains upstream artwork.
- Why deferred: no approved MAIKO logo or icon source is available in the repository.
- Acceptance: add the approved source asset, generate macOS/Windows/tray/installer variants, and pass packaging plus visual inspection at supported scales.

## B-004 — Local Rust toolchain cannot start Hindsight's macOS daemon

- Observed: `/opt/homebrew/bin/cargo --version` exits 134 because the Homebrew Rust 1.76 binary still links `libgit2.1.7.dylib`, while the installed libgit2 is 1.9.2 and no longer provides that library.
- Impact: the Hindsight Bundle, bootstrap selection, native DSH tool registration, and Loader composition can be verified, but this machine cannot complete a cold local-daemon start. Cloud or an already-running self-hosted endpoint is unaffected.
- Why deferred: repairing Homebrew/Rust is a machine-level toolchain change outside this repository. The integration remains independently testable and fail-open.
- Acceptance: install a current working Rust toolchain (`rustup default stable && rustup update` is Hindsight's documented path), verify `cargo --version`, then enable Hindsight memory and prove `/health`, recall injection, and completed-turn retention in a real MAIKO Session.

## B-005 — Personal WeChat has no inbound IM adapter

- Observed: DSH's IM bundle contains the Feishu/Lark long-connection adapter and a disabled QQ adapter. The existing WeCom package is an account/CLI skill, not an adapter that admits inbound WeChat or WeCom messages into `@deepseek-ai/dsh-im`.
- Impact: the Workbench Chat project can show real Feishu-hosted Sessions, but no source-backed path currently turns personal WeChat messages into those Sessions. MAIKO must not label the Feishu path as WeChat support.
- Why deferred: an inbound adapter requires a separately chosen and authorized platform integration, credentials, event contract, and privacy boundary; inventing one inside the Workbench UI would bypass the IM Host's admission and durability rules.
- Acceptance: select an authorized WeChat or WeCom event source, implement it as an IM-core adapter, prove admission and idempotent delivery through the IM Host, then add an end-to-end test from platform event to the Workbench Session and outbound reply.

## B-006 — Existing IM recovery fixture does not start its persisted turn

- Observed: `packages/experimental/im-bundle/tests/loader-composition.spec.ts` passes eight scenarios, but `holds pending commands and persisted deliveries until the real bundle rows and IM tools have settled` observes zero model requests instead of one. The same failure remains when the new `im-workbench` row is disabled and when the new catalog-change emission is temporarily removed; an earlier direct IM suite run also failed its persisted-recovery request count.
- Impact: the new Workbench projection, client Loader composition, privacy stream, IM catalog signal and bundle row tests are green, but the full pre-existing IM bundle suite cannot provide a green recovery-chain aggregate on this checkout.
- Why deferred: this is an independent persisted-delivery recovery defect or fixture drift, not a reason to bypass, weaken or hand-complete the state machine while shipping the separately covered Workbench projection.
- Acceptance: trace the seeded delivery through `ImSessionHost.start` / `release` / `recover`, the Agent preset mount and model adapter selection; repair the owning cause, then prove the recovered turn runs only after IM tools and session commands have settled.

## B-007 — Repository-wide lint finds pre-existing Agent preset assertions

- Observed: `pnpm run lint` reports nine `typescript(no-unnecessary-type-assertion)` findings in `packages/client/ui-agent-preset/tests/agent-preset-panel.client.spec.tsx`; that file is unchanged by the current Knowledge features. Focused type-aware lint over every changed TypeScript and TSX source/test file passes.
- Impact: the current Knowledge features have green focused lint, typecheck, package coverage and the complete GUI inventory, but the repository-wide lint aggregate is not green on this checkout.
- Why deferred: removing assertions in an unrelated Agent preset test would mix an independent cleanup into the feature commit and violate the task-scoped commit boundary.
- Acceptance: remove only the redundant assertions, run the focused Agent preset suite, then rerun `pnpm run lint` and confirm the repository-wide aggregate passes.

## B-008 — Client domain graph has an unbaselined repository backlog

- Observed: `pnpm run verify-client-domain-graph` reports 139 cross-domain import violations in existing Client packages such as `ui-primitives`, `ui-dockkit`, `ui-sidebar-browser`, and `ui-sidebar-documentpreview`. None of the reported paths belongs to the Knowledge move, Workspace files, or reusable file-tree changes.
- Impact: package dependency policy and Client package-mode checks pass, and focused type-aware lint covers every changed TypeScript and TSX file, but this optional repository-wide topology check is not green on the current upstream checkout.
- Why deferred: repairing 139 unrelated package boundaries would mix a repository architecture migration into one independently verifiable Knowledge feature and would require separate ownership decisions for each domain contract.
- Acceptance: establish an accepted baseline or migrate every reported import behind its owning package contract, then rerun `pnpm run verify-client-domain-graph` with zero unclassified violations.
