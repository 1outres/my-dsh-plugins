import {
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { createPortal } from "react-dom"
import { catalogEntries } from "./catalog"
import type { DirectoryStore } from "./directory"
import type { FavoritesStore } from "./favorites"
import { IconCheck, IconClose, IconFolder, IconFolderAdd, IconStar, Spinner } from "./icons"
import { stepIndex } from "./navigation"
import { completionOf, parsePathQuery } from "./path"
import { isCoarsePointer, type MenuPlacement, placeMenu, viewBoxOf } from "./placement"
import type {
  CreateWorkspace,
  HeroWorkspaceOwnerProps,
  HostFacts,
  Observable,
  RemoteEndpoint,
  SessionListSnapshot,
  Translate,
  WorkspaceSnapshot,
} from "./types"
import {
  buildView,
  directoryRequestOf,
  type PickerGroup,
  type PickerRow,
  type PickerStatus,
  type PickerView,
} from "./view"

export interface PickerFace {
  favorites: FavoritesStore
  directory: DirectoryStore
  host: Observable<HostFacts>
  createWorkspace: CreateWorkspace
}

export interface WorkspacePickerProps extends HeroWorkspaceOwnerProps, PickerFace {
  useWorkspaces: <S>(select: (state: WorkspaceSnapshot) => S) => S
  useSessions: <S>(select: (state: SessionListSnapshot) => S) => S
  useRemoteAccess: (action: RemoteEndpoint) => boolean
  t: Translate
}

const MEASURE_STYLE: CSSProperties = { visibility: "hidden", left: 0, top: 0 }
const ROW_HEIGHT = 34

function classes(...names: (string | false | undefined)[]): string {
  return names.filter((name) => typeof name === "string" && name.length > 0).join(" ")
}

function useObservable<T>(observable: Observable<T>): T {
  const subscribe = useCallback(
    (listener: () => void) => observable.subscribe(listener),
    [observable],
  )
  const getSnapshot = useCallback(() => observable.getSnapshot(), [observable])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

function favoritePathOf(row: PickerRow): string | undefined {
  if (row.kind === "workspace") return row.entry.path
  return row.workspace?.path
}

function statusText(status: PickerStatus, t: Translate): string | undefined {
  switch (status.kind) {
    case "none":
      return undefined
    case "loading-workspaces":
      return t("status.loading")
    case "no-workspaces":
      return t("status.empty")
    case "no-match":
      return t("status.noMatch")
    case "path-unavailable":
      return t("status.pathUnavailable")
    case "home-unknown":
      return t("status.homeUnknown")
    case "path-loading":
      return t("status.pathLoading")
    case "path-error":
      return t("status.pathError", { location: status.location })
    case "no-folders":
      return t("status.noFolders")
  }
}

function headingText(group: PickerGroup, t: Translate): string | undefined {
  if (group.heading.kind === "folder") return group.heading.location
  return group.heading.section === "results" ? undefined : t(`section.${group.heading.section}`)
}

function keepFocus(event: ReactMouseEvent) {
  event.preventDefault()
}

export interface PickerMenuProps {
  menuId: string
  view: PickerView
  query: string
  activeIndex: number
  selectedId: string | undefined
  favorites: ReadonlySet<string>
  pathAccess: boolean
  busyPath: string | undefined
  error: string | undefined
  t: Translate
  searchRef: RefObject<HTMLInputElement>
  listRef: RefObject<HTMLDivElement>
  onQueryChange: (query: string) => void
  onHighlight: (index: number) => void
  onChoose: (row: PickerRow) => void
  onToggleFavorite: (path: string) => void
  onKeyDown?: (event: ReactKeyboardEvent<HTMLInputElement>) => void
  onBlur?: (event: ReactFocusEvent<HTMLInputElement>) => void
}

export function PickerMenu(props: PickerMenuProps) {
  const { menuId, view, query, activeIndex, selectedId, favorites, pathAccess, busyPath } = props
  const { error, t, searchRef, listRef, onQueryChange, onHighlight, onChoose } = props
  const { onToggleFavorite, onKeyDown, onBlur } = props
  const busy = busyPath !== undefined
  const listId = `${menuId}-list`
  const rowDomId = (index: number) => `${menuId}-row-${index}`
  const status = statusText(view.status, t)
  const hint = pathAccess ? t(view.mode === "path" ? "hint.path" : "hint.search") : undefined
  let rowIndex = 0

  return (
    <>
      <span className="dsh-wp-material" aria-hidden="true" />
      <div className="dsh-wp-search-row">
        <div className={classes("dsh-wp-search", query !== "" && "dsh-wp-search-with-query")}>
          <input
            ref={searchRef}
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={activeIndex < 0 ? undefined : rowDomId(activeIndex)}
            aria-label={t("menu.aria")}
            placeholder={t(pathAccess ? "search.placeholder" : "search.placeholderNoPath")}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={query}
            readOnly={busy}
            onChange={(event) => {
              onQueryChange(event.target.value)
            }}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
          />
        </div>
        {query !== "" && (
          <button
            type="button"
            tabIndex={-1}
            className="dsh-wp-search-clear"
            aria-label={t("search.clear")}
            disabled={busy}
            onMouseDown={keepFocus}
            onClick={() => {
              onQueryChange("")
            }}
          >
            <IconClose />
          </button>
        )}
      </div>
      {error !== undefined && (
        <div className="dsh-wp-error" role="alert">
          {error}
        </div>
      )}
      <div
        ref={listRef}
        id={listId}
        className="dsh-wp-list scrollable"
        role="menu"
        aria-label={t("list.aria")}
        aria-busy={busy}
        tabIndex={-1}
        hidden={view.rows.length === 0}
      >
        {view.groups.map((group) => {
          const heading = headingText(group, t)
          const headingId = `${menuId}-${group.id}`
          return (
            <section
              key={group.id}
              className="dsh-wp-group"
              aria-labelledby={heading === undefined ? undefined : headingId}
              aria-label={heading === undefined ? t("section.results") : undefined}
            >
              {heading !== undefined && (
                <div className="dsh-wp-heading" id={headingId}>
                  {heading}
                </div>
              )}
              {group.rows.map((row) => {
                const index = rowIndex++
                const active = index === activeIndex
                const favoritePath = favoritePathOf(row)
                const favorite = favoritePath !== undefined && favorites.has(favoritePath)
                return (
                  <div key={row.key} className="dsh-wp-row">
                    {row.kind === "workspace" ? (
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={row.entry.id === selectedId}
                        id={rowDomId(index)}
                        tabIndex={-1}
                        className={classes("dsh-wp-option", active && "dsh-wp-option-active")}
                        data-highlighted={active ? "" : undefined}
                        title={row.entry.path}
                        disabled={busy}
                        onMouseDown={keepFocus}
                        onMouseMove={active ? undefined : () => onHighlight(index)}
                        onClick={() => {
                          onChoose(row)
                        }}
                      >
                        <span className="dsh-wp-check">
                          {row.entry.id === selectedId ? <IconCheck /> : null}
                        </span>
                        <span className="dsh-wp-copy">
                          <span className="dsh-wp-name">{row.entry.title}</span>
                          <span className="dsh-wp-location">{row.entry.location}</span>
                        </span>
                        <span className="dsh-wp-star-room" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        role="menuitem"
                        id={rowDomId(index)}
                        tabIndex={-1}
                        className={classes("dsh-wp-option", active && "dsh-wp-option-active")}
                        data-highlighted={active ? "" : undefined}
                        title={row.path}
                        disabled={busy}
                        onMouseDown={keepFocus}
                        onMouseMove={active ? undefined : () => onHighlight(index)}
                        onClick={() => {
                          onChoose(row)
                        }}
                      >
                        <span className="dsh-wp-icon">
                          {busyPath === row.path ? (
                            <Spinner />
                          ) : row.workspace === undefined ? (
                            <IconFolderAdd />
                          ) : (
                            <IconFolder />
                          )}
                        </span>
                        <span className="dsh-wp-copy">
                          <span className="dsh-wp-name">
                            {row.self ? t("folder.this") : row.name}
                          </span>
                          {row.self && <span className="dsh-wp-location">{row.name}</span>}
                          {row.workspace !== undefined && row.workspace.title !== row.name && (
                            <span className="dsh-wp-location">{row.workspace.title}</span>
                          )}
                        </span>
                        <span className="dsh-wp-tag">
                          {t(row.workspace === undefined ? "folder.add" : "folder.open")}
                        </span>
                        {row.workspace !== undefined && <span className="dsh-wp-star-room" />}
                      </button>
                    )}
                    {favoritePath !== undefined && (
                      <button
                        type="button"
                        tabIndex={-1}
                        className={classes("dsh-wp-star", favorite && "dsh-wp-star-on")}
                        aria-label={t(favorite ? "favorite.remove" : "favorite.add")}
                        aria-pressed={favorite}
                        title={t(favorite ? "favorite.remove" : "favorite.add")}
                        onMouseDown={keepFocus}
                        onMouseMove={active ? undefined : () => onHighlight(index)}
                        onClick={() => {
                          onToggleFavorite(favoritePath)
                        }}
                      >
                        <IconStar filled={favorite} />
                      </button>
                    )}
                  </div>
                )
              })}
            </section>
          )
        })}
      </div>
      {status !== undefined && (
        <div className="dsh-wp-status" role="status">
          {status}
        </div>
      )}
      {hint !== undefined && (
        <div className="dsh-wp-hint" aria-hidden="true">
          {hint}
        </div>
      )}
    </>
  )
}

type PopoverProps = WorkspacePickerProps & { anchorRef: RefObject<HTMLElement | null> }

function PickerPopover(props: PopoverProps) {
  const { anchorRef, selectedId, onPick, onClose, useWorkspaces, useSessions, useRemoteAccess } =
    props
  const { favorites, directory, host, createWorkspace, t } = props
  const workspaces = useWorkspaces((state) => state)
  const sessionRows = useSessions((state) => state.byId)
  const canList = useRemoteAccess("directoryPicker/list")
  const canCreate = useRemoteAccess("workspace/create")
  const pathAccess = canList && canCreate
  const { home } = useObservable(host)
  const favoritePaths = useObservable(favorites)
  const directoryState = useObservable(directory)

  const [query, setQuery] = useState("")
  const [highlightKey, setHighlightKey] = useState<string | undefined>()
  const [busyPath, setBusyPath] = useState<string | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [placement, setPlacement] = useState<MenuPlacement | undefined>()
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const mounted = useRef(true)
  const menuId = `dsh-wp${useId().replace(/[^a-zA-Z0-9_-]/gu, "")}`
  const defaultName = t("workspace.defaultName")

  const entries = useMemo(
    () =>
      catalogEntries({ workspaces: workspaces.items, sessions: sessionRows, home, defaultName }),
    [workspaces.items, sessionRows, home, defaultName],
  )
  const view = useMemo(
    () =>
      buildView({
        entries,
        favorites: favoritePaths,
        query,
        phase: workspaces.phase,
        home,
        pathAccess,
        directory: directoryState,
      }),
    [entries, favoritePaths, query, workspaces.phase, home, pathAccess, directoryState],
  )
  const favoriteSet = useMemo(() => new Set(favoritePaths), [favoritePaths])
  const rows = view.rows
  const highlighted = rows.findIndex((row) => row.key === highlightKey)
  const selectedIndex = rows.findIndex(
    (row) => row.kind === "workspace" && row.entry.id === selectedId,
  )
  const activeIndex =
    rows.length === 0
      ? -1
      : highlighted >= 0
        ? highlighted
        : query === ""
          ? Math.max(0, selectedIndex)
          : 0

  const requestPath = directoryRequestOf(query, home, pathAccess)
  useEffect(() => {
    directory.request(requestPath)
  }, [directory, requestPath])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      directory.reset()
    }
  }, [directory])

  useLayoutEffect(() => {
    const menu = menuRef.current
    return () => {
      const focused = document.activeElement
      if (focused === null || focused === document.body || menu?.contains(focused) === true) {
        anchorRef.current?.focus({ preventScroll: true })
      }
    }
  }, [anchorRef])

  const changeQuery = (next: string) => {
    setQuery(next)
    setHighlightKey(undefined)
    searchRef.current?.focus()
  }

  const highlight = (index: number) => {
    const row = rows[index]
    if (row !== undefined && row.key !== highlightKey) setHighlightKey(row.key)
  }

  const toggleFavorite = (path: string) => {
    favorites.toggle(path).then((accepted) => {
      if (!accepted && mounted.current) setError(t("error.favorites"))
    })
  }

  const choose = (row: PickerRow) => {
    if (busyPath !== undefined) return
    if (row.kind === "workspace") {
      onPick(row.entry.id)
      return
    }
    if (row.workspace !== undefined) {
      onPick(row.workspace.id)
      return
    }
    setError(undefined)
    setBusyPath(row.path)
    createWorkspace({ path: row.path }).then(
      (created) => {
        if (mounted.current) setBusyPath(undefined)
        onPick(created.workspaceId)
      },
      (reason: unknown) => {
        if (!mounted.current) return
        setBusyPath(undefined)
        setError(t("error.create", { message: messageOf(reason) }))
      },
    )
  }

  const complete = (row: PickerRow): boolean => {
    if (row.kind !== "folder" || row.self) return false
    const parsed = parsePathQuery(query, home)
    if (parsed?.kind !== "path") return false
    changeQuery(completionOf(row.path, parsed.tilde, home))
    return true
  }

  const pageSize = () =>
    Math.max(1, Math.floor((listRef.current?.clientHeight ?? ROW_HEIGHT * 8) / ROW_HEIGHT) - 1)

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    const move = (delta: number, wrap: boolean) => {
      event.preventDefault()
      if (rows.length > 0) highlight(stepIndex(activeIndex, delta, rows.length, wrap))
    }
    const row = rows[activeIndex]
    switch (event.key) {
      case "Escape":
        event.preventDefault()
        onClose()
        return
      case "ArrowDown":
        move(1, true)
        return
      case "ArrowUp":
        move(-1, true)
        return
      case "PageDown":
        move(pageSize(), false)
        return
      case "PageUp":
        move(-pageSize(), false)
        return
      case "Enter":
        event.preventDefault()
        if (row !== undefined) choose(row)
        return
      case "Tab":
        event.preventDefault()
        if (event.shiftKey) onClose()
        else if (row !== undefined) complete(row)
        return
    }
    if (
      event.code === "KeyD" &&
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !event.shiftKey &&
      row !== undefined
    ) {
      event.preventDefault()
      const path = favoritePathOf(row)
      if (path !== undefined) toggleFavorite(path)
    }
  }

  const onBlur = (event: ReactFocusEvent<HTMLInputElement>) => {
    const next = event.relatedTarget
    if (next instanceof Node) {
      if (menuRef.current?.contains(next) === true) return
      if (anchorRef.current?.contains(next) === true) return
    }
    if (next === null && isCoarsePointer(window)) return
    onClose()
  }

  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const onPointer = (event: Event) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (menuRef.current?.contains(target) === true) return
      if (anchorRef.current?.contains(target) === true) return
      closeRef.current()
    }
    document.addEventListener("pointerdown", onPointer)
    return () => {
      document.removeEventListener("pointerdown", onPointer)
    }
  }, [anchorRef])

  const placed = placement !== undefined
  const focusedOnce = useRef(false)
  useLayoutEffect(() => {
    if (!placed || focusedOnce.current) return
    focusedOnce.current = true
    if (isCoarsePointer(window)) return
    searchRef.current?.focus({ preventScroll: true })
  }, [placed])

  useLayoutEffect(() => {
    const place = () => {
      const anchor = anchorRef.current?.getBoundingClientRect()
      const menu = menuRef.current
      if (anchor === undefined || menu === null) return
      const next = placeMenu(
        anchor,
        { width: menu.offsetWidth, height: menu.offsetHeight },
        viewBoxOf(window),
      )
      setPlacement((previous) =>
        previous !== undefined &&
        previous.left === next.left &&
        previous.top === next.top &&
        previous.maxHeight === next.maxHeight
          ? previous
          : next,
      )
    }
    place()
    window.addEventListener("scroll", place, true)
    window.addEventListener("resize", place)
    const visual = window.visualViewport
    visual?.addEventListener("resize", place)
    visual?.addEventListener("scroll", place)
    const menu = menuRef.current
    const observer = menu === null ? null : new ResizeObserver(place)
    if (menu !== null) observer?.observe(menu)
    return () => {
      observer?.disconnect()
      window.removeEventListener("scroll", place, true)
      window.removeEventListener("resize", place)
      visual?.removeEventListener("resize", place)
      visual?.removeEventListener("scroll", place)
    }
  }, [anchorRef])

  const activeKey = rows[activeIndex]?.key
  useLayoutEffect(() => {
    const list = listRef.current
    if (activeKey === undefined || list === null) return
    const row = list.querySelector<HTMLElement>("[data-highlighted]")
    if (row === null) return
    const listRect = list.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    const top = rowRect.top - listRect.top + list.scrollTop
    if (top < list.scrollTop) list.scrollTop = Math.max(0, top)
    else if (top + rowRect.height > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + rowRect.height - list.clientHeight
    }
  }, [activeKey])

  return createPortal(
    <div
      ref={menuRef}
      id={menuId}
      className="dsh-wp-menu"
      data-menu-material="translucent"
      role="dialog"
      aria-label={t("menu.aria")}
      style={
        placement === undefined
          ? MEASURE_STYLE
          : {
              left: placement.left,
              top: placement.top,
              maxHeight: `min(520px, 100vh - 96px, ${placement.maxHeight}px)`,
            }
      }
    >
      <PickerMenu
        menuId={menuId}
        view={view}
        query={query}
        activeIndex={activeIndex}
        selectedId={selectedId}
        favorites={favoriteSet}
        pathAccess={pathAccess}
        busyPath={busyPath}
        error={error}
        t={t}
        searchRef={searchRef}
        listRef={listRef}
        onQueryChange={changeQuery}
        onHighlight={highlight}
        onChoose={choose}
        onToggleFavorite={toggleFavorite}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      />
    </div>,
    document.body,
  )
}

export function WorkspacePicker(props: WorkspacePickerProps) {
  const { open, anchorRef } = props
  if (!open || anchorRef === undefined) return null
  return <PickerPopover {...props} anchorRef={anchorRef} />
}
