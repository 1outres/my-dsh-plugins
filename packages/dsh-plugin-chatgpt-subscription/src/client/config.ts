import type {
  HiddenModelReason,
  ModelsErrorCode,
  SignInErrorCode,
  SubscriptionNotice,
  SubscriptionState,
} from "../contract"

export const NAMESPACE = "chatgpt-subscription"
export const SECTION_ORDER = 65
export const POLL_INTERVAL_MS = 2000

export const STATE_KEYS: Record<SubscriptionState, string> = {
  "signed-out": "statusSignedOut",
  "signing-in": "statusSigningIn",
  "signed-in": "statusSignedIn",
  "sign-in-expired": "statusSignInExpired",
}

export const SIGN_IN_ERROR_KEYS: Record<SignInErrorCode, string> = {
  "invalid-request": "errorInvalidRequest",
  "no-saved-account": "errorNoSavedAccount",
  "no-pending-sign-in": "errorNoPendingSignIn",
  "attempt-expired": "errorAttemptExpired",
  "callback-invalid": "errorCallbackInvalid",
  "state-mismatch": "errorStateMismatch",
  "authorization-denied": "errorAuthorizationDenied",
  "registration-incomplete": "errorRegistrationIncomplete",
  "client-id-mismatch": "errorClientIdMismatch",
  "account-mismatch": "errorAccountMismatch",
  "token-exchange-failed": "errorTokenExchangeFailed",
  "invalid-id-token": "errorInvalidIdToken",
  "plan-not-granted": "errorPlanNotGranted",
  "storage-failed": "errorStorageFailed",
  "sign-in-failed": "errorSignInFailed",
  "stored-sign-in-invalid": "errorStoredSignInInvalid",
}

export const MODELS_ERROR_KEYS: Record<ModelsErrorCode, string> = {
  "models-refresh-failed": "errorModelsRefreshFailed",
}

export const SUBSCRIPTION_NOTICE_KEYS: Record<SubscriptionNotice, string> = {
  "revocation-unconfirmed": "noticeRevocationUnconfirmed",
}

export const HIDDEN_REASON_KEYS: Record<HiddenModelReason, string> = {
  "unknown-context-window": "hiddenUnknownContextWindow",
  "unknown-reasoning-levels": "hiddenUnknownReasoningLevels",
}
