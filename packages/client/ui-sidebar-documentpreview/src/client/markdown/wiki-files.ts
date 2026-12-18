/** File-system operations remain on the session-scoped workspaceFiles Remote. */
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionFile } from '../rpc.ts'
import { wikiName, wikiPath, wikiStem } from './wiki.ts'

type Files = Pick<ClientRemote['workspaceFiles'], 'search' | 'stat' | 'list' | 'createText' | 'readBytes'>

/** Session-scoped operations available to the Wiki link UI. */
export interface WikiFiles {
  find(file: SessionFile, query: string, signal: AbortSignal): Promise<{ paths: string[]; partial: boolean }>
  resolve(file: SessionFile, target: string, signal: AbortSignal): Promise<{ paths: string[]; partial: boolean; path: string }>
  open(file: SessionFile, path: string, create: boolean, signal: AbortSignal): Promise<string>
  read(file: SessionFile, path: string, signal: AbortSignal): Promise<string>
}

/**
 * Bind the document operations without exposing the Remote to React.
 * @param files - Authorized workspace file operations.
 * @returns A session-scoped adapter for resolving and opening notes.
 */
export function wikiFiles(files: Files): WikiFiles {
  async function find(file: SessionFile, query: string, signal: AbortSignal) {
    const result = await files.search(file.sessionId, {
      query: query.trim() || '.md', excludedPaths: ['node_modules'], includeHidden: false, respectGitignore: false,
    }, signal)
    if (!result.ok) throw result.error
    const paths = result.value.matches.filter(m => m.type === 'file' && /\.(md|markdown)$/i.test(m.path)).map(m => m.path)
    return { paths, partial: result.value.incomplete || result.value.truncated }
  }
  return {
    find,
    async resolve(file: SessionFile, target: string, signal: AbortSignal) {
      let folder = ''
      if (/^\.\.?\//.test(target)) {
        const origin = file.path.replaceAll('\\', '/')
        const parent = origin.slice(0, origin.lastIndexOf('/') + 1)
        if (parent) {
          const listing = await files.list(file.sessionId, parent, signal)
          if (!listing.ok) throw listing.error
          folder = listing.value.path
        }
      }
      const path = wikiPath(target, folder)
      if (!path) throw new Error('Invalid Markdown path')
      if (target.includes('/')) {
        const result = await files.stat(file.sessionId, path, signal)
        if (result.ok) return { paths: [result.value.absolutePath], partial: false, path }
        if (result.error.code !== 'workspace-file/not-found') throw result.error
        return { paths: [], partial: false, path }
      }
      const name = wikiStem(target)
      const result = await find(file, target, signal)
      const paths = result.paths.filter(p => wikiName(p).toLowerCase() === name.toLowerCase()
        && (name === target || p.toLowerCase().endsWith('/' + target.toLowerCase()) || p.toLowerCase() === target.toLowerCase()))
      return { paths, partial: result.partial, path }
    },
    async open(file: SessionFile, path: string, create: boolean, signal: AbortSignal) {
      const result = create
        ? await files.createText(file.sessionId, path, { text: '' }, signal)
        : await files.stat(file.sessionId, path, signal)
      if (!result.ok) throw result.error
      return result.value.absolutePath
    },
    async read(file: SessionFile, path: string, signal: AbortSignal) {
      const result = await files.readBytes(file.sessionId, path, {}, signal)
      if (!result.ok) throw result.error
      if (!result.value.eof || result.value.offset !== 0) throw new Error('Incomplete Markdown file')
      return new TextDecoder('utf-8', { fatal: true }).decode(result.value.data)
    },
  }
}
