import { afterEach, describe, expect, it, vi } from "vitest"
import { createPaperReaderBridge } from "../src/client/bridge"
import { PAPER_READER_CONTRIBUTION } from "../src/client/contribution"
import type { PaperReaderRemote, RemoteStreamHandle } from "../src/client/types"
import type { PaperReaderOutcome, PaperWatchFrame } from "../src/shared/model"
import { PAPER_READER_SERVICE } from "../src/shared/remote"
import { detail, flush } from "./client-support"

type Outcome = PaperReaderOutcome<PaperWatchFrame>

function stream(script: (push: (value: Outcome) => void, end: (error?: Error) => void) => void) {
  return (): RemoteStreamHandle<Outcome> => {
    const queue: Outcome[] = []
    let finished = false
    let failure: Error | undefined
    let wake: (() => void) | undefined
    const handle: RemoteStreamHandle<Outcome> & { disposed: boolean } = {
      disposed: false,
      dispose() {
        handle.disposed = true
        finished = true
        wake?.()
      },
      async *[Symbol.asyncIterator]() {
        while (true) {
          if (queue.length > 0) {
            yield queue.shift() as Outcome
            continue
          }
          if (failure !== undefined) throw failure
          if (finished) return
          await new Promise<void>((resolve) => {
            wake = resolve
          })
        }
      },
    }
    script(
      (value) => {
        queue.push(value)
        wake?.()
      },
      (error) => {
        failure = error
        finished = true
        wake?.()
      },
    )
    handles.push(handle)
    return handle
  }
}

let handles: (RemoteStreamHandle<Outcome> & { disposed: boolean })[] = []

function harness(remote: Partial<PaperReaderRemote>, mountError?: Error) {
  const unmount = vi.fn(async () => {})
  const mount = vi.fn(async (contribution: unknown) => {
    expect(contribution).toBe(PAPER_READER_CONTRIBUTION)
    if (mountError !== undefined) throw mountError
    return unmount
  })
  const get = vi.fn((name: string) =>
    name === `remote.${PAPER_READER_SERVICE}` ? remote : undefined,
  )
  return { ctx: { remote: { $mount: mount }, get }, mount, unmount, get }
}

afterEach(() => {
  handles = []
  vi.useRealTimers()
})

describe("bridge calls", () => {
  it("mounts once and unwraps ok Remote results into Host outcomes", async () => {
    const paper = vi.fn(async () => ({
      ok: true as const,
      value: { status: "ok" as const, value: detail() },
    }))
    const h = harness({ paper })
    const bridge = createPaperReaderBridge(h.ctx)
    expect((await bridge.paper("p")).status).toBe("ok")
    await bridge.paper("p")
    expect(h.mount).toHaveBeenCalledTimes(1)
    expect(paper).toHaveBeenCalledWith("p")
  })

  it("passes business errors through and maps transport failures", async () => {
    const h = harness({
      paper: async () => ({
        ok: true,
        value: { status: "error", error: { code: "paper_not_found", message: "gone" } },
      }),
      section: async () => ({
        ok: false,
        error: { code: "disconnected", message: "socket closed" },
      }),
      library: async () => {
        throw new Error("boom")
      },
    })
    const bridge = createPaperReaderBridge(h.ctx)
    expect(await bridge.paper("p")).toEqual({
      status: "error",
      error: { code: "paper_not_found", message: "gone" },
    })
    expect(await bridge.section("p", "s")).toEqual({
      status: "error",
      error: { code: "disconnected", message: "socket closed" },
    })
    expect(await bridge.library()).toEqual({
      status: "error",
      error: { code: "transport", message: "boom" },
    })
  })

  it("reports a failed mount and retries mounting on the next call", async () => {
    const h = harness({}, new Error("no service"))
    const bridge = createPaperReaderBridge(h.ctx)
    expect(await bridge.library()).toEqual({
      status: "error",
      error: { code: "transport", message: "no service" },
    })
    await bridge.library()
    expect(h.mount).toHaveBeenCalledTimes(2)
  })

  it("fails strictly when the Remote face is missing after mounting", async () => {
    const h = harness({})
    h.get.mockReturnValue(undefined)
    const bridge = createPaperReaderBridge(h.ctx)
    const result = await bridge.library()
    expect(result.status).toBe("error")
  })

  it("unmounts on dispose and rejects later calls", async () => {
    const h = harness({
      library: async () => ({
        ok: true,
        value: { status: "ok", value: { serverNow: 1, papers: [] } },
      }),
    })
    const bridge = createPaperReaderBridge(h.ctx)
    await bridge.library()
    bridge.dispose()
    await flush()
    expect(h.unmount).toHaveBeenCalledTimes(1)
    expect((await bridge.library()).status).toBe("error")
  })
})

