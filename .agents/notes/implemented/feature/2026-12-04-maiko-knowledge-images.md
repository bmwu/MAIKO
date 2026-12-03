# Agent Note: Knowledge images mirror Hylo's gallery over the Session workspace

Status: implemented

English | [中文](2026-12-04-maiko-knowledge-images.zh.md)

## Problem

MAIKO's Knowledge destination exposed files and derived tags, but the requested image organization was still missing. A document preview could render an image already named in Markdown, yet users could not browse the workspace's image collection, inspect one independently, or move from an image back to the documents that use it.

Hylo source shows that its Images surface is a derived vault catalog rather than a decorative file filter. It scans recognized image files, stores metadata, extracts Markdown and Obsidian image embeds into `note_assets`, shows thumbnails and a lightbox, and resolves linked notes. DSH already has authenticated Host routes, Session workspace resolution, a filesystem seam, and an immutable versioned-file pattern, but it does not have Hylo's image database or a guarded binary create/delete API for this package.

## Decision

The existing Session-scoped Knowledge catalog now returns real image files together with tags. It recognizes JPEG, PNG, GIF, WebP, AVIF, and SVG; skips hidden, dependency, build, and coverage directories; admits at most 2,000 images; and omits files already known to exceed the 10 MiB serving cap. Every omission marks the catalog incomplete and increments a separate visible image count.

While the bounded scanner already reads Markdown for tags, it also extracts standard Markdown image targets and Obsidian `![[image]]` embeds. It removes frontmatter and fenced code, excludes remote and non-image targets, deduplicates references per document, and associates them by basename, matching Hylo's vault-wide image-link semantics. Duplicate image basenames therefore intentionally receive the same linked-document list.

An authenticated `api/knowledge.image` Host route resolves the requested Session again, admits only a normalized relative image path with a recognized extension, checks regular-file kind and byte size, and redirects an unversioned or stale request to the current immutable filesystem version. Responses include `nosniff`, a restrictive CSP, private caching, a fixed image content type, and bounded GET/HEAD behavior. Failures expose only stable public messages.

The sidebar's unified switch now has Files, Tags, and Images. Images renders a two-column lazy thumbnail grid. Selecting a card opens a document-body portal lightbox with the image, path, size, and linked documents; Escape, the close button, or the backdrop closes it. Selecting a linked document uses the existing Knowledge controller, so it opens in the same guarded multi-tab Markdown editor. The successful catalog remains cached across view switches and has an explicit Refresh images action.

## Source confirmation

- Hylo's `internal/storage/image.go` defines recognized formats, bounded uploads, vault scanning, image metadata, Markdown/wiki image parsing, and basename-based linked-note lookup.
- Hylo's `internal/plugins/assets/plugin.go` maintains body-image links, while `internal/server/view/images.go` and `home_images_section.html` build the thumbnail grid, link count, metadata, pagination, and lightbox inputs.
- Hylo's `internal/server/handler/vault_image.go` confirms the serving headers, supported types, upload limit, path checks, and delete boundary.
- DSH's `packages/api/session-controller/src/media-references.ts` provides the authenticated, bounded, version-redirected file-serving pattern. `workspaceFiles.scopeOf` remains the authority for mapping a Session to its workspace.
- DSH Workspace files currently exposes guarded text replacement and bounded binary reads, but not the guarded binary creation and deletion contract needed to reproduce Hylo upload or bulk delete safely.

## Alternatives considered

**Filter images only in the browser file tree.** This would list paths but would not provide bounded thumbnails, a lightbox, linked documents, or one catalog shared with tags. It also makes the result depend on which directories the user expanded.

**Return image bytes inside the catalog JSON.** This makes a single response grow with the entire gallery, defeats lazy loading and immutable browser caching, and risks buffering many 10 MiB files at once.

**Reuse `/api/file` with absolute paths emitted to the browser.** That route is safe for authenticated file references, but emitting Host absolute workspace paths weakens the Session-scoped wire contract and makes the catalog depend on one backend's path spelling. The dedicated route keeps the browser address relative to the selected Session.

**Implement upload and delete by calling the raw filesystem service.** That would bypass DSH's current Workspace mutation contract, approval behavior, version guards, and change reporting. The gallery is explicitly read-only until a guarded binary mutation/delete seam exists.

**Embed Hylo's SQLite image tables and watcher immediately.** This would add a second persistent store, migrations, watcher lifecycle, and synchronization questions before the product behavior is proven. The on-demand wire contract can later be backed by a persistent index without changing the UI.

## Verification

Host tests use the real DSH local filesystem and cover image discovery, hidden/generated exclusions, format and size limits, duplicate basenames, Markdown and wiki embeds, frontmatter/fenced/remote exclusions, deterministic paths, Session resolution, authenticated route registration and disposal, GET/HEAD version redirects, content types, security headers, byte caps, missing and non-file targets, filesystem error mapping, cancellation, and failure redaction. Wire tests reject malformed image metadata. Sidebar tests cover image counts, every size presentation branch, thumbnail URLs, incomplete notices, the lightbox, close button, backdrop, Escape, non-Escape keys, empty linked documents, linked-document opening, explicit refresh, caching, and empty state.

The seven Knowledge test files contain 32 passing tests. The Knowledge package source reaches 100% statements, branches, functions, and lines. All five typecheck gates, the focused type-aware lint, the package bundle and dependency boundary, all 43 documentation gates, and the full Client/Host GUI inventory of 15,210 passing tests are green. Repository-wide lint remains blocked by unrelated pre-existing Agent preset assertions recorded as B-007, and full assembled browser replay remains blocked by B-002.

## Consequences

Files, Tags, and Images now describe the same selected Session workspace. Image bytes are lazy and version-cacheable, while link derivation reuses the bounded Markdown scan instead of adding one request per document. The gallery is intentionally read-only and snapshot-based: external changes appear after explicit refresh or Session change, and upload/delete plus persistent watcher-backed indexing remain visible deferred work.
