/**
 * Sidebar shell: a persistent icon rail beside the selected panel's context.
 * Collapse is a slide plus crossfade:
 * content freezes at its expanded width (inline style) and fades out in place
 * while the sliding column (AppFrame grid tracks) clips it — nothing reflows
 * mid-slide. At settle the wide-only content unmounts and the upper
 * controls enter the 56px rail from the same horizontal offset (one icon each,
 * same top-down order) on one fade that ends with the slide. The bottom-pinned
 * settings control only fades. The workspace/session browsing region between
 * global panel rows and the foot is the `sidebar.workspaces` registrant's,
 * and the foot holds `sidebar.settings` plus `sidebar.footer.action`; the shell
 * hands them the wide flag (plus an expand request callback for the browser).
 * Through the browser's hookContext, the shell also hands it the scroller hook
 * that continues wheel scrolling over the sidebar viewport into its list.
 *
 * The column also owns whether the scroll regions nested in it draw a
 * scrollbar at all: the shell tracks the pointer and rebinds ui-theme's
 * scrollbar indirection away while it is elsewhere, so a list the user is not
 * pointing at carries no bar.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import clsx from 'clsx'
import {
  FishLogo, IconAppsAddOutlineRegular, IconLayersOutlineRegular, IconNewChatOutlineMedium, IconNewChatOutlineRegular,
  IconPanelLeftOutlineRegular, focusWithoutRing, isBehindModal, isDarwinDesktop, Menu, ShortcutKeys,
  Tooltip, useModalLayer,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  SidebarPanelActionsOwnerProps, SidebarPanelMetadata, SidebarRootComponentProps, SidebarRootInjected, SidebarSectionHookContext,
} from './contract/slots.ts'
import { FIXED_PANEL_ID } from './panel-pins.ts'
import { createScrollHandoff } from './scroll-handoff.ts'
import css from './SidebarRoot.module.css'

/** Wide-content unmount delay; matches the 150ms wide-content fade-out. */
const COLLAPSE_SETTLE_MS = 150

type PanelRowProps =
  Pick<SidebarPanelMetadata, 'id' | 'label'>
  & Pick<PropsRuntime<'sidebar'>, 'usePanelInfo'>
  & Pick<InjectFace<SidebarRootInjected>, 'selectPanel' | 'trackEntryClick'>
  & PropsRenderFactories

/** Analytics category of an official panel; other panels are never reported. */
function officialEntry(id: string): 'plugin' | 'cron' | undefined {
  if (id === 'plugins') return 'plugin'
  return id === 'schedules' ? 'cron' : undefined
}

/** Each panel row subscribes only to its own selection state. */
function PanelRow({
  id, label, usePanelInfo, selectPanel, trackEntryClick, renderFactorySlot,
}: PanelRowProps) {
  const active = usePanelInfo(info => info.activePanelId === id)
  const trailing = useId()
  return (
    <div className={clsx(css.panelEntry, active && css.panelEntryActive)}>
      <Tooltip label={label} delayMs={500}>
        <button
          type="button"
          className={css.panelRow}
          aria-label={label}
          aria-describedby={trailing}
          aria-current={active ? 'page' : undefined}
          onClick={() => {
            const entry = officialEntry(id)
            if (entry !== undefined) trackEntryClick({ menu_name: entry, position: 'sidebar' })
            selectPanel(id)
          }}
        >
          <span className={css.panelGlyph} aria-hidden="true">
            {renderFactorySlot('sidebar.panel.icon', { id, size: 18, active })}
          </span>
          <span id={trailing} className={css.panelTrailing}>
            {renderFactorySlot('sidebar.panel.trailing', { id, wide: false, active })}
          </span>
        </button>
      </Tooltip>
    </div>
  )
}

type WorkbenchRowProps =
  Pick<PropsRuntime<'sidebar'>, 'usePanelInfo'>
  & Pick<InjectFace<SidebarRootInjected>, 'selectPanel'>
  & { readonly label: string }

/** The Conversation and project browser are a first-class destination, not an unnamed absence of a global panel. */
function WorkbenchRow({ label, usePanelInfo, selectPanel }: WorkbenchRowProps) {
  const active = usePanelInfo(info => info.activePanelId === null)
  return (
    <div className={clsx(css.panelEntry, active && css.panelEntryActive)}>
      <Tooltip label={label} delayMs={500}>
        <button
          type="button"
          className={css.panelRow}
          aria-label={label}
          aria-current={active ? 'page' : undefined}
          onClick={() => { selectPanel(null) }}
        >
          <span className={css.panelGlyph} aria-hidden="true">
            <IconLayersOutlineRegular size={18} />
          </span>
        </button>
      </Tooltip>
    </div>
  )
}

