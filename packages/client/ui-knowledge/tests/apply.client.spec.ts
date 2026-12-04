/** Plugin registration, one shared controller face and HMR-safe cleanup. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { apply, inject } from '../src/client/index.ts'
import { KnowledgeContext } from '../src/client/KnowledgeContext.tsx'
import { KnowledgeIcon } from '../src/client/KnowledgeIcon.tsx'
import { KnowledgePanel } from '../src/client/KnowledgePanel.tsx'
import { en, ja, zh, es, fr, de, ru, pt } from '../src/client/locales.ts'

it('registers the icon, Session tree and main editor over one controller and removes all contributions', async () => {
  const ctx = new Context()
  const registered: Array<{ options: Record<string, unknown>; component: unknown }> = []
  const dictionaries = new Map<string, unknown>()
  const slots = {
    inject: vi.fn((_name: string, register: () => () => void) => register()),
    register: vi.fn((options: Record<string, unknown>, component: unknown) => {
      const entry = { options, component }; registered.push(entry)
      return () => { registered.splice(registered.indexOf(entry), 1) }
    }),
  }
  const locale = {
    bind: vi.fn(() => (key: string) => key),
    register: vi.fn((name: string, dictionariesByLocale: unknown) => {
      dictionaries.set(name, dictionariesByLocale); return () => { dictionaries.delete(name) }
    }),
  }
  const workspaceFiles = {
    createText: vi.fn(), createUntitledText: vi.fn(), deleteText: vi.fn(), moveText: vi.fn(), readBytes: vi.fn(),
    renameText: vi.fn(), writeText: vi.fn(), list: vi.fn(), changes: vi.fn(),
  }
  ctx.provide('slots', slots as never)
  ctx.provide('locale', locale as never)
  ctx.provide('remote', { workspaceFiles } as never)
  ctx.provide('remote.workspaceFiles', workspaceFiles as never)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()

  expect(registered.map(row => [row.options.name, row.options.key ?? row.options.id, row.component])).toEqual([
    ['main', 'knowledge', KnowledgePanel], ['sidebar.panellist', 'knowledge', KnowledgeIcon],
    ['sidebar.panel.context', 'knowledge', KnowledgeContext],
  ])
  expect(dictionaries.get('knowledge')).toEqual({ zh, en, ja, es, fr, de, ru, pt })
  const main = registered[0]!.options.inject as () => {
    hooks: object
    open: unknown
    restore: unknown
    newDraft: unknown
    create: unknown
    move: unknown
  }
  const tree = registered[2]!.options.inject as () => {
    hooks: object
    open: unknown
    restore: unknown
    newDraft: unknown
    create: unknown
    move: unknown
    files: unknown
    watch: unknown
  }
  expect(tree().hooks).toBe(main().hooks)
  expect(tree().open).toBe(main().open)
  expect(tree().restore).toBe(main().restore)
  expect(tree().newDraft).toBe(main().newDraft)
  expect(tree().create).toBe(main().create)
  expect(tree().move).toBe(main().move)
  expect(tree().files).toBe(workspaceFiles)
  expect(tree().watch).toEqual(expect.any(Function))
  const label = registered[1]!.options.label as () => string
  expect(label()).toBe('panel')
  expect(renderToStaticMarkup(KnowledgeIcon({ size: 18 } as never))).toContain('dsw-icon-data-outline-regular')
  await fiber.dispose()
  expect(registered).toEqual([])
  expect(dictionaries.size).toBe(0)
})
