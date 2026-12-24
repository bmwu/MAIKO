/** A folder rule applies to future descendants. The nearest explicit rule wins. */
export type Rules = Record<string, boolean>
export interface Entry { path: string; folder: boolean }
const documents = ['工作', '生活', 'Templates', '模板', '_assets', '附件', 'assets', 'attachments']
const habits = ['AGENT.md', 'AGENTS.md', 'CLAUDE.md', 'MEMORY.md', 'SOUL.md', 'USER.md', 'TOOLS.md',
  '_memory', 'docs/constitution', '.claude/skills', '.agents/skills', '.dsh/skills', '.claude/memory', '.claude/MEMORY.md']

export function preset(withHabits = false): Rules {
  return Object.fromEntries((withHabits ? [...documents, ...habits] : documents).map(path => [path, true]))
}

export function includes(rules: Rules, path: string): boolean {
  while (path) {
    if (Object.hasOwn(rules, path)) return rules[path] === true
    path = path.substring(0, path.lastIndexOf('/'))
  }
  return false
}

export function partial(rules: Rules, path: string): boolean {
  return Object.keys(rules).some(p => p.startsWith(path + '/'))
}

export function toggle(rules: Rules, path: string, value: boolean): Rules {
  const next = Object.fromEntries(Object.entries(rules).filter(([p]) => p !== path && !p.startsWith(path + '/')))
  if (includes(next, path) !== value) next[path] = value
  return next
}
