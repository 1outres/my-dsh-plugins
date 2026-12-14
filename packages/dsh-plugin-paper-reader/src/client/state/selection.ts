import type { PaperId } from "../../shared/model"
import { createSnapshotStore, type StorageLike } from "./store"

const KEY = "paper-reader.selected-paper.v1"

export function createSelectionStore(storage?: StorageLike) {
  let initial: PaperId | null = null
  try {
    initial = storage?.getItem(KEY) || null
  } catch {
    initial = null
  }
  const store = createSnapshotStore<PaperId | null>(initial)
  return {
    ...store,
    select(paperId: PaperId | null) {
      store.set(paperId)
      try {
        if (paperId === null) storage?.setItem(KEY, "")
        else storage?.setItem(KEY, paperId)
      } catch {
        // Selection persistence is best effort in restricted browser contexts.
      }
    },
  }
}

export type SelectionStore = ReturnType<typeof createSelectionStore>
