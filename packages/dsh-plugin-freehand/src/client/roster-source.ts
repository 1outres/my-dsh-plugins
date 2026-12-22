import type { RemoteResult } from "./remote-types"
import { createStore, type Store } from "./store"

export interface PresetRow {
  readonly id: string
  readonly isDefault: boolean
  readonly name?: string
}

export type RosterState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly presets: readonly PresetRow[] }
  | { readonly status: "failed"; readonly message: string }

export interface AgentPresetsRemote {
  list(): Promise<RemoteResult<{ readonly presets: readonly PresetRow[] }>>
}

export interface RosterSource {
  readonly store: Store<RosterState>
  load(): Promise<void>
}

export function createRosterSource(remote: AgentPresetsRemote): RosterSource {
  const store = createStore<RosterState>({ status: "loading" })
  return {
    store,
    load: async () => {
      try {
        const result = await remote.list()
        store.set(
          result.ok
            ? { status: "ready", presets: result.value.presets }
            : { status: "failed", message: result.error.message },
        )
      } catch (error) {
        store.set({
          status: "failed",
          message: error instanceof Error ? error.message : String(error),
        })
      }
    },
  }
}
