/** A folder rule applies to future descendants. The nearest explicit rule wins. */
export type Rules = Record<string, boolean>
/** One selectable workspace file or directory. */
export interface Entry { path: string; folder: boolean }
const documents = ['工作', '生活', 'Templates', '模板', '_assets', '附件', 'assets', 'attachments']
const habits = ['AGENT.md', 'AGENTS.md', 'CLAUDE.md', 'MEMORY.md', 'SOUL.md', 'USER.md', 'TOOLS.md',
  '_memory', 'docs/constitution', '.claude/skills', '.agents/skills', '.dsh/skills', '.claude/memory', '.claude/MEMORY.md']

/**
 * Build a fresh selection for one device.
 * @param withHabits Include project instructions, preferences and Skills.
 * @returns The default folder and file rules.
 */
export function preset(withHabits = false): Rules {
  return Object.fromEntries((withHabits ? [...documents, ...habits] : documents).map(path => [path, true]))
}

/**
 * Resolve the most specific matching rule.
 * @param rules Local selection.
 * @param path Relative item path.
 * @returns Whether this item participates in sync.
 */
export function includes(rules: Rules, path: string): boolean {
  while (path) {
    if (Object.hasOwn(rules, path)) return rules[path] === true
    path = path.substring(0, path.lastIndexOf('/'))
  }
  return false
}

/**
 * Check for a selection exception below a directory.
 * @param rules Local selection.
 * @param path Relative directory.
 * @returns Whether to display a mixed checkbox.
 */
export function partial(rules: Rules, path: string): boolean {
  return Object.keys(rules).some(p => p.startsWith(path + '/'))
}

/**
 * Replace a subtree selection and remove redundant exceptions.
 * @param rules Current selection.
 * @param path Selected file or folder.
 * @param value New checkbox state.
 * @returns Updated rules without mutating the original.
 */
export function toggle(rules: Rules, path: string, value: boolean): Rules {
  const next = Object.fromEntries(Object.entries(rules).filter(([p]) => p !== path && !p.startsWith(path + '/')))
  if (includes(next, path) !== value) next[path] = value
  return next
}
