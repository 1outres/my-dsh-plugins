import type { LlmFailure, StreamChunk } from "@deepseek-ai/dsh-llm"
import { describe, expect, it } from "vitest"
import {
  mapFailureChunks,
  mapSubscriptionFailure,
  USAGE_LIMIT_CODE,
} from "../../src/adapter/failure-mapping"

const USAGE_URL = "https://chatgpt.com/settings/usage"

function failure(overrides: Partial<LlmFailure> = {}): LlmFailure {
  return {
    message: "chatgpt-subscription API error",
    code: "PI_AI_ERROR",
    ...overrides,
  }
}

describe("mapSubscriptionFailure", () => {
  it("maps the usage limit to a plugin-owned non-retried code with the usage link", () => {
    const mapped = mapSubscriptionFailure(
      failure({
        code: "RATE_LIMIT",
        status: 429,
        message:
          'chatgpt-subscription API error (429): {"error":{"code":"subscription_sharing_usage_limit_exceeded"}}',
      }),
    )
    expect(mapped.code).toBe(USAGE_LIMIT_CODE)
    expect(mapped.code).toBe("CHATGPT_USAGE_LIMIT")
    expect(mapped.message).toContain(USAGE_URL)
    expect(mapped.status).toBe(429)
  })

  it.each(["subscription_sharing_usage_unavailable", "subscription_sharing_user_unavailable"])(
    "keeps %s retryable as a server failure",
    (code) => {
      const mapped = mapSubscriptionFailure(
        failure({ code: "PI_AI_ERROR", message: `failed: ${code}`, status: 503 }),
      )
      expect(mapped.code).toBe("SERVER")
      expect(mapped.status).toBe(503)
    },
  )

  it.each([
    "subscription_sharing_user_not_eligible",
    "subscription_sharing_route_not_supported",
    "subscription_sharing_unsupported_capability",
    "chatpass_v2_scope_not_authorized",
    "chatpass_v2_invalid_authorization_context",
  ])("maps %s to a clear non-retried request failure", (code) => {
    const mapped = mapSubscriptionFailure(
      failure({ code: "AUTH", status: 403, message: `error: ${code}` }),
    )
    expect(mapped.code).toBe("INVALID_REQUEST")
    expect(mapped.message).not.toBe(`error: ${code}`)
  })

  it("asks the user to sign in again when the subscriber is invalid", () => {
    const mapped = mapSubscriptionFailure(
      failure({
        code: "AUTH",
        status: 401,
        message: "error: subscription_sharing_invalid_user",
      }),
    )
    expect(mapped.code).toBe("INVALID_CREDENTIAL")
    expect(mapped.message).toMatch(/sign in again/iu)
    expect(mapped.message).toMatch(/Settings/u)
  })

  it("asks the user to sign in again on a plain 401", () => {
    const mapped = mapSubscriptionFailure(
      failure({ code: "AUTH", status: 401, message: "unauthorized" }),
    )
    expect(mapped.code).toBe("INVALID_CREDENTIAL")
    expect(mapped.message).toMatch(/sign in again/iu)
  })

  it("keeps other failures unchanged", () => {
    const original = failure({
      code: "SERVER",
      status: 500,
      message: "boom",
      providerRetryAfterMs: 1000,
      requestId: "req_1" as never,
    })
    expect(mapSubscriptionFailure(original)).toBe(original)
  })

  it("keeps provider facts when it rewrites a failure", () => {
    const mapped = mapSubscriptionFailure(
      failure({
        code: "AUTH",
        status: 403,
        message: "subscription_sharing_user_not_eligible",
        providerRetryAfterMs: 2000,
        requestId: "req_2" as never,
      }),
    )
    expect(mapped.providerRetryAfterMs).toBe(2000)
    expect(mapped.requestId).toBe("req_2")
  })
})

describe("mapFailureChunks", () => {
  it("rewrites only the terminal error failure", async () => {
    const chunks: StreamChunk[] = [
      { type: "text-delta", index: 0, text: "hello" },
      {
        type: "finish",
        reason: {
          kind: "error",
          failure: failure({
            code: "AUTH",
            status: 403,
            message: "chatpass_v2_scope_not_authorized",
          }),
        },
        requestId: "req_3" as never,
      },
      {
        type: "finish",
        reason: { kind: "aborted", failure: failure({ code: "ABORTED" }) },
      },
    ]
    async function* source() {
      yield* chunks
    }
    const mapped: StreamChunk[] = []
    for await (const chunk of mapFailureChunks(source(), mapSubscriptionFailure)) {
      mapped.push(chunk)
    }
    expect(mapped[0]).toEqual(chunks[0])
    const errorFinish = mapped[1]
    expect(errorFinish).toMatchObject({
      type: "finish",
      requestId: "req_3",
      reason: { kind: "error", failure: { code: "INVALID_REQUEST" } },
    })
    expect(mapped[2]).toEqual(chunks[2])
  })
})
