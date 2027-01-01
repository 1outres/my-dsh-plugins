import { connect } from "node:net"
import { describe, expect, it, vi } from "vitest"
import { REDIRECT_PATH } from "../../src/contract"
import { CALLBACK_TIMEOUT_MS, startLoopback } from "../../src/oauth/loopback"

function rawRequest(port: number, target: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port }, () => {
      socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`)
    })
    let data = ""
    socket.setEncoding("utf8")
    socket.on("data", (chunk: string) => {
      data += chunk
    })
    socket.on("end", () => resolve(data))
    socket.on("error", reject)
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe("loopback listener", () => {
  it("answers 200 with success text only after the callback finishes", async () => {
    const callbacks: string[] = []
    const gate = deferred<boolean>()
    const handle = await startLoopback({
      host: "127.0.0.1",
      port: 0,
      path: REDIRECT_PATH,
      onCallback: (url) => {
        callbacks.push(url)
        return gate.promise
      },
    })
    expect(handle.listening).toBe(true)
    const url = `http://127.0.0.1:${handle.port}${REDIRECT_PATH}?code=secret-code&state=secret-state`
    const responsePromise = fetch(url)
    let settled = false
    void responsePromise.then(() => {
      settled = true
    })
    await vi.waitFor(() => expect(callbacks).toEqual([url]))
    await Promise.resolve()
    expect(settled).toBe(false)
    gate.resolve(true)
    const response = await responsePromise
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).toContain("Sign-in complete")
    expect(body).not.toContain("secret-code")
    expect(body).not.toContain("secret-state")
    await handle.close()
    await expect(fetch(url)).rejects.toThrow()
  })

  it("answers 400 with failure text when the callback does not succeed", async () => {
    const handle = await startLoopback({
      host: "127.0.0.1",
      port: 0,
      path: REDIRECT_PATH,
      onCallback: () => false,
    })
    const response = await fetch(
      `http://127.0.0.1:${handle.port}${REDIRECT_PATH}?code=secret-code&state=secret-state`,
    )
    expect(response.status).toBe(400)
    const body = await response.text()
    expect(body).toContain("did not finish")
    expect(body).toContain("DeepSeek Harness")
    expect(body).not.toContain("secret-code")
    expect(body).not.toContain("secret-state")
    await handle.close()
  })

  it("lets an active callback answer after close is requested", async () => {
    const entered = deferred<void>()
    const gate = deferred<boolean>()
    const handle = await startLoopback({
      host: "127.0.0.1",
      port: 0,
      path: REDIRECT_PATH,
      onCallback: () => {
        entered.resolve()
        return gate.promise
      },
    })
    const responsePromise = fetch(
      `http://127.0.0.1:${handle.port}${REDIRECT_PATH}?code=secret-code&state=secret-state`,
    )
    await entered.promise
    await handle.close()
    gate.resolve(true)
    const response = await responsePromise
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).toContain("Sign-in complete")
    expect(body).not.toContain("secret-code")
    expect(body).not.toContain("secret-state")
  })

  it("answers 400 when the callback throws", async () => {
    const handle = await startLoopback({
      host: "127.0.0.1",
      port: 0,
      path: REDIRECT_PATH,
      onCallback: () => {
        throw new Error("failed")
      },
    })
    const response = await fetch(`http://127.0.0.1:${handle.port}${REDIRECT_PATH}?code=a&state=b`)
    expect(response.status).toBe(400)
    expect(await response.text()).toContain("did not finish")
    await handle.close()
  })

  it("answers 400 when the callback does not finish within the wait", async () => {
    expect(CALLBACK_TIMEOUT_MS).toBe(30_000)
    const handle = await startLoopback({
      host: "127.0.0.1",
      port: 0,
      path: REDIRECT_PATH,
      onCallback: () => new Promise<boolean>(() => {}),
      callbackTimeoutMs: 10,
    })
    const response = await fetch(`http://127.0.0.1:${handle.port}${REDIRECT_PATH}?code=a&state=b`)
    expect(response.status).toBe(400)
    expect(await response.text()).toContain("did not finish")
    await handle.close()
  })

  it("answers 404 for another path and does not call the handler", async () => {
    const callbacks: string[] = []
    const handle = await startLoopback({
      host: "127.0.0.1",
      port: 0,
      path: REDIRECT_PATH,
      onCallback: (url) => {
        callbacks.push(url)
        return true
      },
    })
    const response = await fetch(`http://127.0.0.1:${handle.port}/other`)
    expect(response.status).toBe(404)
    expect(callbacks).toEqual([])
    await handle.close()
  })

  it("rejects when the port is taken", async () => {
    const first = await startLoopback({
      host: "127.0.0.1",
      port: 0,
      path: REDIRECT_PATH,
      onCallback: () => true,
    })
    await expect(
      startLoopback({
        host: "127.0.0.1",
        port: first.port,
        path: REDIRECT_PATH,
        onCallback: () => true,
      }),
    ).rejects.toMatchObject({ code: "EADDRINUSE" })
    await first.close()
  })

  it.each(["//", "/\\", "http://["])(
    "answers 400 to an unparseable target %s and keeps serving",
    async (target) => {
      const callbacks: string[] = []
      const handle = await startLoopback({
        host: "127.0.0.1",
        port: 0,
        path: REDIRECT_PATH,
        onCallback: (url) => {
          callbacks.push(url)
          return true
        },
      })
      const response = await rawRequest(handle.port, target)
      expect(response).toMatch(/^HTTP\/1\.1 400 /u)
      expect(callbacks).toEqual([])
      const url = `http://127.0.0.1:${handle.port}${REDIRECT_PATH}?code=a&state=b`
      const ok = await fetch(url)
      expect(ok.status).toBe(200)
      expect(callbacks).toEqual([url])
      await handle.close()
    },
  )
})
