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
