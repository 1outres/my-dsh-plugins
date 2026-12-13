import { createSnapshotStore, type StorageLike } from "./store"

export type SentenceViewMode = "bilingual" | "english" | "japanese"
export interface Preferences {
  readonly view: SentenceViewMode
  readonly memoOpen: boolean
  readonly memoFocusSeq: number
}

const KEY = "paper-reader.preferences.v1"

function read(storage: StorageLike | undefined): Preferences {
  const fallback = { view: "bilingual" as const, memoOpen: true, memoFocusSeq: 0 }
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(KEY) ?? "null")
    if (typeof parsed !== "object" || parsed === null) return fallback
    const value = parsed as { view?: unknown; memoOpen?: unknown }
    return {
      view:
        value.view === "english" || value.view === "japanese" || value.view === "bilingual"
          ? value.view
          : "bilingual",
      memoOpen: typeof value.memoOpen === "boolean" ? value.memoOpen : true,
      memoFocusSeq: 0,
    }
  } catch {
    return fallback
  }
}

export function createPreferencesStore(storage?: StorageLike) {
  const store = createSnapshotStore<Preferences>(read(storage))
  const persist = (state: Preferences): void => {
    try {
      storage?.setItem(KEY, JSON.stringify({ view: state.view, memoOpen: state.memoOpen }))
    } catch {
      // Private browsing can reject storage; preferences still work for this page lifetime.
    }
  }
  return {
    ...store,
    setView(view: SentenceViewMode) {
      const next = { ...store.getSnapshot(), view }
      store.set(next)
      persist(next)
    },
    setMemoOpen(memoOpen: boolean) {
      const next = { ...store.getSnapshot(), memoOpen }
      store.set(next)
      persist(next)
    },
    focusMemo() {
      const current = store.getSnapshot()
      const next = { ...current, memoOpen: true, memoFocusSeq: current.memoFocusSeq + 1 }
      store.set(next)
      persist(next)
    },
  }
}

export type PreferencesStore = ReturnType<typeof createPreferencesStore>
