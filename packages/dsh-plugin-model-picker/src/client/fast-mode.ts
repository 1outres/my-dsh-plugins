import type { ModelRef, Observable, RemoteResult } from "./types"

export const FAST_MODE_PROVIDER = "claude-subscription"

export interface FastModeStatus {
  supported: boolean
  enabled: boolean
}

export interface FastModeRemote {
  status(sessionId: string, model: string): Promise<RemoteResult<FastModeStatus>>
  setEnabled(sessionId: string, enabled: boolean): Promise<RemoteResult<boolean>>
}

export interface FastModeStore extends Observable<FastModeRemote | null> {
  connect(remote: FastModeRemote): () => void
}

export function createFastModeStore(): FastModeStore {
  let mounted: FastModeRemote | null = null
  const listeners = new Set<() => void>()
  const publish = (next: FastModeRemote | null) => {
    mounted = next
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => mounted,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    connect(remote) {
      publish(remote)
      return () => {
        if (mounted === remote) publish(null)
      }
    },
  }
}

export function fastModeModel(selection: ModelRef | null): string | null {
  return selection !== null && selection.provider === FAST_MODE_PROVIDER ? selection.model : null
}

export function isFastModeRemote(value: unknown): value is FastModeRemote {
  if (typeof value !== "object" || value === null) return false
  const face = value as Partial<FastModeRemote>
  return typeof face.status === "function" && typeof face.setEnabled === "function"
}

export async function loadFastModeStatus(
  request: Promise<RemoteResult<FastModeStatus>>,
): Promise<FastModeStatus | null> {
  try {
    const result = await request
    return result.ok ? result.value : null
  } catch {
    return null
  }
}

export type FastModeToggleOutcome =
  | { kind: "saved"; enabled: boolean }
  | { kind: "failed"; message: string }

export async function settleFastModeToggle(
  request: Promise<RemoteResult<boolean>>,
): Promise<FastModeToggleOutcome> {
  try {
    const result = await request
    return result.ok
      ? { kind: "saved", enabled: result.value }
      : { kind: "failed", message: result.error.message }
  } catch (error) {
    return { kind: "failed", message: error instanceof Error ? error.message : String(error) }
  }
}
