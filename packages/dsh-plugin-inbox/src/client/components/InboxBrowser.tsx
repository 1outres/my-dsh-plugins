import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import type { Section } from "../../domain/placement"
import type { InboxState } from "../bridge"
import { type ContentHit, type SearchResult, searchRows } from "../search"
import type { Shelf, ShelfState } from "../state/shelves"
import type { Store } from "../state/store"
import type { MenuTarget, SelectorHook, StandardProps, Translate } from "../types"
import { buildInboxView, type InboxRow, type InboxView } from "../view-model"
import { ChevronIcon, CloseIcon, SearchIcon } from "./icons"
import { type RowHandlers, SessionRow } from "./SessionRow"

const SEARCH_LIMIT = 20
const SEARCH_DELAY_MS = 250

export interface InboxBrowserInjected {
  readonly hooks: {
    readonly inbox: unknown
    readonly clock: unknown
    readonly shelves: unknown
    readonly menuTarget: unknown
  }
  readonly viewStore: Store<InboxView | null>
  readonly handlers: RowHandlers
  readonly toggleShelf: (shelf: Shelf) => void
  readonly showMoreSettled: () => void
  readonly searchContent: (query: string, signal: AbortSignal) => Promise<readonly ContentHit[]>
  readonly clockLabel: (at: number) => string
}

export type InboxBrowserProps = StandardProps &
  Omit<InboxBrowserInjected, "hooks"> & {
    readonly wide: boolean
    readonly expandSidebar: () => void
    readonly useSectionScroller: () => { bindScrollerRef: (element: HTMLElement | null) => void }
    readonly useInbox: SelectorHook<InboxState>
    readonly useClock: SelectorHook<number>
    readonly useShelves: SelectorHook<ShelfState>
    readonly useMenuTarget: SelectorHook<MenuTarget | null>
    readonly t: Translate
  }

function menuSessionOf(target: MenuTarget | null): string | null {
  return target !== null && target.kind === "session" ? target.value.sessionId : null
}

function useContentSearch(
  query: string,
  search: InboxBrowserInjected["searchContent"],
): readonly ContentHit[] {
  const [hits, setHits] = useState<readonly ContentHit[]>([])
  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed === "") {
      setHits([])
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      search(trimmed, controller.signal).then(
        (next) => {
          if (!controller.signal.aborted) setHits(next)
        },
        () => {
          if (!controller.signal.aborted) setHits([])
        },
      )
    }, SEARCH_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, search])
  return hits
}

