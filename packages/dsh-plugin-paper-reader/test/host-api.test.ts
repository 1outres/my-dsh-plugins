import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { PAPER_READER_REMOTE_METHODS } from "../src/shared/remote"
import { createHarness, tempDir } from "./host-support"

describe("Remote API", () => {
  let dir: Awaited<ReturnType<typeof tempDir>>
  beforeEach(async () => {
    dir = await tempDir()
  })
  afterEach(async () => {
    await dir.cleanup()
  })

  it("implements every frozen method", async () => {
    const { api } = await createHarness(dir.path)
    for (const method of PAPER_READER_REMOTE_METHODS) expect(typeof api[method]).toBe("function")
  })

  it("returns business failures as outcomes", async () => {
    const { api } = await createHarness(dir.path)
    expect(await api.paper("missing")).toMatchObject({
      status: "error",
      error: { code: "paper_not_found" },
    })
    expect(await api.search(" ")).toMatchObject({
      status: "error",
      error: { code: "invalid_input" },
    })
    expect(await api.open({ kind: "path", path: "relative.pdf" })).toMatchObject({
      status: "error",
      error: { code: "invalid_input" },
    })
  })

  it("watchPaper yields the initial detail then later frames without loss, and cleans up on abort", async () => {
    const harness = await createHarness(dir.path)
    const opened = await harness.api.open({ kind: "url", url: "https://example.org/p" })
    if (opened.status !== "ok") throw new Error("open failed")
    await harness.translation.whenIdle()
    const id = opened.value.id
    const controller = new AbortController()
    const stream = harness.api.watchPaper(id, controller.signal)[Symbol.asyncIterator]()
    const first = await stream.next()
    expect(first.value).toMatchObject({ status: "ok", value: { kind: "detail" } })
    const detailRevision =
      first.value?.status === "ok" && first.value.value.kind === "detail"
        ? first.value.value.value.revision
        : -1
    const detail = harness.service.detail(id)
    const saved = await harness.api.saveMemo(id, detail.memo.revision, {
      ...detail.memo,
      q2: { text: "x", referenceIds: [] },
    })
    expect(saved.status).toBe("ok")
    await harness.api.updateTimer(id, { kind: "start" })
    const memoFrame = await stream.next()
    expect(memoFrame.value).toMatchObject({ status: "ok", value: { kind: "memo" } })
    const timerFrame = await stream.next()
    expect(timerFrame.value).toMatchObject({
      status: "ok",
      value: { kind: "timer", value: { status: "running" } },
    })
    if (timerFrame.value?.status === "ok" && timerFrame.value.value.kind === "timer") {
      expect(timerFrame.value.value.revision).toBeGreaterThan(detailRevision)
    }
    const pending = stream.next()
    controller.abort()
    expect((await pending).done).toBe(true)
    harness.timers.dispose()
  })

  it("watchPaper reports an unknown paper once and ends", async () => {
    const { api } = await createHarness(dir.path)
    const frames = []
    for await (const frame of api.watchPaper("missing")) frames.push(frame)
    expect(frames).toEqual([
      { status: "error", error: { code: "paper_not_found", message: expect.any(String) } },
    ])
  })

  it("watchLibrary yields a snapshot, then a coalesced snapshot after changes", async () => {
    const harness = await createHarness(dir.path)
    const controller = new AbortController()
    const stream = harness.api.watchLibrary(controller.signal)[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ status: "ok", value: { papers: [] } })
    await harness.api.open({ kind: "url", url: "https://example.org/p" })
    const next = await stream.next()
    expect(next.value?.status === "ok" && next.value.value.papers.length).toBe(1)
    controller.abort()
    await harness.translation.whenIdle()
    expect((await stream.next()).done).toBe(true)
  })

  it("rejects stale memo writes with the current revision", async () => {
    const harness = await createHarness(dir.path)
    const opened = await harness.api.open({ kind: "url", url: "https://example.org/p" })
    if (opened.status !== "ok") throw new Error("open failed")
    const memo = harness.service.detail(opened.value.id).memo
    await harness.api.saveMemo(opened.value.id, memo.revision, memo)
    const stale = await harness.api.saveMemo(opened.value.id, memo.revision, memo)
    expect(stale).toEqual({
      status: "error",
      error: {
        code: "memo_conflict",
        message: expect.any(String),
        currentRevision: memo.revision + 1,
      },
    })
    await harness.translation.whenIdle()
  })
})