describe("bridge watches", () => {
  it("delivers frames, reconnects with exponential backoff, and resets after delivery", async () => {
    vi.useFakeTimers()
    let attempt = 0
    const watchPaper = vi.fn((_paperId: string) => {
      attempt += 1
      const current = attempt
      return stream((push, end) => {
        if (current === 3) push({ status: "ok", value: { kind: "detail", value: detail() } })
        end(new Error(`drop ${current}`))
      })()
    })
    const h = harness({ watchPaper })
    const bridge = createPaperReaderBridge(h.ctx, { baseDelayMs: 100, maxDelayMs: 1000 })
    const frames: PaperWatchFrame[] = []
    const errors: string[] = []
    const stop = bridge.watchPaper(
      "p",
      (frame) => frames.push(frame),
      (error) => errors.push(error.message),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(watchPaper).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(99)
    expect(watchPaper).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(watchPaper).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(199)
    expect(watchPaper).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(watchPaper).toHaveBeenCalledTimes(3)
    expect(frames).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(100)
    expect(watchPaper).toHaveBeenCalledTimes(4)
    expect(errors).toEqual(["drop 1", "drop 2", "drop 3", "drop 4"])
    stop()
  })

  it("caps the reconnect delay", async () => {
    vi.useFakeTimers()
    const watchPaper = vi.fn(() => stream((_push, end) => end(new Error("down")))())
    const bridge = createPaperReaderBridge(harness({ watchPaper }).ctx, {
      baseDelayMs: 100,
      maxDelayMs: 300,
    })
    const stop = bridge.watchPaper(
      "p",
      () => {},
      () => {},
    )
    await vi.advanceTimersByTimeAsync(0 + 100 + 200 + 300)
    expect(watchPaper).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(299)
    expect(watchPaper).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(1)
    expect(watchPaper).toHaveBeenCalledTimes(5)
    stop()
  })

  it("forwards business error frames without stopping the stream", async () => {
    const watchPaper = vi.fn(() =>
      stream((push) => {
        push({ status: "error", error: { code: "paper_not_found", message: "gone" } })
        push({ status: "ok", value: { kind: "detail", value: detail() } })
      })(),
    )
    const bridge = createPaperReaderBridge(harness({ watchPaper }).ctx)
    const errors: string[] = []
    const frames: string[] = []
    const stop = bridge.watchPaper(
      "p",
      (frame) => frames.push(frame.kind),
      (error) => errors.push(error.code),
    )
    await flush()
    await flush()
    expect(errors).toEqual(["paper_not_found"])
    expect(frames).toEqual(["detail"])
    stop()
  })

  it("disposes the open stream on stop and on bridge disposal without reconnecting", async () => {
    vi.useFakeTimers()
    const watchLibrary = vi.fn(() => stream(() => {})() as never)
    const watchPaper = vi.fn(() => stream(() => {})())
    const bridge = createPaperReaderBridge(harness({ watchLibrary, watchPaper }).ctx, {
      baseDelayMs: 10,
    })
    const stop = bridge.watchPaper(
      "p",
      () => {},
      () => {},
    )
    bridge.watchLibrary(
      () => {},
      () => {},
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(handles).toHaveLength(2)
    stop()
    expect(handles.filter((handle) => handle.disposed)).toHaveLength(1)
    bridge.dispose()
    expect(handles.every((handle) => handle.disposed)).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(watchPaper).toHaveBeenCalledTimes(1)
    expect(watchLibrary).toHaveBeenCalledTimes(1)
  })
})
