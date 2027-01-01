import type { FetchFunction } from "@earendil-works/pi-ai"
import { describe, expect, it, vi } from "vitest"
import { subscriptionFetch } from "../../src/adapter/sse-errors"

const CODE = "subscription_sharing_usage_limit_exceeded"
const encoder = new TextEncoder()

function count(text: string): number {
  return text.split(CODE).length - 1
}

function sseResponse(chunks: readonly (string | Uint8Array)[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk)
      }
      controller.close()
    },
  })
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  })
}

function fetchReturning(response: Response): FetchFunction {
  return async () => response
}

async function read(fetch: FetchFunction, input: string, init?: RequestInit): Promise<string> {
  const response = await fetch(input, init)
  return response.text()
}

function dataValues(text: string): Record<string, unknown>[] {
  const values: Record<string, unknown>[] = []
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:")) continue
    const payload = line.slice(5).trim()
    if (payload === "" || payload === "[DONE]") continue
    values.push(JSON.parse(payload) as Record<string, unknown>)
  }
  return values
}

describe("subscription fetch", () => {
  it("adds the code to a flat error event message", async () => {
    const input = `event: error\ndata: {"type":"error","code":"${CODE}","message":"limit reached"}\n\n`
    const output = await read(
      subscriptionFetch(fetchReturning(sseResponse([input]))),
      "http://127.0.0.1:1455/v1",
    )
    expect(dataValues(output)[0]?.message).toBe(`${CODE}: limit reached`)
    expect(count(String(dataValues(output)[0]?.message))).toBe(1)
  })

  it("adds the code to an error object under a type error event", async () => {
    const input = `event: error\ndata: {"type":"error","error":{"code":"${CODE}","message":"limit reached"}}\n\n`
    const output = await read(
      subscriptionFetch(fetchReturning(sseResponse([input]))),
      "http://127.0.0.1:1455/v1",
    )
    const value = dataValues(output)[0] as { error?: { message?: string } }
    expect(value.error?.message).toBe(`${CODE}: limit reached`)
    expect(count(String(value.error?.message))).toBe(1)
  })

  it("adds the code to an error object without a type", async () => {
    const input = `event: error\ndata: {"error":{"code":"${CODE}","message":"limit reached"}}\n\n`
    const output = await read(
      subscriptionFetch(fetchReturning(sseResponse([input]))),
      "http://127.0.0.1:1455/v1",
    )
    const value = dataValues(output)[0] as { error?: { message?: string } }
    expect(value.error?.message).toBe(`${CODE}: limit reached`)
    expect(count(String(value.error?.message))).toBe(1)
  })

  it("leaves a response failed event unchanged", async () => {
    const input = `event: response.failed\ndata: {"type":"response.failed","response":{"id":"resp_1","status":"failed","error":{"code":"${CODE}","message":"limit reached"}}}\n\n`
    const output = await read(
      subscriptionFetch(fetchReturning(sseResponse([input]))),
      "http://127.0.0.1:1455/v1",
    )
    expect(output).toBe(input)
  })

  it("leaves a top-level error event without the error event name unchanged", async () => {
    const input = `data: {"type":"error","code":"${CODE}","message":"limit reached"}\n\n`
    const output = await read(
      subscriptionFetch(fetchReturning(sseResponse([input]))),
      "http://127.0.0.1:1455/v1",
    )
    expect(output).toBe(input)
  })

  it("does not add the code when the message already contains it", async () => {
    const input = `event: error\ndata: {"type":"error","code":"${CODE}","message":"${CODE}: limit reached"}\n\n`
    const output = await read(
      subscriptionFetch(fetchReturning(sseResponse([input]))),
      "http://127.0.0.1:1455/v1",
    )
    expect(output).toBe(input)
    expect(count(String(dataValues(output)[0]?.message))).toBe(1)
  })

  it("keeps the stream intact at every byte split and with one byte chunks", async () => {
    const input = [
      'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1"}}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"こんにちは😀"}\n\n',
      `event: error\ndata: {"type":"error","code":"${CODE}","message":"limit reached こんにちは😀"}\n\n`,
    ].join("")
    const expected = await read(
      subscriptionFetch(fetchReturning(sseResponse([input]))),
      "http://127.0.0.1:1455/v1",
    )
    const bytes = encoder.encode(input)
    for (let split = 1; split < bytes.length; split += 1) {
      const output = await read(
        subscriptionFetch(fetchReturning(sseResponse([bytes.slice(0, split), bytes.slice(split)]))),
        "http://127.0.0.1:1455/v1",
      )
      expect(output).toBe(expected)
    }
    const oneByte = await read(
      subscriptionFetch(
        fetchReturning(sseResponse(Array.from(bytes, (byte) => new Uint8Array([byte])))),
      ),
      "http://127.0.0.1:1455/v1",
    )
    expect(oneByte).toBe(expected)
    expect(expected).toContain("こんにちは😀")
    const last = dataValues(expected).at(-1)
    expect(count(String(last?.message))).toBe(1)
  })

  it("returns a non-SSE response unchanged", async () => {
    const response = new Response('{"ok":true}', {
      status: 200,
      headers: { "content-type": "application/json" },
    })
    const fetch = subscriptionFetch(fetchReturning(response))
    expect(await fetch("http://127.0.0.1:1455/v1", {})).toBe(response)
  })

  it("propagates stream cancellation to the source", async () => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1"}}\n\n',
          ),
        )
      },
      cancel() {
        cancelled = true
      },
    })
    const response = new Response(body, {
      headers: { "content-type": "text/event-stream" },
    })
    const result = await subscriptionFetch(fetchReturning(response))("http://127.0.0.1:1455/v1", {})
    const reader = result.body?.getReader()
    if (reader === undefined) throw new Error("missing body")
    await reader.read()
    await reader.cancel()
    await vi.waitFor(() => expect(cancelled).toBe(true))
  })

  it("passes the abort signal to the base fetch and surfaces an aborted stream", async () => {
    const controller = new AbortController()
    let received: AbortSignal | null | undefined
    const base: FetchFunction = async (_input, init) => {
      received = init?.signal
      const body = new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(
            encoder.encode(
              'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1"}}\n\n',
            ),
          )
          init?.signal?.addEventListener("abort", () => {
            streamController.error(new DOMException("Aborted", "AbortError"))
          })
        },
      })
      return new Response(body, {
        headers: { "content-type": "text/event-stream" },
      })
    }
    const result = await subscriptionFetch(base)("http://127.0.0.1:1455/v1", {
      signal: controller.signal,
    })
    expect(received).toBe(controller.signal)
    const reader = result.body?.getReader()
    if (reader === undefined) throw new Error("missing body")
    await reader.read()
    const drain = (async () => {
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) return
      }
    })()
    controller.abort()
    await expect(drain).rejects.toThrow()
  })
})
