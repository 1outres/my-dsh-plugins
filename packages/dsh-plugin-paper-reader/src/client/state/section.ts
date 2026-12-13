import type { PaperId, PaperSection, SectionId } from "../../shared/model"
import type { PaperReaderBridge } from "../bridge"
import type { ClientError } from "../types"
import { createSnapshotStore } from "./store"

export interface SectionEntry {
  readonly paperId: PaperId
  readonly sectionId: SectionId
  readonly status: "loading" | "loaded" | "error"
  readonly section: PaperSection | null
  readonly error: ClientError | null
}

export type SectionState = Readonly<Record<string, SectionEntry>>

export function createSectionStore(bridge: PaperReaderBridge) {
  const store = createSnapshotStore<SectionState>({})
  const generations = new Map<string, number>()
  const key = (paperId: PaperId, sectionId: SectionId): string =>
    JSON.stringify([paperId, sectionId])
  const ensure = (paperId: PaperId, sectionId: SectionId, force = false): void => {
    const entryKey = key(paperId, sectionId)
    const current = store.getSnapshot()[sectionId]
    if (
      !force &&
      current?.paperId === paperId &&
      (current.status === "loading" || current.status === "loaded")
    ) {
      return
    }
    const generation = (generations.get(entryKey) ?? 0) + 1
    generations.set(entryKey, generation)
    store.update((state) => ({
      ...state,
      [sectionId]: {
        paperId,
        sectionId,
        status: "loading",
        section: current?.section ?? null,
        error: null,
      },
    }))
    void bridge.section(paperId, sectionId).then((result) => {
      if (generations.get(entryKey) !== generation) return
      if (result.status === "ok") {
        store.update((state) => ({
          ...state,
          [sectionId]: {
            paperId,
            sectionId,
            status: "loaded",
            section: result.value,
            error: null,
          },
        }))
      } else {
        store.update((state) => ({
          ...state,
          [sectionId]: {
            paperId,
            sectionId,
            status: "error",
            section: current?.section ?? null,
            error: result.error,
          },
        }))
      }
    })
  }
  return {
    ...store,
    ensure,
    reset(paperId: PaperId | null) {
      for (const entryKey of [...generations.keys()]) {
        const [id] = JSON.parse(entryKey) as [PaperId, SectionId]
        if (paperId === null || id === paperId) generations.delete(entryKey)
      }
      store.set({})
    },
    refreshLoaded(paperId: PaperId) {
      for (const entry of Object.values(store.getSnapshot())) {
        if (entry.paperId === paperId) ensure(paperId, entry.sectionId, true)
      }
    },
    invalidate(paperId: PaperId, sectionId: SectionId) {
      const entry = store.getSnapshot()[sectionId]
      if (entry?.paperId !== paperId) return
      ensure(paperId, sectionId, true)
    },
  }
}

export type SectionStore = ReturnType<typeof createSectionStore>
