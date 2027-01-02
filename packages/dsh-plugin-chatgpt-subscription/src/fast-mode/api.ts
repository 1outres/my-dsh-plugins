import type { FastModeStatus } from "./contract"
import type { FastModeStore } from "./store"

export interface FastModeApiDeps {
  store: FastModeStore
  supports(model: string): Promise<boolean>
}

export async function fastModeStatus(
  deps: FastModeApiDeps,
  sessionId: string,
  model: string,
): Promise<FastModeStatus> {
  return { supported: await deps.supports(model), enabled: deps.store.enabled(sessionId) }
}

export async function saveFastMode(
  deps: FastModeApiDeps,
  sessionId: string,
  enabled: boolean,
): Promise<boolean> {
  await deps.store.setEnabled(sessionId, enabled)
  return enabled
}