type PanelMoreMenuProps =
  Omit<SidebarPanelActionsOwnerProps, 'onDismiss'>
  & PropsRenderSlots<'sidebar.panellist.actions'>
  & Pick<InjectFace<SidebarRootInjected>, 'trackEntryClick'>
  & { readonly label: string }

/** The panel list's More launcher: a panel-row button whose menu rows come from `sidebar.panellist.actions`. */
function PanelMoreMenu({ label, entries, onOpen, onPinnedChange, trackEntryClick, renderSlot }: PanelMoreMenuProps) {
  const [open, setOpen] = useState(false)
  const onDismiss = (): void => { setOpen(false) }
  return (
    <Menu open={open} onClose={onDismiss} portal autoFocus className={css.moreAnchor} listClassName={css.moreMenu}
      anchor={(
        <Tooltip label={label} delayMs={500}>
          <button type="button" className={css.panelRow} aria-label={label} aria-haspopup="menu" aria-expanded={open}
            onClick={() => {
              trackEntryClick({ menu_name: 'more', position: 'sidebar' })
              setOpen(value => !value)
            }}>
            <span className={css.panelGlyph} aria-hidden="true"><IconAppsAddOutlineRegular size={18} /></span>
          </button>
        </Tooltip>
      )}>
      {renderSlot('sidebar.panellist.actions', { entries, onOpen, onPinnedChange, onDismiss })}
    </Menu>
  )
}

/**
 * Render the sidebar column shell.
 * @param props - composed slot props (runtime share + injected callbacks, contract/slots.ts).
 * @returns the sidebar element tree.
 */
