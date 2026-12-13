import { describe, expect, it, vi } from "vitest"
import { createPaperReaderController } from "../src/client/controller"
import { reduceLibraryState } from "../src/client/state/library"
import { emptyPaperState, type PaperState, reducePaperState } from "../src/client/state/paper"
import { createPreferencesStore } from "../src/client/state/preferences"
import { createSectionStore } from "../src/client/state/section"
import { createSelectionStore } from "../src/client/state/selection"
import {
  detail,
  emptyMemo,
  fail,
  fakeBridge,
  flush,
  memoryStorage,
  NOW,
  ok,
  PAPER_ID,
  SUMMARY,
  sectionById,
  TIMER,
  TRANSLATION,
  translate,
} from "./client-support"

const selected: PaperState = { ...emptyPaperState, paperId: PAPER_ID, loading: true }

describe("paper frame reducer", () => {
  it("accepts the initial detail for the selected paper only", () => {
    const loaded = reducePaperState(selected, { kind: "detail", value: detail() })
    expect(loaded).toMatchObject({ paperId: PAPER_ID, revision: 3, loading: false })
    const other = detail({ summary: { ...SUMMARY, id: "other" } })
    expect(reducePaperState(selected, { kind: "detail", value: other })).toBe(selected)
  })

  it("reconciles a reconnect detail and ignores an older revision", () => {
    const loaded = reducePaperState(selected, { kind: "detail", value: detail({ revision: 5 }) })
    expect(reducePaperState(loaded, { kind: "detail", value: detail({ revision: 4 }) })).toBe(
      loaded,
    )
    const newer = reducePaperState(loaded, {
      kind: "detail",
      value: detail({ revision: 9, translation: { ...TRANSLATION, completed: 5 } }),
    })
    expect(newer.revision).toBe(9)
    expect(newer.detail?.translation.completed).toBe(5)
  })

  it("applies translation, memo, timer, and summary frames by id and revision", () => {
    const loaded = reducePaperState(selected, { kind: "detail", value: detail() })
    const base = { paperId: PAPER_ID, serverNow: NOW + 1 }
    const translated = reducePaperState(loaded, {
      ...base,
      kind: "translation",
      revision: 4,
      value: { ...TRANSLATION, completed: 4 },
    })
    expect(translated.detail?.translation.completed).toBe(4)
    expect(translated.detail?.serverNow).toBe(NOW + 1)
    const memo = reducePaperState(translated, {
      ...base,
      kind: "memo",
      revision: 5,
      value: emptyMemo(2),
    })
    expect(memo.detail?.memo.revision).toBe(2)
    const timer = reducePaperState(memo, {
      ...base,
      kind: "timer",
      revision: 6,
      value: { ...TIMER, status: "running", endsAt: NOW + 1000 },
    })
    expect(timer.detail?.timer.status).toBe("running")
    const summary = reducePaperState(timer, {
      ...base,
      kind: "summary",
      revision: 7,
      value: { ...SUMMARY, markdownPath: "/home/u/papers/x.md" },
    })
    expect(summary.detail?.summary.markdownPath).toBe("/home/u/papers/x.md")
  })

  it("ignores stale revisions and frames for another paper", () => {
    const loaded = reducePaperState(selected, { kind: "detail", value: detail({ revision: 5 }) })
    const stale = {
      kind: "translation" as const,
      paperId: PAPER_ID,
      revision: 4,
      serverNow: NOW,
      value: TRANSLATION,
    }
    expect(reducePaperState(loaded, stale)).toBe(loaded)
    expect(reducePaperState(loaded, { ...stale, paperId: "other", revision: 6 })).toBe(loaded)
    expect(reducePaperState(emptyPaperState, { ...stale, revision: 6 })).toBe(emptyPaperState)
  })
})

describe("section store", () => {
  it("loads lazily, caches, and refetches an invalidated section", async () => {
    const bridge = fakeBridge()
    const sections = createSectionStore(bridge)
    sections.ensure(PAPER_ID, "sec-study")
    sections.ensure(PAPER_ID, "sec-study")
    expect(sections.getSnapshot()["sec-study"]?.status).toBe("loading")
    await flush()
    expect(sections.getSnapshot()["sec-study"]?.section?.id).toBe("sec-study")
    expect(bridge.section).toHaveBeenCalledTimes(1)
    sections.invalidate(PAPER_ID, "sec-study")
    sections.invalidate(PAPER_ID, "sec-never-loaded")
    await flush()
    expect(bridge.section).toHaveBeenCalledTimes(2)
  })

  it("keeps the previous body visible while a refetch fails", async () => {
    const bridge = fakeBridge()
    const sections = createSectionStore(bridge)
    sections.ensure(PAPER_ID, "sec-study")
    await flush()
    vi.mocked(bridge.section).mockResolvedValueOnce(fail("section_not_found", "missing"))
    sections.invalidate(PAPER_ID, "sec-study")
    await flush()
    const entry = sections.getSnapshot()["sec-study"]
    expect(entry?.status).toBe("error")
    expect(entry?.section?.id).toBe("sec-study")
  })

  it("discards a response that arrives after reset", async () => {
    let resolve: (value: unknown) => void = () => {}
    const bridge = fakeBridge({
      section: vi.fn(() => new Promise((r) => (resolve = r as never))) as never,
    })
    const sections = createSectionStore(bridge)
    sections.ensure(PAPER_ID, "sec-study")
    sections.reset(null)
    resolve(ok(sectionById("sec-study")))
    await flush()
    expect(sections.getSnapshot()).toEqual({})
  })
})

