import type { RemoteResult } from "./types"

export interface FastModeStatus {
  supported: boolean
  enabled: boolean
}

export interface FastModeRemote {
  status(sessionId: string, model: string): Promise<RemoteResult<FastModeStatus>>
  setEnabled(sessionId: string, enabled: boolean): Promise<RemoteResult<boolean>>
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
