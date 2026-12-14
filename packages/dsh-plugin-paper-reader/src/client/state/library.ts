import type { LibrarySnapshot, PaperSummary } from "../../shared/model"
import type { PaperReaderBridge } from "../bridge"
import type { ClientError } from "../types"
import { createSnapshotStore } from "./store"

export interface LibraryState {
  readonly loading: boolean
  readonly error: ClientError | null
  readonly papers: readonly PaperSummary[]
}

export function reduceLibraryState(state: LibraryState, snapshot: LibrarySnapshot): LibraryState {
  return { ...state, loading: false, error: null, papers: snapshot.papers }
}

export function createLibraryStore(
  bridge: PaperReaderBridge,
  observeServer: (serverNow: number) => void,
) {
  const store = createSnapshotStore<LibraryState>({ loading: true, error: null, papers: [] })
  let stop: (() => void) | undefined
  return {
    ...store,
    start() {
      if (stop !== undefined) return
      stop = bridge.watchLibrary(
        (snapshot) => {
          observeServer(snapshot.serverNow)
          store.update((state) => reduceLibraryState(state, snapshot))
        },
        (error) => store.update((state) => ({ ...state, loading: false, error })),
      )
    },
    dispose() {
      stop?.()
      stop = undefined
    },
  }
}

export type LibraryStore = ReturnType<typeof createLibraryStore>
