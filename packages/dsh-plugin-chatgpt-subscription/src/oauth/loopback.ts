import { createServer } from "node:http"
import type { LoopbackHandle } from "../contract"

export const CALLBACK_TIMEOUT_MS = 30_000

export interface LoopbackOptions {
  readonly host: string
  readonly port: number
  readonly path: string
  readonly onCallback: (url: string) => Promise<boolean> | boolean
  readonly callbackTimeoutMs?: number
}

const SUCCESS_PAGE =
  '<!doctype html><meta charset="utf-8"><title>ChatGPT subscription</title><p>Sign-in complete. You can close this tab and return to DeepSeek Harness.</p>'
const FAILURE_PAGE =
  '<!doctype html><meta charset="utf-8"><title>ChatGPT subscription</title><p>The sign-in did not finish. Look at DeepSeek Harness for details.</p>'

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("callback timeout")), timeoutMs)
    timer.unref?.()
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

export async function startLoopback(options: LoopbackOptions): Promise<LoopbackHandle> {
  let actualPort = options.port
  let closed = false
  let activeResponses = 0
  const timeoutMs = options.callbackTimeoutMs ?? CALLBACK_TIMEOUT_MS
  const server = createServer((request, response) => {
    try {
      if (request.method !== "GET") {
        response.writeHead(404)
        response.end()
        return
      }
      let url: URL
      try {
        url = new URL(request.url ?? "/", `http://${options.host}:${actualPort}`)
      } catch {
        response.writeHead(400, { "content-type": "text/html; charset=utf-8" })
        response.end(FAILURE_PAGE)
        return
      }
      if (url.pathname !== options.path) {
        response.writeHead(404)
        response.end()
        return
      }
      activeResponses += 1
      void withTimeout(
        Promise.resolve().then(() => options.onCallback(url.toString())),
        timeoutMs,
      )
        .then((success) => success)
        .catch(() => false)
        .then((success) => {
          if (response.headersSent) return
          response.writeHead(success ? 200 : 400, {
            "content-type": "text/html; charset=utf-8",
            connection: "close",
          })
          response.end(success ? SUCCESS_PAGE : FAILURE_PAGE)
        })
        .finally(() => {
          activeResponses -= 1
        })
    } catch {
      if (!response.headersSent) {
        response.writeHead(400, { "content-type": "text/html; charset=utf-8" })
      }
      response.end(FAILURE_PAGE)
    }
  })
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening)
      reject(error)
    }
    const onListening = () => {
      server.off("error", onError)
      resolve()
    }
    server.once("error", onError)
    server.once("listening", onListening)
    server.listen(options.port, options.host)
  })
  const address = server.address()
  if (address !== null && typeof address === "object") actualPort = address.port
  return {
    port: actualPort,
    get listening() {
      return !closed && server.listening
    },
    async close() {
      if (closed) return
      closed = true
      const closing = new Promise<void>((resolve) => {
        server.close(() => resolve())
      })
      if (activeResponses === 0) {
        server.closeAllConnections()
        await closing
      }
    },
  }
}
