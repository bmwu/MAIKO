/** Product-configurable defaults for Workspace disclosure without overriding saved user choices. */

/**
 * Whether the browser should record an automatic expansion for the current Session's Workspace.
 * @param defaultExpanded Product default for unconfigured Workspace rows.
 * @param current Current main Session identity, when Workbench owns the main panel.
 * @param currentGroup Workspace group that owns the current Session.
 * @param groupExpansion Persisted explicit disclosure choices.
 * @returns Whether to persist one automatic expansion.
 */
export function shouldAutoExpandCurrentWorkspace(
  defaultExpanded: boolean,
  current: string | undefined,
  currentGroup: string | undefined,
  groupExpansion: Readonly<Record<string, boolean>>,
): currentGroup is string {
  return defaultExpanded && current !== undefined && currentGroup !== undefined
    && !Object.hasOwn(groupExpansion, currentGroup)
}

/**
 * Resolve one Workspace disclosure from saved state, then the product default for tree ancestors.
 * @param key Workspace identity.
 * @param groupExpansion Persisted explicit disclosure choices.
 * @param defaultExpanded Product default for unconfigured rows.
 * @param ancestor Whether the Workspace owns another registered Workspace.
 * @returns Whether the Workspace's children are visible.
 */
export function workspaceGroupExpanded(
  key: string,
  groupExpansion: Readonly<Record<string, boolean>>,
  defaultExpanded: boolean,
  ancestor: boolean,
): boolean {
  return groupExpansion[key] ?? (defaultExpanded && ancestor)
}
