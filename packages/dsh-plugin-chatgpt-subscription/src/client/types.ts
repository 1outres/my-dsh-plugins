import type { ComponentType } from "react"
import type {
  HiddenModel,
  HiddenModelReason,
  ModelSummary,
  ModelsErrorCode,
  PendingSignIn,
  SignInAccount,
  SignInErrorCode,
  SubscriptionState,
  SubscriptionStatus,
} from "../contract"

export type {
  HiddenModel,
  HiddenModelReason,
  ModelSummary,
  ModelsErrorCode,
  PendingSignIn,
  SignInAccount,
  SignInErrorCode,
  SubscriptionState,
  SubscriptionStatus,
}

export interface RemoteFailureLike {
  readonly code: string
  readonly message: string
}

export type RemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: RemoteFailureLike }

export interface SubscriptionRemote {
  status(): Promise<RemoteResult<SubscriptionStatus>>
  startSignIn(account: SignInAccount): Promise<RemoteResult<SubscriptionStatus>>
  completeSignIn(callbackUrl: string): Promise<RemoteResult<SubscriptionStatus>>
  cancelSignIn(): Promise<RemoteResult<SubscriptionStatus>>
  signOut(): Promise<RemoteResult<SubscriptionStatus>>
  refreshModels(): Promise<RemoteResult<SubscriptionStatus>>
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
}

export interface SlotsService {
  inject(key: string, register: () => () => void): () => void
  register(options: SlotRegistration, component: ComponentType): () => void
}

export type Translate = (key: string, params?: Record<string, unknown>) => string

export interface LocaleService {
  register(namespace: string, dicts: Record<string, Record<string, string>>): () => void
  bind(namespace: string): Translate
}

export interface ClientScope {
  get(name: string): unknown
  effect(effect: () => (() => void) | undefined, label?: string): void
}

export interface ClientContext {
  effect(effect: () => (() => void) | undefined, label?: string): void
  get(name: string): unknown
  inject(deps: string[], callback: (scope: ClientScope) => void): void
  slots: SlotsService
  locale: LocaleService
  remote: RemoteService
}
