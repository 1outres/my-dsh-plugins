import type { FastModeStatus } from "../fast-mode/contract"

export const FAST_MODE_REGISTRY_SERVICE = "modelPickerFastModeRegistry"

export type FastModeRemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }

export interface FastModeRemote {
  status(sessionId: string, model: string): Promise<FastModeRemoteResult<FastModeStatus>>
  setEnabled(sessionId: string, enabled: boolean): Promise<FastModeRemoteResult<boolean>>
}

export interface FastModeRegistryService {
  register(registration: { readonly provider: string; readonly remote: FastModeRemote }): () => void
}

export function isFastModeRemote(value: unknown): value is FastModeRemote {
  if (typeof value !== "object" || value === null) return false
  const face = value as Partial<FastModeRemote>
  return typeof face.status === "function" && typeof face.setEnabled === "function"
}

export function isFastModeRegistry(value: unknown): value is FastModeRegistryService {
  if (typeof value !== "object" || value === null) return false
  const face = value as Partial<FastModeRegistryService>
  return typeof face.register === "function"
}
