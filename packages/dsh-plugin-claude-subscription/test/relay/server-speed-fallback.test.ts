import { afterEach, describe, expect, it, vi } from "vitest"
import {
  anthropicError,
  completeStream,
  MESSAGE_START,
  type PeerReply,
  post,
  RelayHarness,
  replyStatus,
  replyStream,
} from "../support/relay-peers"

const harness = new RelayHarness()

afterEach(() => harness.dispose())

const CONSUMED = "DSH_MODEL_ADMISSION_CONSUMED"

const FAST_BODY = JSON.stringify({
  model: "claude-opus-5-5",
  messages: [{ role: "user", content: [{ type: "text", text: "go" }] }],
  speed: "fast",
})

const STANDARD_BODY = JSON.stringify({
  model: "claude-opus-5-5",
  messages: [{ role: "user", content: [{ type: "text", text: "go" }] }],
})

function isFast(body: Buffer): boolean {
  try {
    return JSON.parse(body.toString())?.speed === "fast"
  } catch {
    return false
  }
}

function slowPeer(status: number): PeerReply {
  return (call, response) => {
    if (!isFast(call.body)) return replyStream(response)
    replyStatus(response, status, anthropicError("slow down"), { "Request-Id": "req_fast" })
  }
}

function denial(result: { status: number | null; body: Buffer }): void {
  expect(result.status).toBe(400)
  expect(result.body.toString()).toContain(CONSUMED)
}

describe("a standard speed retry after a fast mode rejection", () => {
  it.each([429, 529])("is admitted once after a %d", async (status) => {
    const peer = await harness.httpPeer(slowPeer(status))
    const relay = await harness.relay(peer.url, { allowSpeedFallback: true })

    const first = await post(relay, { body: FAST_BODY })
    const second = await post(relay, { body: STANDARD_BODY })

    expect(first.status).toBe(status)
    expect(second.status).toBe(200)
    expect(second.body.toString()).toBe(completeStream())
    expect(peer.calls).toHaveLength(2)
    expect(JSON.parse(peer.calls[1]?.body.toString() ?? "").speed).toBeUndefined()
    expect(relay.used).toBe(true)
    expect(relay.denied).toBe(0)
    expect(relay.status).toBe(200)
    expect(relay.requestId).not.toBe("req_fast")
    expect(relay.failure).toBeNull()
    expect(relay.capture.complete).toBe(true)
    expect(relay.capture.message?.id).toBe("first")
  })

  it("keeps the final answer's request id and rate limit", async () => {
    const peer = await harness.httpPeer(async (call, response) => {
      if (!isFast(call.body)) {
        response.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Request-Id": "req_standard",
          "anthropic-ratelimit-unified-status": "allowed",
          "anthropic-ratelimit-unified-reset": "1795431600",
        })
        response.end(completeStream())
        return
      }
      replyStatus(response, 429, anthropicError("slow down"), { "Request-Id": "req_fast" })
    })
    const relay = await harness.relay(peer.url, { allowSpeedFallback: true })
    await post(relay, { body: FAST_BODY })
    await post(relay, { body: STANDARD_BODY })

    expect(relay.requestId).toBe("req_standard")
    expect(relay.rateLimit?.status).toBe("allowed")
    expect(relay.errorText()).toBe("")
  })

  it("is refused after any other status", async () => {
    const peer = await harness.httpPeer(async (call, response) => {
      if (!isFast(call.body)) return replyStream(response)
      replyStatus(response, 400, anthropicError("bad request"))
    })
    const relay = await harness.relay(peer.url, { allowSpeedFallback: true })

    await post(relay, { body: FAST_BODY })
    denial(await post(relay, { body: STANDARD_BODY }))

    expect(peer.calls).toHaveLength(1)
    expect(relay.denied).toBe(1)
  })

  it("is refused when the option is off", async () => {
    const peer = await harness.httpPeer(slowPeer(429))
    const relay = await harness.relay(peer.url, { allowSpeedFallback: false })

    await post(relay, { body: FAST_BODY })
    denial(await post(relay, { body: STANDARD_BODY }))

    expect(peer.calls).toHaveLength(1)
    expect(relay.denied).toBe(1)
  })

  it("is refused when the first request was not fast mode", async () => {
    const peer = await harness.httpPeer((_, response) =>
      replyStatus(response, 429, anthropicError("slow down")),
    )
    const relay = await harness.relay(peer.url, { allowSpeedFallback: true })

    await post(relay, { body: STANDARD_BODY })
    denial(await post(relay, { body: STANDARD_BODY }))

    expect(peer.calls).toHaveLength(1)
  })

  it.each([
    [
      "a different field",
      JSON.stringify({ model: "claude-opus-5-5", messages: [], speed: "fast" }),
    ],
    [
      "the speed field at standard",
      JSON.stringify({ ...JSON.parse(STANDARD_BODY), speed: "standard" }),
    ],
    ["no JSON at all", "not JSON"],
  ])("is refused for %s", async (_label, body) => {
    const peer = await harness.httpPeer(slowPeer(429))
    const relay = await harness.relay(peer.url, { allowSpeedFallback: true })

    await post(relay, { body: FAST_BODY })
    denial(await post(relay, { body }))

    expect(peer.calls).toHaveLength(1)
  })

  it("is allowed only once", async () => {
    const peer = await harness.httpPeer(slowPeer(429))
    const relay = await harness.relay(peer.url, { allowSpeedFallback: true })

    await post(relay, { body: FAST_BODY })
    expect((await post(relay, { body: STANDARD_BODY })).status).toBe(200)
    denial(await post(relay, { body: STANDARD_BODY }))

    expect(peer.calls).toHaveLength(2)
    expect(relay.denied).toBe(1)
  })

  it("does not deny a parallel request that arrives before the first answer", async () => {
    const peer = await harness.httpPeer(async (call, response) => {
      if (isFast(call.body)) {
        await new Promise((resolve) => setTimeout(resolve, 80))
        replyStatus(response, 429, anthropicError("slow down"))
        return
      }
      replyStream(response)
    })
    const relay = await harness.relay(peer.url, { allowSpeedFallback: true })

    const first = post(relay, { body: FAST_BODY })
    await vi.waitFor(() => expect(peer.calls).toHaveLength(1))
    const second = post(relay, { body: STANDARD_BODY })

    expect((await first).status).toBe(429)
    expect((await second).status).toBe(200)
    expect(relay.denied).toBe(0)
    expect(relay.capture.complete).toBe(true)
  })

  it("keeps the first capture when the fallback is denied", async () => {
    const peer = await harness.httpPeer((_, response) => replyStream(response))
    const relay = await harness.relay(peer.url, { allowSpeedFallback: true })

    await post(relay)
    denial(await post(relay, { body: STANDARD_BODY }))

    expect(relay.capture.complete).toBe(true)
    expect(relay.capture.message).toMatchObject({
      id: MESSAGE_START.message.id,
      role: MESSAGE_START.message.role,
      model: MESSAGE_START.message.model,
    })
  })
})
