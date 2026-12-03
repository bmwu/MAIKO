import { describe, expect, it } from 'vitest'
import {
  shouldAutoExpandCurrentWorkspace, workspaceGroupExpanded,
} from '../src/client/workspace-disclosure.ts'

describe('Workspace project disclosure policy', () => {
  it('keeps a current project collapsed when the product default is collapsed', () => {
    expect(shouldAutoExpandCurrentWorkspace(false, 'session', 'project', {})).toBe(false)
    expect(workspaceGroupExpanded('project', {}, false, false)).toBe(false)
    expect(workspaceGroupExpanded('parent', {}, false, true)).toBe(false)
  })

  it('retains the upstream automatic current-project and ancestor expansion default', () => {
    expect(shouldAutoExpandCurrentWorkspace(true, 'session', 'project', {})).toBe(true)
    expect(workspaceGroupExpanded('parent', {}, true, true)).toBe(true)
    expect(workspaceGroupExpanded('leaf', {}, true, false)).toBe(false)
  })

  it('never invents an expansion without both the current Session and its project', () => {
    expect(shouldAutoExpandCurrentWorkspace(true, undefined, 'project', {})).toBe(false)
    expect(shouldAutoExpandCurrentWorkspace(true, 'session', undefined, {})).toBe(false)
  })

  it('lets every saved user choice override either product default', () => {
    expect(shouldAutoExpandCurrentWorkspace(true, 'session', 'project', { project: false })).toBe(false)
    expect(workspaceGroupExpanded('project', { project: true }, false, false)).toBe(true)
    expect(workspaceGroupExpanded('project', { project: false }, true, true)).toBe(false)
  })
})
