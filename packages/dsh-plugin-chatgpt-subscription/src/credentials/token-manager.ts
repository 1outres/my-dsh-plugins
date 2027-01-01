import { LlmError } from "@deepseek-ai/dsh-llm"
import type { AccountState } from "../account/state"
import { INVALID_GRANT_MESSAGE, MISSING_SIGN_IN_MESSAGE } from "../contract"
import type { TokenRequestError } from "../oauth/token"

function missingCredentialError(): LlmError {
  return new LlmError(MISSING_SIGN_IN_MESSAGE, "MISSING_CREDENTIAL")
}

function invalidCredentialError(): LlmError {
  return new LlmError(INVALID_GRANT_MESSAGE, "INVALID_CREDENTIAL")
}

function retryableError(error: TokenRequestError): LlmError {
  const code = error.network ? "TRANSPORT" : error.status === 429 ? "RATE_LIMIT" : "SERVER"
  return new LlmError(
    `ChatGPT subscription token refresh failed; try again. (${error.message})`,
    code,
    {
      cause: error,
      ...(error.status === undefined ? {} : { status: error.status }),
    },
  )
}

export class TokenManager {
  private inflight: { epoch: number; promise: Promise<string> } | undefined

  constructor(private readonly account: AccountState) {}

  accessToken(): Promise<string> {
    const epoch = this.account.epoch()
    if (this.inflight?.epoch === epoch) return this.inflight.promise
    const promise = this.resolve()
    const entry = { epoch, promise }
    this.inflight = entry
    const clear = () => {
      if (this.inflight === entry) this.inflight = undefined
    }
    promise.then(clear, clear)
    return promise
  }

  private async resolve(): Promise<string> {
    const outcome = await this.account.accessToken()
    switch (outcome.kind) {
      case "token":
        return outcome.accessToken
      case "missing":
      case "terminal":
        throw missingCredentialError()
      case "invalid":
        throw invalidCredentialError()
      case "storage-failed":
        throw new LlmError(
          "The Host could not update the saved ChatGPT sign-in. Open Settings and try again.",
          "SERVER",
        )
      case "retryable":
        throw retryableError(outcome.error)
    }
  }
}
