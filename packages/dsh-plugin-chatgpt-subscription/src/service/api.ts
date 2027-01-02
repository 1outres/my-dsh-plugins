import type { AccountState, GrantRead } from "../account/state"
import type {
  ModelsErrorCode,
  PendingSignIn,
  Registration,
  SignInAccount,
  SignInErrorCode,
  SignInOutcome,
  SubscriptionState,
  SubscriptionStatus,
} from "../contract"
import type { CatalogSnapshot } from "../models/schema"
import type { AccountStore } from "../store/domain"

export interface FlowPort {
  pending(): PendingSignIn | null
  completing(): boolean
  error(): SignInErrorCode | null
  fail(code: SignInErrorCode): void
  start(account: SignInAccount): Promise<SignInOutcome>
  complete(callbackUrl: string): Promise<SignInOutcome>
  cancel(): Promise<void>
}

export interface CatalogPort {
  current(): CatalogSnapshot | undefined
  error(): ModelsErrorCode | null
  refresh(force: boolean): Promise<void>
  clear(): Promise<void>
}

export interface SubscriptionServiceDeps {
  readonly store: Pick<AccountStore, "registration" | "session">
  readonly account: AccountState
  readonly flow: FlowPort
  readonly catalog: CatalogPort
}

function stateOf(
  pending: PendingSignIn | null,
  completing: boolean,
  grant: GrantRead,
  expired: boolean,
): SubscriptionState {
  if (pending !== null || completing) return "signing-in"
  if (grant.kind === "valid") return "signed-in"
  if (grant.kind === "invalid") return "sign-in-expired"
  return expired ? "sign-in-expired" : "signed-out"
}

export async function subscriptionStatus(
  deps: SubscriptionServiceDeps,
): Promise<SubscriptionStatus> {
  let storageFailed = false
  let registration: Registration | undefined
  try {
    registration = await deps.store.registration()
  } catch {
    storageFailed = true
  }
  let grant: GrantRead
  try {
    grant = await deps.account.grant()
  } catch {
    grant = { kind: "unavailable" }
  }
  if (grant.kind === "unavailable") storageFailed = true
  if (deps.account.storageFailed()) storageFailed = true
  let session = { expired: false, revocationUnconfirmed: false }
  try {
    session = await deps.store.session()
  } catch {
    storageFailed = true
  }
  const pending = deps.flow.pending()
  const completing = deps.flow.completing()
  const snapshot = deps.catalog.current()
  const invalid = grant.kind === "invalid"
  const validGrant = grant.kind === "valid" ? grant.grant : undefined
  return {
    state: stateOf(pending, completing, grant, session.expired),
    email: validGrant !== undefined ? validGrant.email : (registration?.email ?? null),
    pending,
    completing,
    hasSavedAccount: validGrant !== undefined || registration !== undefined,
    models:
      snapshot === undefined
        ? []
        : snapshot.models.map((model) => ({ id: model.id, name: model.name })),
    hiddenModels:
      snapshot === undefined
        ? []
        : snapshot.hidden.map((model) => ({
            id: model.id,
            name: model.name,
            reason: model.reason,
          })),
    modelsError: deps.catalog.error(),
    lastError: storageFailed
      ? "storage-failed"
      : (deps.flow.error() ?? (invalid ? "stored-sign-in-invalid" : null)),
    notice: session.revocationUnconfirmed ? "revocation-unconfirmed" : null,
  }
}

export async function startSubscriptionSignIn(
  deps: SubscriptionServiceDeps,
  account: unknown,
): Promise<SubscriptionStatus> {
  if (account !== "saved" && account !== "new") {
    deps.flow.fail("invalid-request")
    return subscriptionStatus(deps)
  }
  try {
    await deps.flow.start(account)
  } catch {
    deps.flow.fail("sign-in-failed")
  }
  return subscriptionStatus(deps)
}

export async function completeSubscriptionSignIn(
  deps: SubscriptionServiceDeps,
  callbackUrl: unknown,
): Promise<SubscriptionStatus> {
  if (typeof callbackUrl !== "string") {
    deps.flow.fail("invalid-request")
    return subscriptionStatus(deps)
  }
  try {
    await deps.flow.complete(callbackUrl)
  } catch {
    deps.flow.fail("sign-in-failed")
  }
  return subscriptionStatus(deps)
}

export async function cancelSubscriptionSignIn(
  deps: SubscriptionServiceDeps,
): Promise<SubscriptionStatus> {
  await deps.flow.cancel()
  return subscriptionStatus(deps)
}

export async function signOutSubscription(
  deps: SubscriptionServiceDeps,
): Promise<SubscriptionStatus> {
  let failure: unknown
  const signingOut = deps.account.signOut()
  try {
    await deps.flow.cancel()
  } catch (error) {
    failure = error
  }
  try {
    await signingOut
  } catch (error) {
    failure ??= error
  }
  if (failure !== undefined) deps.flow.fail("storage-failed")
  return subscriptionStatus(deps)
}

export async function refreshSubscriptionModels(
  deps: SubscriptionServiceDeps,
): Promise<SubscriptionStatus> {
  await deps.catalog.refresh(true)
  return subscriptionStatus(deps)
}
