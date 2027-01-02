import type { ComponentType } from "react"
import type { UsageStatus, UsageStreamState } from "../shared/contract"

export type Translate = (key: string, params?: Record<string, unknown>) => string

export interface UsageState {
  connected: boolean
  status: UsageStatus | null
}

export interface UsageStore {
  getSnapshot(): UsageState
  subscribe(listener: () => void): () => void
  receive(item: UsageStreamState): void
  receiveStatus(status: UsageStatus | null): void
  reset(): void
}

export interface UsageStreamHandle extends AsyncIterable<UsageStreamState> {
  dispose(): void
}

export type RemoteUsageResult<T> =
  | { ok: true; value: T }
  | { ok: false; error?: { message?: string } }

export interface UsageRemote {
  snapshots(): UsageStreamHandle
  refresh(): Promise<RemoteUsageResult<UsageStatus | null>>
  openPopover(): Promise<RemoteUsageResult<UsageStatus | null>>
  startLogin(): Promise<RemoteUsageResult<UsageStatus | null>>
  cancelLogin(): Promise<RemoteUsageResult<UsageStatus | null>>
  logout(): Promise<RemoteUsageResult<UsageStatus | null>>
}

export interface RemoteService {
  $mount(contribution: unknown): Promise<() => Promise<void>>
}

export interface SlotRegistration {
  name: string
  id?: string
  order?: number
  label?: string | (() => string)
  locale?: string
  inject?: () => Record<string, unknown>
}

export interface SlotsService {
  inject(key: string, register: () => () => void): () => void
  register<P>(options: SlotRegistration, component: ComponentType<P>): () => void
}

export interface LocaleService {
  register(namespace: string, dicts: Record<string, Record<string, string>>): () => void
  bind(namespace: string): Translate
}

export interface SettingsNavigation {
  open(target: { section: string }): void
}

export interface ClientContext {
  effect(effect: () => (() => void) | undefined, label?: string): void
  get(name: string): unknown
  slots: SlotsService
  locale: LocaleService
  remote: RemoteService
}

export type UsageActionResult =
  | { ok: true; status: UsageStatus | null }
  | { ok: false; message: string }

export interface UsageBridge {
  store: UsageStore
  refresh(): Promise<UsageActionResult>
  openPopover(): Promise<UsageActionResult>
  startLogin(): Promise<UsageActionResult>
  cancelLogin(): Promise<UsageActionResult>
  logout(): Promise<UsageActionResult>
  dispose(): void
}
