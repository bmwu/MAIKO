# Agent Note: Knowledge tags derive from the selected Session workspace

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-tags.zh.md)

## Problem

MAIKO's Knowledge destination had the requested file tree and multi-tab Markdown editor, but no knowledge organization beyond paths. The requested Tags view must describe the whole selected workspace, not only documents already opened in the browser. Treating a client-side list as an index would be slow, incomplete, and easy to desynchronize from the Session whose files the user is editing.

Hylo source establishes the useful behavior rather than only its visible tab: tags come from YAML frontmatter and Obsidian-style inline `#tags`; they are normalized, deduplicated per note, and derived from the vault's files. Hylo persists that metadata in SQLite and maintains it through its storage watcher. DSH already owns Session-to-workspace authorization and file access, but its search Remote matches names and paths only and cannot answer content-tag queries.

## Decision

The Knowledge package now has a Host half. Its authenticated `api/knowledge.catalog` route resolves the requested Session through `workspaceFiles.scopeOf` and performs one bounded scan under that workspace. The scanner admits Markdown files only, skips hidden, dependency, build and coverage directories, and never follows non-file/non-directory entries. It limits the scan to 20,000 entries, 5,000 Markdown files, 2 MiB per file and 64 MiB of admitted content. Any directory, size, decoding or read omission marks the result incomplete and increments the visible skipped-file count.

Tag extraction follows the Hylo-observed contract without importing its runtime: YAML `tags` accepts arrays and comma- or whitespace-separated scalars; inline tags accept Unicode letters, numbers and marks plus `_`, `-` and `/`; normalization removes leading hashes, folds spaces to hyphens, applies NFC and lowercases. Code blocks, inline code, HTML markup, wiki links, escaped hashes, pure numeric tags, leading slashes, doubled slashes and trailing slashes do not add invalid tags. Each normalized tag is counted once per document.

The Knowledge sidebar now uses one visual switch for Files and Tags. The first Tags visit requests the Host snapshot; switching views retains it, changing Session drops it, and Refresh tags requests a new snapshot. Selecting a tag lists its paths and selecting a path calls the existing document controller, so the document opens in the same default-edit, guarded multi-tab surface rather than a parallel viewer.

## Source confirmation

- Hylo's `internal/util/tags.go` and `frontmatter.go` define frontmatter plus inline tag extraction, normalization, invalid slash handling and per-note deduplication.
- Hylo's `internal/storage/note.go`, tag handlers and home tag section show that the visible tag view is backed by derived vault metadata, not by open editor tabs.
- DSH's `workspaceFiles.search` contract lists names and paths only. `workspaceFiles.scopeOf` remains the authority for resolving the selected Session's workspace.
- DSH Connection fetch routes already provide the authenticated Host-to-browser pattern used by Deliverables; Knowledge uses the same ownership boundary.

## Alternatives considered

**Index only open tabs in the browser.** This is fast but semantically false: unopened documents disappear from the tag count and the result changes with UI history rather than workspace content.

**Walk and read the entire tree through browser Remotes.** It can eventually find the same content, but requires one or more network calls per directory and file, moves parsing cost into the UI, and duplicates Host containment and resource limits.

**Embed Hylo's SQLite database and watcher immediately.** This best matches very large, continuously changing vaults, but introduces a new persistent format, migrations, lifecycle recovery and two-computer synchronization decisions. The bounded on-demand catalog establishes the product behavior and wire contract first; persistent incremental indexing remains explicit deferred work rather than an implied cache.

**Use filename search for `#` or `tags`.** DSH's existing search does not inspect file content, so this cannot answer the requested question.

## Verification

Host tests run against the real DSH local filesystem and cover frontmatter, Unicode and inline grammar, Markdown exclusion ranges, generated and hidden directory exclusions, deterministic ordering, entry/file/byte budgets, missing sizes, read and directory failures, cancellation, Session resolution, authenticated route registration and failure redaction. Wire tests reject malformed snapshots. Sidebar tests cover first load, cached view switching, incomplete-scan notice, tag drilldown, current-document highlighting, opening a document, explicit refresh, HTTP failure, invalid payload, transport failure, retry, empty state and late settlement after unmount.

The affected Host scanner, wire contract, Host registration and sidebar source reach 100% statements, branches, functions and lines. The existing Knowledge controller, panel, real Loader composition, typecheck and documentation gates remain part of the verification set. Full assembled browser replay remains blocked by B-002.

## Consequences

Tags now describe the selected Session workspace and route documents back into the existing editor, so Files and Tags are two views over one source of truth. A successful snapshot is intentionally retained until explicit refresh or Session change. External edits are therefore not reflected continuously, and every refresh rescans within the stated limits. A future persistent watcher-backed index can replace the derivation behind the same route without changing sidebar behavior.