export function SidebarRoot({
  collapsed,
  railOnly = false,
  width,
  drawer,
  animating,
  startSession,
  toggleSidebar,
  selectPanel,
  setPinned,
  trackEntryClick,
  useRemoteAccess,
  usePanels,
  useEntryPins,
  useEntryActions,
  useShortcuts,
  usePanelInfo,
  t,
  renderSlot,
  renderFactorySlot,
}: SidebarRootComponentProps) {
  const panels = usePanels(snapshot => snapshot)
  const unpinned = useEntryPins(ids => ids)
  const activePanelId = usePanelInfo(info => info.activePanelId)
  const hasEntryActions = useEntryActions(registered => registered)
  const shortcut = useShortcuts(rows => rows.find(row => row.id === 'sidebar.left.toggle'))
  const newShortcut = useShortcuts(rows => rows.find(row => row.id === 'session.new'))
  // A page whose access snapshot excludes starting a Session offers no New Session affordance.
  const canStartSession = useRemoteAccess('session/create')
  const toggleLabel = collapsed ? t('toggle.open') : t('toggle.collapse')
  // Wide content stays mounted while the collapse animates (fading via
  // .collapsed .wide), unmounts at settle, and remounts right away on expand.
  // A closed drawer retains its content with the rail phase already settled.
  const [settled, setSettled] = useState(collapsed)
  useEffect(() => {
    if (drawer || !collapsed) { setSettled(collapsed); return }
    const timer = window.setTimeout(() => { setSettled(true) }, COLLAPSE_SETTLE_MS)
    return () => { window.clearTimeout(timer) }
  }, [collapsed, drawer])
  const windowsTitlebar = document.documentElement.hasAttribute('data-windows-titlebar')
  const wide = drawer || (windowsTitlebar ? !collapsed : !collapsed || !settled)
  const [scrollHandoff] = useState(createScrollHandoff)
  const sectionHookContext = useMemo<SidebarSectionHookContext>(
    () => ({ useSectionScroller: scrollHandoff.useSectionScroller }), [scrollHandoff],
  )
  // The Windows titlebar hosts the New Session controls while the sidebar is collapsed.
  const openNewSession = (): void => {
    trackEntryClick({ menu_name: 'new_session', position: windowsTitlebar && collapsed ? 'titlebar' : 'sidebar' })
    startSession()
  }
  // The Windows caption menus occupy the strip to the right of these controls
  // (that is what --dsh-windows-menu-start reserves), so a right-side bubble
  // lands under their text. Below the caption is the only clear side.
  const captionTooltipSide = windowsTitlebar ? 'bottom' : 'right'
  // Freeze the content at its expanded width while it fades out (collapsed
  // && wide): the sliding column then clips it instead of reflowing it. The
  // rail layout (.collapsed styles) only applies once the fade settles.
  const lastWideWidth = useRef(width)
  if (drawer || !collapsed) lastWideWidth.current = width

  // A closed drawer returns to the static rail; only a live collapse fades it in.
  const animateRail = useRef(!collapsed)
  if (drawer || !collapsed) animateRail.current = !collapsed

  // Scrollbars in the column follow the pointer: .quietBars rebinds them away
  // whenever the pointer is outside, and its stylesheet owns the delay and
  // fade, so a pointer that returns before the fade starts sees no change.
  const column = useRef<HTMLDivElement>(null)
  const sidebarFocus = useRef<Element | null>(null)
  const darwinDesktop = isDarwinDesktop()
  useModalLayer(column, drawer && !collapsed, toggleSidebar)
  useLayoutEffect(() => {
    if (!collapsed) return
    const controlled = sidebarFocus.current?.getAttribute('aria-controls')?.split(/\s+/) ?? []
    const ownsMenuFocus = controlled.some(id => document.getElementById(id)?.contains(document.activeElement))
    if (sidebarFocus.current !== document.activeElement && !ownsMenuFocus) return
    const opener = drawer || darwinDesktop
      ? column.current?.ownerDocument.querySelector<HTMLElement>('[data-sidebar-opener]')
      : column.current?.querySelector<HTMLElement>('[data-sidebar-toggle]')
    if (opener != null && !isBehindModal(opener)) focusWithoutRing(opener, { preventScroll: true })
  }, [drawer, collapsed, darwinDesktop])
  const [pointerInside, setPointerInside] = useState(false)
  // Inside is decided by the column's BOX, not by DOM containment, for every
  // pointer move that reaches the column. ui-settings renders its
  // full-viewport panel as a fixed-position DESCENDANT of this column, and the
  // column's menus and tooltips are React portals, so a pointer over them
  // fires no `pointerleave` here while their moves still bubble to it. The
  // element's own leave stays as the one signal geometry cannot give: a
  // pointer that leaves the window emits no further moves.
  const trackPointer = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    setPointerInside(event.clientX >= rect.left && event.clientX < rect.right
      && event.clientY >= rect.top && event.clientY < rect.bottom)
  }

  // macOS keeps the brand in the rail and the toggle beside the native window controls.
  const macDrawerRail = darwinDesktop && railOnly && drawer
  const showLogoToggle = macDrawerRail || (!darwinDesktop && (!railOnly || drawer || windowsTitlebar))
  const mark = <span className={css.railMark} aria-hidden="true">
    {renderSlot('sidebar.brand.mark', { size: 24 }, { fallback: <FishLogo size={24} /> })}
  </span>
  const toggle = (
    <Tooltip label={toggleLabel} shortcutKeys={shortcut?.keys} delayMs={500} side={darwinDesktop ? 'bottom' : captionTooltipSide} portal={drawer}>
      <button
        data-sidebar-toggle
        data-modal-autofocus={drawer || undefined}
        type="button"
        className={clsx(css.iconButton, css.toggle)}
        aria-label={toggleLabel}
        aria-keyshortcuts={shortcut?.aria}
        onClick={() => { toggleSidebar() }}
      >
        {!windowsTitlebar && (!darwinDesktop || macDrawerRail) && mark}
        <IconPanelLeftOutlineRegular className={css.panelIcon} size={windowsTitlebar || darwinDesktop ? 16 : 18} />
        {renderSlot('sidebar.toggle.badge', {})}
      </button>
    </Tooltip>
  )
  const newSessionRow = (rowWide: boolean): ReactNode => (
    <div className={css.newSessionRow}>
      {renderSlot('sidebar.session.action', { wide: rowWide }, {
        children: (
          <Tooltip label={t('session.new.label')} shortcutKeys={newShortcut?.keys} delayMs={500} side={captionTooltipSide} disabled={rowWide}>
            <button
              type="button"
              className={css.newSession}
              aria-label={t('session.new.label')}
              aria-keyshortcuts={newShortcut?.aria}
              onClick={openNewSession}
            >
              <span className={css.newSessionLabelMask}><span className={css.newSessionContent}>
                {rowWide
                  ? <IconNewChatOutlineMedium size={14} />
                  : <IconNewChatOutlineRegular size={windowsTitlebar ? 16 : 18} />}
                {rowWide && <span className={clsx(css.newSessionLabel, css.wide)}>{t('session.new')}</span>}
              </span></span>
              {rowWide && newShortcut !== undefined && newShortcut.keys.length > 0 && <span className={css.newSessionShortcut} aria-hidden="true">
                <ShortcutKeys keys={newShortcut.keys} />
              </span>}
            </button>
          </Tooltip>
        ),
      })}
    </div>
  )

  return (
    <div
      ref={column}
      onFocusCapture={(event) => { sidebarFocus.current = event.target }}
      role={drawer ? 'dialog' : undefined}
      data-shortcut-modal={drawer ? 'sidebar' : undefined}
      aria-modal={drawer && !collapsed ? true : undefined}
      aria-label={drawer ? t('navigation.label') : undefined}
      tabIndex={drawer ? -1 : undefined}
      className={clsx(
        css.root, !wide && css.collapsed, !wide && animateRail.current && css.railIn,
        !drawer && collapsed && wide && css.fading, !pointerInside && css.quietBars,
      )}
      style={wide ? { width: !drawer && collapsed ? lastWideWidth.current : width } : undefined}
      data-sidebar-rail-only={railOnly || undefined}
      data-sidebar-animating={animating || undefined}
      onPointerEnter={trackPointer}
      onPointerMove={trackPointer}
      onPointerLeave={() => { setPointerInside(false) }}
    >
      {darwinDesktop && !macDrawerRail && <div className={css.topStrip} data-window-drag>{!collapsed && toggle}</div>}
      {canStartSession && windowsTitlebar && !wide && newSessionRow(false)}
      <div className={css.navigationRail}>
        <div className={css.logoRow} data-window-drag>{showLogoToggle ? toggle : mark}</div>
        <nav className={css.panelList} aria-label={t('panels.label')}>
          <WorkbenchRow
            label={t('panels.workbench')}
            usePanelInfo={usePanelInfo}
            selectPanel={selectPanel}
          />
          {panels.filter(({ id }) => id === FIXED_PANEL_ID || !hasEntryActions || !unpinned.includes(id)).map(({ id, label }) => (
            <PanelRow
              key={id}
              id={id}
              label={label}
              usePanelInfo={usePanelInfo}
              selectPanel={selectPanel}
              trackEntryClick={trackEntryClick}
              renderFactorySlot={renderFactorySlot}
            />
          ))}
          {hasEntryActions && (
            <PanelMoreMenu
              label={t('panels.more')}
              entries={panels.filter(({ id }) => id !== FIXED_PANEL_ID)
                .map(({ id, label }) => ({ id, label, pinned: !unpinned.includes(id), active: id === activePanelId }))}
              onOpen={(id) => {
                const entry = officialEntry(id)
                if (entry !== undefined) trackEntryClick({ menu_name: entry, position: 'sidebar_more' })
                const panel = panels.find(candidate => candidate.id === id)
                if (panel !== undefined) selectPanel(panel.id)
              }}
              onPinnedChange={setPinned}
              trackEntryClick={trackEntryClick}
              renderSlot={renderSlot}
            />
          )}
        </nav>
        <div className={css.footArea}>
          <div className={css.footerActions}>
            {renderSlot('sidebar.footer.action', { wide: false })}
          </div>
          {renderSlot('sidebar.rail.status', {})}
          <div className={css.settingsArea}>
            {renderSlot('sidebar.settings', { wide: false })}
          </div>
        </div>
      </div>

      {!railOnly && <div className={css.contextPane} hidden={!wide}>
        {canStartSession && activePanelId === null && newSessionRow(wide)}
        <div className={css.scrollRegion}>
          <div
            ref={scrollHandoff.bindViewportRef}
            className={css.scrollArea}
            data-sidebar-scrollport={wide ? '' : undefined}
          >
            <div className={css.regionArea}>
              {activePanelId === null
                ? renderSlot('sidebar.workspaces', {
                  wide,
                  expandSidebar: () => { if (collapsed) toggleSidebar() },
                }, { hookContext: sectionHookContext })
                : renderSlot('sidebar.panel.context', {
                  wide,
                  expandSidebar: () => { if (collapsed) toggleSidebar() },
                }, { entryKey: activePanelId, hookContext: sectionHookContext })}
            </div>
          </div>
          <span className={css.scrollFade} aria-hidden="true" />
        </div>
      </div>}
    </div>
  )
}