describe("library, selection, and preferences", () => {
  it("replaces the library list from each snapshot", () => {
    const state = reduceLibraryState(
      { loading: true, error: { code: "transport", message: "x" }, papers: [] },
      { serverNow: NOW, papers: [SUMMARY] },
    )
    expect(state).toEqual({ loading: false, error: null, papers: [SUMMARY] })
  })

  it("persists the selected paper and view preference locally", () => {
    const storage = memoryStorage()
    createSelectionStore(storage).select(PAPER_ID)
    expect(createSelectionStore(storage).getSnapshot()).toBe(PAPER_ID)
    const preferences = createPreferencesStore(storage)
    preferences.setView("japanese")
    preferences.setMemoOpen(false)
    const reloaded = createPreferencesStore(storage).getSnapshot()
    expect(reloaded).toEqual({ view: "japanese", memoOpen: false, memoFocusSeq: 0 })
  })

  it("falls back to bilingual for corrupt stored preferences", () => {
    const storage = memoryStorage({ "paper-reader.preferences.v1": '{"view":"summary"}' })
    expect(createPreferencesStore(storage).getSnapshot().view).toBe("bilingual")
    expect(
      createPreferencesStore(memoryStorage({ "paper-reader.preferences.v1": "{" })).getSnapshot()
        .view,
    ).toBe("bilingual")
  })
})

describe("controller", () => {
  function controller(storage = memoryStorage()) {
    const bridge = fakeBridge()
    const layout = { selectPanel: vi.fn() }
    const instance = createPaperReaderController({
      bridge,
      layout,
      t: translate,
      storage,
      notifications: undefined,
    })
    return { bridge, layout, instance }
  }

  it("watches the selected paper and switches watches on selection", () => {
    const { bridge, instance } = controller(
      memoryStorage({ "paper-reader.selected-paper.v1": PAPER_ID }),
    )
    instance.start()
    expect(bridge.paperWatches.map((watch) => watch.paperId)).toEqual([PAPER_ID])
    instance.selection.select("other")
    expect(bridge.paperWatches[0]?.stopped).toBe(true)
    expect(bridge.paperWatches[1]?.paperId).toBe("other")
    instance.dispose()
    expect(bridge.paperWatches[1]?.stopped).toBe(true)
  })

  it("refetches cached sections on section frames and reconnect details", async () => {
    const { bridge, instance } = controller(
      memoryStorage({ "paper-reader.selected-paper.v1": PAPER_ID }),
    )
    instance.start()
    const watch = bridge.paperWatches[0]
    watch?.emit({ kind: "detail", value: detail() })
    instance.sections.ensure(PAPER_ID, "sec-study")
    await flush()
    expect(bridge.section).toHaveBeenCalledTimes(1)
    watch?.emit({
      kind: "section",
      paperId: PAPER_ID,
      revision: 4,
      serverNow: NOW,
      sectionId: "sec-study",
    })
    await flush()
    expect(bridge.section).toHaveBeenCalledTimes(2)
    watch?.emit({ kind: "detail", value: detail({ revision: 8 }) })
    await flush()
    expect(bridge.section).toHaveBeenCalledTimes(3)
    instance.dispose()
  })

  it("refreshes table-of-contents counts once for frames about unloaded sections", async () => {
    vi.useFakeTimers()
    try {
      const bridge = fakeBridge()
      const instance = createPaperReaderController({
        bridge,
        layout: { selectPanel: vi.fn() },
        t: translate,
        storage: memoryStorage({ "paper-reader.selected-paper.v1": PAPER_ID }),
        notifications: undefined,
        tocRefreshMs: 100,
      })
      instance.start()
      const watch = bridge.paperWatches[0]
      watch?.emit({ kind: "detail", value: detail() })
      const fresh = detail({ revision: 9 })
      vi.mocked(bridge.paper).mockResolvedValue(ok(fresh))
      for (const sectionId of ["sec-study", "sec-intro"]) {
        watch?.emit({ kind: "section", paperId: PAPER_ID, revision: 9, serverNow: NOW, sectionId })
      }
      expect(bridge.section).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(150)
      expect(bridge.paper).toHaveBeenCalledTimes(1)
      expect(instance.paper.getSnapshot().detail?.revision).toBe(9)
      instance.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it("loads the Host memo into the draft store", () => {
    const { bridge, instance } = controller(
      memoryStorage({ "paper-reader.selected-paper.v1": PAPER_ID }),
    )
    instance.start()
    bridge.paperWatches[0]?.emit({ kind: "detail", value: detail({ memo: emptyMemo(7) }) })
    expect(instance.memo.getSnapshot()).toMatchObject({
      paperId: PAPER_ID,
      baseRevision: 7,
      status: "idle",
    })
    instance.dispose()
  })
})
