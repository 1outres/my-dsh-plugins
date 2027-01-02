import { type FastModeRemote, isFastModeRemote } from "./fast-mode"
import type { Observable } from "./types"

export const FAST_MODE_REGISTRY_SERVICE = "modelPickerFastModeRegistry"

export interface FastModeProviderRegistration {
  readonly provider: string
  readonly remote: FastModeRemote
}

export interface FastModeRegistry extends Observable<ReadonlyMap<string, FastModeRemote>> {
  register(registration: FastModeProviderRegistration): () => void
}

export function createFastModeRegistry(): FastModeRegistry {
  const entries = new Map<string, { remote: FastModeRemote; token: symbol }>()
  const listeners = new Set<() => void>()
  let snapshot: ReadonlyMap<string, FastModeRemote> = new Map()
  const publish = () => {
    snapshot = new Map([...entries].map(([provider, entry]) => [provider, entry.remote]))
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    register(registration) {
      if (typeof registration.provider !== "string" || registration.provider.trim().length === 0) {
        throw new Error("A Fast mode registration needs a provider id")
      }
      if (!isFastModeRemote(registration.remote)) {
        throw new Error("A Fast mode registration needs a remote")
      }
      const token = Symbol(registration.provider)
      entries.set(registration.provider, { remote: registration.remote, token })
      publish()
      return () => {
        const current = entries.get(registration.provider)
        if (current?.token !== token) return
        entries.delete(registration.provider)
        publish()
      }
    },
  }
}

export function fastModeRemoteFor(
  remotes: ReadonlyMap<string, FastModeRemote>,
  selection: { readonly provider: string } | null,
): FastModeRemote | undefined {
  return selection === null ? undefined : remotes.get(selection.provider)
}