export function InboxBrowser(props: InboxBrowserProps) {
  const { wide, t, viewStore, handlers } = props
  const list = props.useSessions((state) => state)
  const statuses = props.useSessionStatus((state) => state)
  const workspaces = props.useWorkspaces((state) => state)
  const panelActive = props.usePanelInfo((info) => info.activePanelId !== null)
  const inbox = props.useInbox((state) => state)
  const now = props.useClock((value) => value)
  const shelves = props.useShelves((state) => state)
  const menuSession = props.useMenuTarget(menuSessionOf)
  const contextMenu = props.useContextMenu()
  const { bindScrollerRef } = props.useSectionScroller()
  const [query, setQuery] = useState("")
  const searchInput = useRef<HTMLInputElement>(null)
  const [focusSearch, setFocusSearch] = useState(false)

  const snapshot = inbox.snapshot
  const view = useMemo(
    () =>
      snapshot === null
        ? null
        : buildInboxView({ list, statuses, workspaces, snapshot, now, panelActive }),
    [list, statuses, workspaces, snapshot, now, panelActive],
  )

  useEffect(() => {
    viewStore.set(view)
  }, [view, viewStore])

  useEffect(() => {
    if (!wide || !focusSearch) return
    searchInput.current?.focus({ preventScroll: true })
    setFocusSearch(false)
  }, [wide, focusSearch])

  const hits = useContentSearch(query, props.searchContent)
  const searching = query.trim() !== ""
  const results = useMemo(
    () => (view === null || !searching ? [] : searchRows(view, query, hits, SEARCH_LIMIT)),
    [view, searching, query, hits],
  )

  if (!wide) {
    return (
      <div className="dsh-inbox" data-rail="">
        <div className="dsh-inbox-header">
          <button
            type="button"
            className="dsh-inbox-rail-button"
            aria-label={t("search.open")}
            title={t("search.open")}
            onClick={() => {
              setFocusSearch(true)
              props.expandSidebar()
            }}
          >
            <SearchIcon size={18} />
          </button>
        </div>
      </div>
    )
  }

  const rowProps = {
    now,
    t,
    handlers,
    contextMenu,
    clockLabel: props.clockLabel,
    renderFactorySlot: props.renderFactorySlot,
    renderSlot: props.renderSlot,
  }
  const card = (row: InboxRow): ReactNode => (
    <SessionRow
      key={row.id}
      row={row}
      variant="card"
      menuOpen={menuSession === row.id}
      {...rowProps}
    />
  )
  const line = (row: InboxRow): ReactNode => (
    <SessionRow
      key={row.id}
      row={row}
      variant="line"
      menuOpen={menuSession === row.id}
      {...rowProps}
    />
  )
  const openResult = (result: SearchResult): void => {
    setQuery("")
    handlers.open(result.row)
  }

  return (
    <div className="dsh-inbox" data-searching={searching ? "" : undefined}>
      <div className="dsh-inbox-header" data-sidebar-workspace-header="">
        <div className="dsh-inbox-search">
          <SearchIcon size={14} />
          <input
            ref={searchInput}
            type="search"
            value={query}
            placeholder={t("search.placeholder")}
            aria-label={t("search.aria")}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setQuery("")
              if (event.key === "Enter" && results[0] !== undefined) openResult(results[0])
            }}
          />
          {searching ? (
            <button
              type="button"
              className="dsh-inbox-icon-button"
              aria-label={t("search.clear")}
              onClick={() => {
                setQuery("")
                searchInput.current?.focus()
              }}
            >
              <CloseIcon size={12} />
            </button>
          ) : null}
        </div>
      </div>
      <div
        ref={bindScrollerRef}
        className="dsh-inbox-list"
        data-sidebar-list-area=""
        role="tree"
        aria-label={t("search.aria")}
      >
        {inbox.error !== null && snapshot === null ? (
          <div className="dsh-inbox-error" role="alert">
            {t("loading.error", { message: inbox.error })}
          </div>
        ) : null}
        {view === null ? null : searching ? (
          results.length === 0 ? (
            <div className="dsh-inbox-empty">{t("search.empty")}</div>
          ) : (
            results.map((result) => (
              <SessionRow
                key={result.row.id}
                row={result.row}
                variant="line"
                menuOpen={menuSession === result.row.id}
                snippet={[result.row.workspace, result.snippet]
                  .filter((part) => part !== null)
                  .join(" · ")}
                {...rowProps}
                handlers={{ ...handlers, open: () => openResult(result) }}
              />
            ))
          )
        ) : (
          <Sections
            view={view}
            shelves={shelves}
            t={t}
            card={card}
            line={line}
            toggleShelf={props.toggleShelf}
            showMoreSettled={props.showMoreSettled}
          />
        )}
      </div>
    </div>
  )
}

function ShelfHeader(props: {
  shelf: Shelf
  label: string
  count: number
  open: boolean
  onToggle: (shelf: Shelf) => void
}) {
  return (
    <button
      type="button"
      className="dsh-inbox-shelf"
      aria-expanded={props.open}
      onClick={() => props.onToggle(props.shelf)}
    >
      <span className="dsh-inbox-chevron" aria-hidden="true">
        <ChevronIcon size={12} />
      </span>
      {props.label}
      <span className="dsh-inbox-shelf-count">{props.count}</span>
    </button>
  )
}

function Sections(props: {
  view: InboxView
  shelves: ShelfState
  t: Translate
  card: (row: InboxRow) => ReactNode
  line: (row: InboxRow) => ReactNode
  toggleShelf: (shelf: Shelf) => void
  showMoreSettled: () => void
}) {
  const { view, shelves, t, card, line } = props
  const { pinned, active, working, snoozed, settled } = view.sections
  const shelf = (
    name: Shelf & Section,
    rows: readonly InboxRow[],
    render: (row: InboxRow) => ReactNode,
  ) =>
    rows.length === 0 ? null : (
      <>
        <ShelfHeader
          shelf={name}
          label={t(`section.${name}`)}
          count={rows.length}
          open={shelves.open[name]}
          onToggle={props.toggleShelf}
        />
        {shelves.open[name]
          ? rows.slice(0, name === "settled" ? shelves.settledLimit : rows.length).map(render)
          : null}
      </>
    )
  return (
    <>
      {pinned.length > 0 ? <div className="dsh-inbox-label">{t("section.pinned")}</div> : null}
      {pinned.map(card)}
      {pinned.length > 0 ? <div className="dsh-inbox-label">{t("section.active")}</div> : null}
      {active.length === 0 ? (
        <div className="dsh-inbox-empty">{t("empty.active")}</div>
      ) : (
        active.map(card)
      )}
      {shelf("working", working, card)}
      {shelf("snoozed", snoozed, line)}
      {shelf("settled", settled, line)}
      {shelves.open.settled && settled.length > shelves.settledLimit ? (
        <button
          type="button"
          className="dsh-inbox-text-button dsh-inbox-more"
          onClick={props.showMoreSettled}
        >
          {t("showMore")}
        </button>
      ) : null}
    </>
  )
}
