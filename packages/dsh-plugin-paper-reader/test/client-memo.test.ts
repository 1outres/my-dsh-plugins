import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MemoPanel } from "../src/client/MemoPanel"
import { ReferencePicker } from "../src/client/ReferencePicker"
import { createMemoDraftStore, MEMO_AUTOSAVE_DELAY_MS } from "../src/client/state/memo"
import { MEMO_QUESTIONS_JA } from "../src/shared/model"
import {
  detail,
  emptyMemo,
  fail,
  fakeBridge,
  flush,
  ok,
  PAPER_ID,
  REFERENCES,
  translate,
} from "./client-support"

afterEach(() => {
  vi.useRealTimers()
})

function loadedStore(bridge = fakeBridge()) {
  const store = createMemoDraftStore(bridge)
  store.load(PAPER_ID, emptyMemo(1))
  return { bridge, store }
}

describe("memo autosave", () => {
  it("debounces 400 ms and sends the complete memo with its base revision", async () => {
    vi.useFakeTimers()
    const { bridge, store } = loadedStore()
    expect(MEMO_AUTOSAVE_DELAY_MS).toBe(400)
    store.edit("q1", "A")
    await vi.advanceTimersByTimeAsync(300)
    store.edit("q1", "A reading tool")
    await vi.advanceTimersByTimeAsync(399)
    expect(bridge.saveMemo).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(bridge.saveMemo).toHaveBeenCalledTimes(1)
    const [paperId, baseRevision, memo] = vi.mocked(bridge.saveMemo).mock.calls[0] ?? []
    expect(paperId).toBe(PAPER_ID)
    expect(baseRevision).toBe(1)
    expect(Object.keys(memo ?? {}).sort()).toEqual([
      "q1",
      "q2",
      "q3",
      "q4",
      "q5",
      "q6",
      "revision",
      "updatedAt",
    ])
    expect(memo?.q1.text).toBe("A reading tool")
    await flush()
    expect(store.getSnapshot()).toMatchObject({ status: "saved", baseRevision: 2 })
  })

  it("does not write an unchanged memo on flush", async () => {
    const { bridge, store } = loadedStore()
    await store.flush()
    expect(bridge.saveMemo).not.toHaveBeenCalled()
  })

  it("toggles only q6 reference ids", async () => {
    const { bridge, store } = loadedStore()
    store.toggleReference("r000002")
    store.toggleReference("r000001")
    store.toggleReference("r000002")
    await store.flush()
    const memo = vi.mocked(bridge.saveMemo).mock.calls[0]?.[2]
    expect(memo?.q6.referenceIds).toEqual(["r000001"])
    for (const id of ["q1", "q2", "q3", "q4", "q5"] as const)
      expect(memo?.[id].referenceIds).toEqual([])
  })

  it("preserves the draft on a CAS conflict and reloads the Host memo", async () => {
    const bridge = fakeBridge()
    const onDetail = vi.fn()
    const store = createMemoDraftStore(bridge, { onDetail })
    store.load(PAPER_ID, emptyMemo(1))
    vi.mocked(bridge.saveMemo).mockResolvedValueOnce(
      fail("memo_conflict", "stale", { currentRevision: 4 }),
    )
    const server = { ...emptyMemo(4), q1: { text: "Other tab", referenceIds: [] } }
    vi.mocked(bridge.paper).mockResolvedValueOnce(ok(detail({ memo: server })))
    store.edit("q1", "My answer")
    await store.flush()
    await flush()
    const state = store.getSnapshot()
    expect(state.status).toBe("conflict")
    expect(state.draft?.q1.text).toBe("My answer")
    expect(state.serverMemo?.q1.text).toBe("Other tab")
    expect(state.baseRevision).toBe(4)
    expect(onDetail).toHaveBeenCalledTimes(1)
    store.edit("q2", "ignored while conflicted")
    expect(store.getSnapshot().draft?.q2.text).toBe("")
    store.reapply()
    await flush()
    expect(vi.mocked(bridge.saveMemo).mock.calls[1]?.[1]).toBe(4)
    expect(vi.mocked(bridge.saveMemo).mock.calls[1]?.[2].q1.text).toBe("My answer")
  })

  it("can discard the draft in favour of the Host memo after a conflict", async () => {
    const bridge = fakeBridge()
    const store = createMemoDraftStore(bridge)
    store.load(PAPER_ID, emptyMemo(1))
    vi.mocked(bridge.saveMemo).mockResolvedValueOnce(fail("memo_conflict", "stale"))
    vi.mocked(bridge.paper).mockResolvedValueOnce(ok(detail({ memo: emptyMemo(3) })))
    store.edit("q1", "draft")
    await store.flush()
    await flush()
    store.useServerMemo()
    expect(store.getSnapshot()).toMatchObject({ status: "idle", baseRevision: 3 })
    expect(store.getSnapshot().draft?.q1.text).toBe("")
  })

  it("keeps a dirty draft when a Host memo frame arrives for the same paper", () => {
    const { store } = loadedStore()
    store.edit("q3", "unsaved")
    store.load(PAPER_ID, { ...emptyMemo(2), q3: { text: "server", referenceIds: [] } })
    expect(store.getSnapshot().draft?.q3.text).toBe("unsaved")
  })

  it("keeps the draft after a save error and retries on request", async () => {
    const { bridge, store } = loadedStore()
    vi.mocked(bridge.saveMemo).mockResolvedValueOnce(fail("storage_failed", "disk full"))
    store.edit("q5", "keep me")
    await store.flush()
    expect(store.getSnapshot().status).toBe("error")
    store.load(PAPER_ID, emptyMemo(1))
    expect(store.getSnapshot().draft?.q5.text).toBe("keep me")
    store.retry()
    await flush()
    expect(store.getSnapshot().status).toBe("saved")
    expect(bridge.saveMemo).toHaveBeenCalledTimes(2)
  })

  it("counts unanswered questions, treating q6 references as an answer", () => {
    const { store } = loadedStore()
    expect(store.unansweredQuestions()).toHaveLength(6)
    store.edit("q1", "x")
    store.toggleReference("r000001")
    expect(store.unansweredQuestions()).toEqual(["q2", "q3", "q4", "q5"])
    store.dispose()
  })
})

