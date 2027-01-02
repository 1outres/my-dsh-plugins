import type { CodexUsageState, UsageErrorCode, UsageNotice } from "../shared/contract"

export const NAMESPACE = "chatgpt-usage"
export const FOOTER_SLOT = "sidebar.footer.action"
export const FOOTER_ID = "chatgpt-usage"
export const FOOTER_ORDER = 11
export const SECTION_ORDER = 66
export const USAGE_PAGE_URL = "https://chatgpt.com/settings/usage"

export const STATE_KEYS: Record<CodexUsageState, string> = {
  "codex-not-found": "state.codexNotFound",
  "codex-unsupported": "state.codexUnsupported",
  "signed-out": "state.signedOut",
  "signing-in": "state.signingIn",
  loading: "state.loading",
  ready: "state.ready",
  error: "state.error",
}

export const SETTINGS_STATE_KEYS: Record<CodexUsageState, string> = {
  ...STATE_KEYS,
  "codex-not-found": "settings.state.codexNotFound",
  "codex-unsupported": "settings.state.codexUnsupported",
  "signed-out": "settings.state.signedOut",
  "signing-in": "settings.state.signingIn",
}

export const ERROR_KEYS: Record<UsageErrorCode, string> = {
  "codex-not-found": "state.codexNotFound",
  "codex-unsupported": "state.codexUnsupported",
  "protocol-error": "error.protocol",
  timeout: "error.timeout",
  "process-exited": "error.processExited",
  "invalid-response": "error.invalidResponse",
  "process-failed": "error.processFailed",
  "setup-failed": "error.setupFailed",
  "read-failed": "error.readFailed",
  "login-failed": "error.loginFailed",
  "login-timed-out": "error.loginTimedOut",
  "logout-failed": "error.logoutFailed",
}

export const NOTICE_KEYS: Record<UsageNotice, string> = {
  "logout-failed": "notice.logoutFailed",
}
