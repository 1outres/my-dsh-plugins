export type CodexErrorCode =
  | "codex-not-found"
  | "codex-unsupported"
  | "cancelled"
  | "not-signed-in"
  | "protocol-error"
  | "timeout"
  | "process-exited"
  | "invalid-response"
  | "process-failed"
  | "setup-failed"
  | "read-failed"
  | "login-failed"
  | "login-timed-out"
  | "logout-failed"

export class CodexError extends Error {
  readonly code: CodexErrorCode

  constructor(code: CodexErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "CodexError"
    this.code = code
  }
}
