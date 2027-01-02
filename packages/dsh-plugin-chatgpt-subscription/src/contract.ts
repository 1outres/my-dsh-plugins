export const PROVIDER_ID = "chatgpt-subscription"
export const DISPLAY_NAME = "ChatGPT Subscription"
export const SERVICE_NAME = "chatgptSubscription"
export const PACKAGE_NAME = "@loutres/dsh-plugin-chatgpt-subscription"

export const AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize"
export const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token"
export const REVOCATION_URL = "https://auth.openai.com/api/accounts/oauth/revoke"
export const JWKS_URL = "https://auth.openai.com/.well-known/jwks.json"
export const ISSUER = "https://auth.openai.com"
export const RESOURCE = "https://api.openai.com/v1"
export const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
export const REQUIRED_SCOPE = "chatgpt.tokens.use.direct"
export const REDIRECT_HOST = "127.0.0.1"
export const REDIRECT_PORT = 1455
export const REDIRECT_PATH = "/auth/callback"
export const REDIRECT_URI = `http://${REDIRECT_HOST}:${REDIRECT_PORT}${REDIRECT_PATH}`
export const DYNAMIC_CLIENT_ID = "dynamic_agent_client"
export const AGENT_NAME_HINT = "dsh-plugin-chatgpt-subscription"
export const MODELS_URL = "https://api.openai.com/v1/models"
export const CHATGPT_SETTINGS_URL = "https://chatgpt.com/settings"

export const ATTEMPT_TTL_MS = 30 * 60 * 1000
export const REFRESH_MARGIN_MS = 180 * 1000
export const CATALOG_MAX_AGE_MS = 5 * 60 * 1000

export const MISSING_SIGN_IN_MESSAGE =
  "ChatGPT subscription is not signed in. Open Settings and sign in under ChatGPT subscription."

export const INVALID_GRANT_MESSAGE =
  "The saved ChatGPT subscription sign-in is invalid. Open Settings and sign in again under ChatGPT subscription."

export const SIGN_IN_ERROR_CODES = [
  "invalid-request",
  "no-saved-account",
  "no-pending-sign-in",
  "attempt-expired",
  "callback-invalid",
  "state-mismatch",
  "authorization-denied",
  "registration-incomplete",
  "client-id-mismatch",
  "account-mismatch",
  "token-exchange-failed",
  "invalid-id-token",
  "plan-not-granted",
  "storage-failed",
  "sign-in-failed",
  "stored-sign-in-invalid",
] as const

export type SignInErrorCode = (typeof SIGN_IN_ERROR_CODES)[number]

export const MODELS_ERROR_CODES = ["models-refresh-failed"] as const

export type ModelsErrorCode = (typeof MODELS_ERROR_CODES)[number]

export const SUBSCRIPTION_NOTICES = ["revocation-unconfirmed"] as const

export type SubscriptionNotice = (typeof SUBSCRIPTION_NOTICES)[number]

export type SignInAccount = "saved" | "new"

export type SubscriptionState = "signed-out" | "signing-in" | "signed-in" | "sign-in-expired"

export type HiddenModelReason = "unknown-context-window" | "unknown-reasoning-levels"

export interface PendingSignIn {
  readonly authorizeUrl: string
  readonly listening: boolean
  readonly expiresAt: number
}

export interface ModelSummary {
  readonly id: string
  readonly name: string
}

export interface HiddenModel {
  readonly id: string
  readonly name: string
  readonly reason: HiddenModelReason
}

export interface SubscriptionStatus {
  readonly state: SubscriptionState
  readonly email: string | null
  readonly pending: PendingSignIn | null
  readonly completing: boolean
  readonly hasSavedAccount: boolean
  readonly models: readonly ModelSummary[]
  readonly hiddenModels: readonly HiddenModel[]
  readonly modelsError: ModelsErrorCode | null
  readonly lastError: SignInErrorCode | null
  readonly notice: SubscriptionNotice | null
}

export interface ChatGPTSubscriptionRemoteApi {
  status(): Promise<SubscriptionStatus>
  startSignIn(account: SignInAccount): Promise<SubscriptionStatus>
  completeSignIn(callbackUrl: string): Promise<SubscriptionStatus>
  cancelSignIn(): Promise<SubscriptionStatus>
  signOut(): Promise<SubscriptionStatus>
  refreshModels(): Promise<SubscriptionStatus>
}

export interface Registration {
  readonly clientId: string
  readonly subject: string
  readonly email: string | null
}

export interface Grant {
  readonly accessToken: string
  readonly refreshToken: string
  readonly clientId: string
  readonly subject: string
  readonly email: string | null
  readonly idToken?: string
  readonly expiresAt: number
  readonly scopes: readonly string[]
}

export interface TokenSet {
  readonly accessToken: string
  readonly refreshToken?: string
  readonly idToken?: string
  readonly expiresAt: number
  readonly scopes: readonly string[]
}

export interface ExchangeTokens extends TokenSet {
  readonly refreshToken: string
  readonly idToken: string
}

export interface IdTokenClaims {
  readonly sub: string
  readonly email: string | null
  readonly iss: string
  readonly aud: string | readonly string[]
  readonly exp: number
  readonly iat: number
  readonly nonce: string
}

export interface AttemptSecrets {
  readonly state: string
  readonly nonce: string
  readonly verifier: string
  readonly challenge: string
}

export interface LoopbackHandle {
  readonly port: number
  readonly listening: boolean
  close(): Promise<void>
}

export type SignInOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: SignInErrorCode }
