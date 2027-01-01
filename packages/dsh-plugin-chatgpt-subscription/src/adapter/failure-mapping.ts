import type { LlmFailure, StreamChunk } from "@deepseek-ai/dsh-llm"

const USAGE_URL = "https://chatgpt.com/settings/usage"
const CODE_PATTERN = /\b(?:subscription_sharing_[a-z0-9_]+|chatpass_v2_[a-z0-9_]+)\b/u
export const USAGE_LIMIT_CODE = "CHATGPT_USAGE_LIMIT"

function codeOf(message: string): string | undefined {
  return CODE_PATTERN.exec(message)?.[0]
}

function withFailure(failure: LlmFailure, code: string, message: string): LlmFailure {
  return { ...failure, code, message }
}

function usageLimitMessage(message: string): string {
  return message.includes(USAGE_URL)
    ? message
    : `${message}\nCheck your ChatGPT usage: ${USAGE_URL}`
}

function signInAgainMessage(message: string): string {
  return `ChatGPT rejected the saved sign-in. Open Settings and sign in again under ChatGPT subscription. (${message})`
}

export function mapSubscriptionFailure(failure: LlmFailure): LlmFailure {
  const code = codeOf(failure.message)
  switch (code) {
    case "subscription_sharing_usage_limit_exceeded":
      return withFailure(failure, USAGE_LIMIT_CODE, usageLimitMessage(failure.message))
    case "subscription_sharing_usage_unavailable":
    case "subscription_sharing_user_unavailable":
      return withFailure(failure, "SERVER", failure.message)
    case "subscription_sharing_user_not_eligible":
      return withFailure(
        failure,
        "INVALID_REQUEST",
        `ChatGPT plan usage is not available for this ChatGPT account or workspace. ${failure.message}`,
      )
    case "subscription_sharing_route_not_supported":
      return withFailure(
        failure,
        "INVALID_REQUEST",
        `ChatGPT plan usage does not support this request route. ${failure.message}`,
      )
    case "subscription_sharing_unsupported_capability":
      return withFailure(
        failure,
        "INVALID_REQUEST",
        `ChatGPT plan usage does not support a feature in this request. ${failure.message}`,
      )
    case "subscription_sharing_invalid_user":
      return withFailure(failure, "INVALID_CREDENTIAL", signInAgainMessage(failure.message))
    default:
      break
  }
  if (code?.startsWith("chatpass_v2_")) {
    return withFailure(
      failure,
      "INVALID_REQUEST",
      `ChatGPT plan usage is not authorized for this client. ${failure.message}`,
    )
  }
  if (failure.status === 401) {
    return withFailure(failure, "INVALID_CREDENTIAL", signInAgainMessage(failure.message))
  }
  return failure
}

export async function* mapFailureChunks(
  chunks: AsyncIterable<StreamChunk>,
  map: (failure: LlmFailure) => LlmFailure,
): AsyncGenerator<StreamChunk> {
  for await (const chunk of chunks) {
    if (chunk.type === "finish" && chunk.reason.kind === "error") {
      yield {
        ...chunk,
        reason: { ...chunk.reason, failure: map(chunk.reason.failure) },
      }
      continue
    }
    yield chunk
  }
}