describe("memo panel markup", () => {
  function render(state = loadedStore().store) {
    return renderToStaticMarkup(
      createElement(MemoPanel, {
        store: state,
        state: state.getSnapshot(),
        references: REFERENCES,
        open: true,
        focusSeq: 0,
        onClose: () => {},
        t: (key, params) =>
          key.startsWith("memo.q")
            ? MEMO_QUESTIONS_JA[key.slice(5) as "q1"]
            : translate(key, params),
      }),
    )
  }

  it("renders six editable user fields with the agreed questions", () => {
    const html = render()
    expect(html.match(/<textarea/g)).toHaveLength(6)
    for (const question of Object.values(MEMO_QUESTIONS_JA)) expect(html).toContain(question)
    expect(html).not.toContain("disabled")
  })

  it("offers the reference picker only for q6", () => {
    const html = render()
    expect(html.match(/aria-expanded/g)).toHaveLength(1)
    const q6 = html.slice(html.indexOf("pr-memo-q6"))
    expect(q6).toContain(translate("referencePicker"))
  })

  it("shows conflict actions and disables editing during a conflict", async () => {
    const bridge = fakeBridge()
    const store = createMemoDraftStore(bridge)
    store.load(PAPER_ID, emptyMemo(1))
    vi.mocked(bridge.saveMemo).mockResolvedValueOnce(fail("memo_conflict", "stale"))
    store.edit("q1", "x")
    await store.flush()
    await flush()
    const html = render(store)
    expect(html).toContain(translate("memoConflict"))
    expect(html).toContain(translate("reapplyMemo"))
    expect(html).toContain(translate("useServerMemo"))
    expect(html.match(/<textarea[^>]*disabled/g)).toHaveLength(6)
  })

  it("renders nothing while closed", () => {
    const store = loadedStore().store
    const html = renderToStaticMarkup(
      createElement(MemoPanel, {
        store,
        state: store.getSnapshot(),
        references: REFERENCES,
        open: false,
        focusSeq: 0,
        onClose: () => {},
        t: translate,
      }),
    )
    expect(html).toBe("")
  })

  it("lists original reference text with labels and checked state", () => {
    const html = renderToStaticMarkup(
      createElement(ReferencePicker, {
        references: REFERENCES,
        selected: ["r000002"],
        onToggle: () => {},
        disabled: false,
        t: translate,
      }),
    )
    expect(html).toContain("[1]")
    expect(html).toContain("A. Author. Prior work on reading. 2020.")
    expect(html.match(/checked=""/g)).toHaveLength(1)
    expect(html).toContain(translate("selectedReferences", { count: 1 }))
  })
})
