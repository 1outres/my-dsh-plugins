import type { PaperMemo, PaperTimer } from "../shared/model"
import type { PaperReaderBridge } from "./bridge"
import { createExpiryNotifier, type NotificationConstructorFace } from "./notifications"
import { createClockStore } from "./state/clock"
import { createLibraryStore } from "./state/library"
import { createMemoDraftStore } from "./state/memo"
import { createPaperStore } from "./state/paper"
import { createPreferencesStore } from "./state/preferences"
import { createSectionStore } from "./state/section"
import { createSelectionStore } from "./state/selection"
import type { StorageLike } from "./state/store"
import type { LayoutService, Translate } from "./types"

export interface ControllerOptions {
  readonly bridge: PaperReaderBridge
  readonly layout: LayoutService
  readonly t: Translate
  readonly storage?: StorageLike | undefined
  readonly notifications?: NotificationConstructorFace | undefined
  readonly now?: () => number
  readonly memoDebounceMs?: number
  /** Delay before refreshing table-of-contents counts after unloaded sections change. */
  readonly tocRefreshMs?: number
}

const TOC_REFRESH_MS = 1500

/**
 * Plugin-lifetime state: the selected paper stays watched while the page is closed,
 * so a timer expiry can still open the panel and focus the memo.
 */
export function createPaperReaderController(options: ControllerOptions) {
  const { bridge } = options
  const clock = createClockStore(options.now)
  const selection = createSelectionStore(options.storage)
  const preferences = createPreferencesStore(options.storage)
  const library = createLibraryStore(bridge, clock.observeServer)
  const sections = createSectionStore(bridge)
  // Section frames name sections whose translations changed. Loaded sections are refetched;
  // for the rest only the table-of-contents counts are stale, so one debounced detail read
  // per burst of frames refreshes them.
  let tocTimer: ReturnType<typeof setTimeout> | undefined
  const refreshToc = (paperId: string): void => {
    if (tocTimer !== undefined) return
    tocTimer = setTimeout(() => {
      tocTimer = undefined
      void bridge.paper(paperId).then((result) => {
        if (result.status === "ok" && paper.getSnapshot().paperId === paperId) {
          paper.applyDetail(result.value)
        }
      })
    }, options.tocRefreshMs ?? TOC_REFRESH_MS)
  }
  const paper = createPaperStore(bridge, clock, {
    onSection: (paperId, sectionId) => {
      const loaded = sections.getSnapshot()[sectionId]?.paperId === paperId
      if (loaded) sections.invalidate(paperId, sectionId)
      else refreshToc(paperId)
    },
    onDetail: (detail) => sections.refreshLoaded(detail.summary.id),
  })
  const memo = createMemoDraftStore(bridge, {
    debounceMs: options.memoDebounceMs,
    onDetail: (detail) => paper.applyDetail(detail),
  })
  const notifier = createExpiryNotifier({
    layout: options.layout,
    t: options.t,
    onMemoFocus: () => preferences.focusMemo(),
    notifications: options.notifications,
  })

  let started = false
  let current = selection.getSnapshot()
  let lastMemo: PaperMemo | null = null
  let lastTimer: PaperTimer | null = null
  const disposers: (() => void)[] = []

  const follow = (paperId: string | null): void => {
    void memo.flush()
    sections.reset(null)
    lastMemo = null
    lastTimer = null
    paper.select(paperId)
  }

  return {
    bridge,
    clock,
    selection,
    preferences,
    library,
    sections,
    paper,
    memo,
    notifier,
    start() {
      if (started) return
      started = true
      follow(current)
      disposers.push(
        selection.subscribe(() => {
          const next = selection.getSnapshot()
          if (next === current) return
          current = next
          follow(next)
        }),
        paper.subscribe(() => {
          const state = paper.getSnapshot()
          if (state.paperId === null || state.detail === null) return
          if (state.detail.memo !== lastMemo) {
            lastMemo = state.detail.memo
            memo.load(state.paperId, state.detail.memo)
          }
          if (state.detail.timer !== lastTimer) {
            lastTimer = state.detail.timer
            notifier.observe(state.paperId, state.detail.timer)
          }
        }),
      )
    },
    dispose() {
      for (const dispose of disposers.splice(0)) dispose()
      if (tocTimer !== undefined) clearTimeout(tocTimer)
      tocTimer = undefined
      void memo.flush()
      memo.dispose()
      paper.dispose()
      library.dispose()
      clock.dispose()
      started = false
    },
  }
}

export type PaperReaderController = ReturnType<typeof createPaperReaderController>
