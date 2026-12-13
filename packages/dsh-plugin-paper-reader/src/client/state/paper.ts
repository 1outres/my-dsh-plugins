import type { PaperDetail, PaperId, PaperWatchFrame, SectionId } from "../../shared/model"
import type { PaperReaderBridge } from "../bridge"
import type { ClientError } from "../types"
import type { ClockStore } from "./clock"
import { createSnapshotStore } from "./store"

export interface PaperState {
  readonly paperId: PaperId | null
  readonly revision: number
  readonly detail: PaperDetail | null
  readonly loading: boolean
  readonly error: ClientError | null
}

export const emptyPaperState: PaperState = {
  paperId: null,
  revision: 0,
  detail: null,
  loading: false,
  error: null,
}

/** Pure frame reconciliation shared by reconnects and unit tests. */
export function reducePaperState(state: PaperState, frame: PaperWatchFrame): PaperState {
  if (frame.kind === "detail") {
    if (state.paperId !== frame.value.summary.id || frame.value.revision < state.revision) {
      return state
    }
    return {
      paperId: frame.value.summary.id,
      revision: frame.value.revision,
      detail: frame.value,
      loading: false,
      error: null,
    }
  }
  if (
    state.paperId === null ||
    frame.paperId !== state.paperId ||
    state.detail === null ||
    frame.revision < state.revision
  ) {
    return state
  }
  const detail: PaperDetail = { ...state.detail, serverNow: frame.serverNow }
  switch (frame.kind) {
    case "summary":
      return { ...state, revision: frame.revision, detail: { ...detail, summary: frame.value } }
    case "translation":
      return {
        ...state,
        revision: frame.revision,
        detail: { ...detail, translation: frame.value },
      }
    case "memo":
      return { ...state, revision: frame.revision, detail: { ...detail, memo: frame.value } }
    case "timer":
      return { ...state, revision: frame.revision, detail: { ...detail, timer: frame.value } }
    case "section":
      return { ...state, revision: frame.revision, detail }
  }
}

export interface PaperStoreOptions {
  readonly onSection?: (paperId: PaperId, sectionId: SectionId) => void
  /** Called for each accepted detail frame, including reconnect snapshots. */
  readonly onDetail?: (detail: PaperDetail) => void
}

export function createPaperStore(
  bridge: PaperReaderBridge,
  clock: Pick<ClockStore, "observeServer">,
  options: PaperStoreOptions = {},
) {
  const store = createSnapshotStore<PaperState>(emptyPaperState)
  let stop: (() => void) | undefined
  let generation = 0
  return {
    ...store,
    select(paperId: PaperId | null) {
      if (store.getSnapshot().paperId === paperId && stop !== undefined) return
      stop?.()
      stop = undefined
      generation += 1
      if (paperId === null) {
        store.set(emptyPaperState)
        return
      }
      store.set({ paperId, revision: 0, detail: null, loading: true, error: null })
      const ownGeneration = generation
      stop = bridge.watchPaper(
        paperId,
        (frame) => {
          if (ownGeneration !== generation) return
          clock.observeServer(frame.kind === "detail" ? frame.value.serverNow : frame.serverNow)
          const previous = store.getSnapshot()
          const next = reducePaperState(previous, frame)
          if (next !== previous) store.set(next)
          if (frame.kind === "detail" && next !== previous) options.onDetail?.(frame.value)
          if (frame.kind === "section" && frame.paperId === paperId) {
            options.onSection?.(frame.paperId, frame.sectionId)
          }
        },
        (error) => {
          if (ownGeneration === generation) {
            store.update((state) => ({ ...state, loading: false, error }))
          }
        },
      )
    },
    applyDetail(detail: PaperDetail) {
      clock.observeServer(detail.serverNow)
      store.update((state) => reducePaperState(state, { kind: "detail", value: detail }))
    },
    applyFrame(frame: PaperWatchFrame) {
      clock.observeServer(frame.kind === "detail" ? frame.value.serverNow : frame.serverNow)
      store.update((state) => reducePaperState(state, frame))
    },
    dispose() {
      generation += 1
      stop?.()
      stop = undefined
    },
  }
}

export type PaperStore = ReturnType<typeof createPaperStore>
