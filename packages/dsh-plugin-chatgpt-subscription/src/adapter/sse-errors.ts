import type { FetchFunction } from "@earendil-works/pi-ai"

const SUBSCRIPTION_CODE = /^(?:subscription_sharing_|chatpass_v2_)/u
const SSE_DATA = /^data:(\s*)(.*)$/u

function messageWithCode(code: unknown, message: unknown): string | undefined {
  if (typeof code !== "string" || !SUBSCRIPTION_CODE.test(code)) return undefined
  const text = typeof message === "string" ? message : ""
  return text.includes(code) ? text : `${code}: ${text}`
}

function rewriteErrorObject(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return error
  const record = error as Record<string, unknown>
  const message = messageWithCode(record.code, record.message)
  if (message === undefined) return error
  return { ...record, message }
}

function rewriteEvent(eventName: string | undefined, value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value
  const record = value as Record<string, unknown>
  let next: Record<string, unknown> = record
  const nestedError = typeof record.error === "object" && record.error !== null
  if (eventName === "error" && !nestedError) {
    const message = messageWithCode(record.code, record.message)
    if (message !== undefined) next = { ...next, message }
  }
  if (nestedError) {
    const error = rewriteErrorObject(record.error)
    if (error !== record.error) next = { ...next, error }
  }
  return next === record ? value : next
}

function rewriteSseLine(
  line: string,
  eventName: string | undefined,
): { readonly line: string; readonly eventName: string | undefined } {
  const clean = line.endsWith("\r") ? line.slice(0, -1) : line
  if (clean === "") return { line, eventName: undefined }
  if (clean.startsWith("event:")) {
    return { line, eventName: clean.slice(6).trimStart() }
  }
  const match = SSE_DATA.exec(clean)
  if (match === null) return { line, eventName }
  const [, spacing, payload] = match
  if (payload === undefined || payload.length === 0 || payload.trim() === "[DONE]") {
    return { line, eventName }
  }
  try {
    const parsed = JSON.parse(payload) as unknown
    const rewritten = rewriteEvent(eventName, parsed)
    if (rewritten === parsed) return { line, eventName }
    return { line: `data:${spacing ?? ""}${JSON.stringify(rewritten)}`, eventName }
  } catch {
    return { line, eventName }
  }
}

function rewriteSseBody(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let buffer = ""
  let eventName: string | undefined
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true })
        let newline = buffer.indexOf("\n")
        while (newline >= 0) {
          const line = buffer.slice(0, newline)
          buffer = buffer.slice(newline + 1)
          const result = rewriteSseLine(line, eventName)
          eventName = result.eventName
          controller.enqueue(encoder.encode(`${result.line}\n`))
          newline = buffer.indexOf("\n")
        }
      },
      flush(controller) {
        buffer += decoder.decode()
        if (buffer.length > 0) {
          controller.enqueue(encoder.encode(rewriteSseLine(buffer, eventName).line))
        }
      },
    }),
  )
}

export function subscriptionFetch(base: FetchFunction): FetchFunction {
  return async (input, init) => {
    const response = await base(input, init)
    const contentType = response.headers.get("content-type") ?? ""
    if (!contentType.toLowerCase().includes("text/event-stream") || response.body === null) {
      return response
    }
    const headers = new Headers(response.headers)
    headers.delete("content-length")
    return new Response(rewriteSseBody(response.body), {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}
